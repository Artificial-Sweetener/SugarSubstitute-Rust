// SPDX-License-Identifier: AGPL-3.0-or-later
// Copyright (C) 2026 Artificial Sweetener and contributors
//! Worker-side archive files: validated atomic replacement, recovery copy and evidence.
//!
//! Every function runs on an admitted blocking worker and performs filesystem work only
//! through the supervision artifact port, which stages writes in fresh siblings and
//! replaces targets atomically after a flushed, checked close.
use super::{
    ArchiveFile, CURRENT_ARCHIVE, PREVIOUS_ARCHIVE, Rejection, Restored, SaveReceipt, StoreError,
};
use crate::saved_generation::{Generation, GenerationFiles, MAX_ORIGINAL_BYTES, Original, stream};
use std::{
    io::{self, Read},
    path::Path,
};
use sugarsubstitute_canvas::{
    ArchiveError, ArchiveIntegrity, INPUT_ARCHIVE_VERSION, InputDocumentArchive, MAX_ARCHIVE_BYTES,
};
use sugarsubstitute_contracts::execution::{JobContext, MemoryClaim, MemoryLease};
use sugarsubstitute_supervision::{ArtifactError, with_artifact_input};
#[cfg(all(windows, feature = "native-composition"))]
use sugarsubstitute_supervision::{ArtifactPublication, write_artifact};

/// What one archive file holds, observed in a single streaming pass.
enum Observed {
    Absent,
    Generation(Generation),
    Future(u32),
}

impl Observed {
    /// Keep future archive formats in place even when an older generation can be opened.
    fn writable(self) -> Result<Option<Generation>, StoreError> {
        match self {
            Self::Absent => Ok(None),
            Self::Generation(generation) => Ok(Some(generation)),
            Self::Future(version) => Err(ArchiveError::UnsupportedVersion(version).into()),
        }
    }
}

/// Reuse the current streaming integrity policy before a historical container is copied.
/// Rejected/unknown encodings remain original evidence; this grants no archive association.
#[cfg(all(windows, feature = "windows-native-host"))]
pub(crate) fn classify_migration_source(
    path: &Path,
    context: &JobContext,
) -> Result<sugarsubstitute_supervision::setup_storage::HistoricalArchiveDisposition, StoreError> {
    use sugarsubstitute_supervision::setup_storage::HistoricalArchiveDisposition;
    match observe(path, context)? {
        Observed::Generation(Generation::Valid(_)) => Ok(HistoricalArchiveDisposition::Validated),
        Observed::Generation(Generation::Rejected(_)) | Observed::Future(_) => {
            Ok(HistoricalArchiveDisposition::PreservedOriginal)
        }
        Observed::Absent => Err(io::Error::new(
            io::ErrorKind::NotFound,
            "Historical archive disappeared before inspection",
        )
        .into()),
    }
}

/// Restore the current archive, or the recovery copy when the current archive is rejected.
pub(super) fn load(
    directory: &Path,
    memory: &MemoryLease,
    context: &JobContext,
    accept: impl Fn(&InputDocumentArchive) -> bool,
) -> Result<Restored, StoreError> {
    let mut rejected = Vec::new();
    for (file, name) in
        [(ArchiveFile::Current, CURRENT_ARCHIVE), (ArchiveFile::Previous, PREVIOUS_ARCHIVE)]
    {
        let Some(bytes) = read(&directory.join(name), context)? else {
            continue;
        };
        let decoded =
            bytes.and_then(|(bytes, _claim)| InputDocumentArchive::decode(&bytes, memory, context));
        match decoded {
            Ok(archive) if accept(&archive) => {
                return Ok(Restored { archive: Some((file, archive)), rejected });
            }
            Ok(_) => {}
            Err(cause) if cause.interrupted() => return Err(cause.into()),
            Err(cause) => {
                tracing::warn!(operation = "input_documents_load", file = ?file, cause_chain = %crate::diagnostics::CauseChain(&cause),
                    "Input-document archive rejected");
                rejected.push(Rejection { file, cause });
            }
        }
    }
    Ok(Restored { archive: None, rejected })
}

/// Validate the encoding, keep the replaced archive as the recovery copy, preserve rejected
/// files as evidence, then atomically replace the current archive.
pub(super) fn save(
    directory: &Path,
    archive: &InputDocumentArchive,
    context: &JobContext,
) -> Result<SaveReceipt, StoreError> {
    // The claim funds the encoded bytes while the verification decode charges its own tiles.
    let (bytes, _claim) = archive.encode(context)?;
    if InputDocumentArchive::decode(&bytes, context.memory(), context)? != *archive {
        return Err(StoreError::Unverified);
    }
    let current = directory.join(CURRENT_ARCHIVE);
    let previous = directory.join(PREVIOUS_ARCHIVE);
    let evidence = |kind: &str, digest: [u8; 32]| {
        let hex: String = digest.iter().map(|byte| format!("{byte:02x}")).collect();
        directory.join(format!("input-documents.{kind}-{hex}.ssdoc"))
    };
    let files = GenerationFiles { current: &current, previous: &previous, evidence: &evidence };
    let rotation = files.publish(
        observe(&current, context)?.writable()?,
        observe(&previous, context)?.writable()?,
        &bytes,
        context,
    )?;
    let receipt = SaveReceipt {
        bytes: bytes.len() as u64,
        kept_previous: rotation.kept_previous,
        evidence: rotation.evidence,
    };
    tracing::info!(
        operation = "input_documents_save",
        bytes = receipt.bytes,
        kept_previous = receipt.kept_previous,
        evidence = receipt.evidence.len(),
        "Input documents saved"
    );
    Ok(receipt)
}

/// Archive bytes with the job memory claim that funds them.
type Charged = (Vec<u8>, MemoryClaim);

/// Retain one content-addressed native snapshot without replacing an existing original.
#[cfg(all(windows, feature = "native-composition"))]
pub(super) fn retain(
    directory: &Path,
    archive: &InputDocumentArchive,
    context: &JobContext,
) -> Result<SaveReceipt, StoreError> {
    let current = directory.join(CURRENT_ARCHIVE);
    if let Some(bytes) = read(&current, context)? {
        let (bytes, _claim) = bytes?;
        let existing = InputDocumentArchive::decode(&bytes, context.memory(), context)?;
        if existing != *archive {
            return Err(StoreError::Unverified);
        }
        return Ok(SaveReceipt {
            bytes: bytes.len() as u64,
            kept_previous: false,
            evidence: vec![],
        });
    }
    let (bytes, _claim) = archive.encode(context)?;
    if InputDocumentArchive::decode(&bytes, context.memory(), context)? != *archive {
        return Err(StoreError::Unverified);
    }
    write_artifact(
        &current,
        true,
        ArtifactPublication::CreateOnly,
        bytes.len().max(1),
        context,
        |output| output.write_all(&bytes),
    )
    .map_err(artifact)?;
    Ok(SaveReceipt { bytes: bytes.len() as u64, kept_previous: false, evidence: vec![] })
}

/// Read one archive file whole; `None` when absent, `Some(Err)` when larger than any archive.
fn read(
    path: &Path,
    context: &JobContext,
) -> Result<Option<Result<Charged, ArchiveError>>, StoreError> {
    let result = with_artifact_input(path, MAX_ORIGINAL_BYTES, context, |input| {
        if input.len() > MAX_ARCHIVE_BYTES {
            return Ok(Err(ArchiveError::Oversized));
        }
        let length = input.len() as usize;
        let claim = context.memory().claim(input.len()).map_err(io::Error::other)?;
        let mut bytes = Vec::new();
        bytes.try_reserve_exact(length).map_err(io::Error::other)?;
        input.read_to_end(&mut bytes)?;
        Ok::<_, io::Error>(Ok((bytes, claim)))
    });
    match result {
        Ok(bytes) => Ok(Some(bytes)),
        Err(ArtifactError::Storage(cause)) if cause.kind() == io::ErrorKind::NotFound => Ok(None),
        Err(cause) => Err(artifact(cause)),
    }
}

/// Classify a file and digest its bytes without buffering it.
fn observe(path: &Path, context: &JobContext) -> Result<Observed, StoreError> {
    let result = with_artifact_input(path, MAX_ORIGINAL_BYTES, context, |input| {
        let length = input.len();
        let mut integrity = ArchiveIntegrity::new();
        let mut verdict =
            if length > MAX_ARCHIVE_BYTES { Err(ArchiveError::Oversized) } else { Ok(()) };
        let digest = stream(input, context, |chunk| {
            if verdict.is_ok() {
                verdict = integrity.update(chunk);
            }
            Ok(())
        })?;
        let original = Original { length, digest };
        Ok::<_, io::Error>(match verdict.and_then(|()| integrity.finish()) {
            Ok(_) => Observed::Generation(Generation::Valid(original)),
            Err(ArchiveError::UnsupportedVersion(version)) if version > INPUT_ARCHIVE_VERSION => {
                Observed::Future(version)
            }
            Err(_) => Observed::Generation(Generation::Rejected(original)),
        })
    });
    match result {
        Ok(observed) => Ok(observed),
        Err(ArtifactError::Storage(cause)) if cause.kind() == io::ErrorKind::NotFound => {
            Ok(Observed::Absent)
        }
        Err(cause) => Err(artifact(cause)),
    }
}

/// Keep the first failure of a storage operation and any later retirement failure.
fn artifact<E: std::error::Error + Send + Sync + 'static>(cause: ArtifactError<E>) -> StoreError {
    match cause {
        ArtifactError::Storage(cause) => StoreError::Storage(cause),
        other => StoreError::Storage(io::Error::other(other)),
    }
}
