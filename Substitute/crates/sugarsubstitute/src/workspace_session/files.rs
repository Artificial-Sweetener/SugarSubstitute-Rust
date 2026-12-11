// SPDX-License-Identifier: AGPL-3.0-or-later
// Copyright (C) 2026 Artificial Sweetener and contributors
//! Preserve originals and publish complete bounded checkpoints through checked artifact I/O.
use super::*;
use crate::saved_generation::{Generation, GenerationFiles, MAX_ORIGINAL_BYTES, Original};
use sha2::{Digest, Sha256};
use std::io::Read;
use sugarsubstitute_contracts::{
    desktop_session::{decode_checkpoint, encode_checkpoint, reads_checkpoint_version},
    execution::{JobContext, MemoryClaim},
};
use sugarsubstitute_supervision::{ArtifactError, with_artifact_input};
struct Candidate {
    original: Original,
    _claim: MemoryClaim,
    decoded: Result<SessionCheckpoint, SessionError>,
    protected: bool,
}
pub(super) fn load(
    store: &WorkspaceStore,
    context: &JobContext,
) -> Result<RestoredWorkspace, StoreError> {
    let mut result =
        RestoredWorkspace { checkpoint: None, rejected: vec![], protected: false, _memory: None };
    for (file, name) in [
        (CheckpointFile::Current, CURRENT_CHECKPOINT),
        (CheckpointFile::Previous, PREVIOUS_CHECKPOINT),
    ] {
        let candidate = match read(&store.directory.join(name), &store.scope, context) {
            Ok(candidate) => candidate,
            Err(StoreError::Protected) => {
                result.protected = true;
                tracing::warn!(operation="workspace_checkpoint_load",file=?file,"Oversized checkpoint preserved; attempting verified recovery");
                continue;
            }
            Err(cause) => return Err(cause),
        };
        let Some(candidate) = candidate else {
            continue;
        };
        result.protected |= candidate.protected;
        match candidate.decoded {
            Ok(checkpoint) => {
                result.checkpoint = Some((file, checkpoint));
                result._memory = Some(candidate._claim);
                break;
            }
            Err(_) => result.rejected.push(RejectedCheckpoint {
                file,
                digest: hex(&candidate.original.digest),
                protected: candidate.protected,
            }),
        }
    }
    Ok(result)
}
pub(super) fn save(
    store: &WorkspaceStore,
    checkpoint: &SessionCheckpoint,
    set_aside: bool,
    context: &JobContext,
) -> Result<SaveReceipt, StoreError> {
    if checkpoint.scope != store.scope {
        return Err(StoreError::Protected);
    }
    let _encoding =
        context.memory().claim(MAX_CHECKPOINT_BYTES as u64 * 2).map_err(io::Error::other)?;
    let bytes = encode_checkpoint(checkpoint)?;
    if decode_checkpoint(&bytes)? != *checkpoint {
        return Err(StoreError::Changed);
    }
    for asset in &checkpoint.assets {
        assets::verify(&store.assets, asset, context)?;
    }
    let current = store.directory.join(CURRENT_CHECKPOINT);
    let previous = store.directory.join(PREVIOUS_CHECKPOINT);
    let old = read(&current, &store.scope, context)?;
    let backup = read(&previous, &store.scope, context)?;
    if old.as_ref().is_some_and(|value| value.protected)
        || backup.as_ref().is_some_and(|value| value.protected)
    {
        return Err(StoreError::Protected);
    }
    for existing in [&old, &backup].into_iter().flatten() {
        if let Ok(value) = &existing.decoded
            && (value.revision >= checkpoint.revision || value.id == checkpoint.id)
        {
            return Err(SessionError::Stale.into());
        }
    }
    let evidence_path = |kind: &str, digest: [u8; 32]| {
        store.directory.join(format!("workspace.{kind}-{}.json", hex(&digest)))
    };
    let files =
        GenerationFiles { current: &current, previous: &previous, evidence: &evidence_path };
    // Keep a failed restore independently of ordinary rotation.
    let set_aside = if set_aside && let Some(candidate) = &old {
        Some(files.preserve(&current, candidate.original, "unrestored", context)?)
    } else {
        None
    };
    let rotation = files.publish(
        old.as_ref().map(Candidate::generation),
        backup.as_ref().map(Candidate::generation),
        &bytes,
        context,
    )?;
    let receipt = SaveReceipt {
        checkpoint_id: checkpoint.id.clone(),
        revision: checkpoint.revision,
        bytes: bytes.len() as u64,
        kept_previous: rotation.kept_previous,
        evidence: rotation.evidence,
        set_aside,
    };
    tracing::info!(operation="workspace_checkpoint_saved", checkpoint=%checkpoint.id,
        revision=checkpoint.revision, bytes=receipt.bytes, "Workspace checkpoint durably published");
    Ok(receipt)
}
fn read(
    path: &Path,
    scope: &SessionScope,
    context: &JobContext,
) -> Result<Option<Candidate>, StoreError> {
    let result = with_artifact_input(path, MAX_ORIGINAL_BYTES, context, |input| {
        if input.len() > MAX_CHECKPOINT_BYTES as u64 {
            return Err(StoreError::Protected);
        }
        let claim = context.memory().claim(input.len() * 4).map_err(io::Error::other)?;
        let mut bytes = Vec::new();
        bytes.try_reserve_exact(input.len() as usize).map_err(io::Error::other)?;
        input.read_to_end(&mut bytes)?;
        let original = Original { length: input.len(), digest: Sha256::digest(&bytes).into() };
        let version = serde_json::from_slice::<serde_json::Value>(&bytes)
            .ok()
            .and_then(|value| value.get("version").and_then(serde_json::Value::as_u64));
        let mut decoded = decode_checkpoint(&bytes);
        let protected = version.is_some_and(|version| !reads_checkpoint_version(version))
            || decoded.as_ref().is_ok_and(|value| value.scope != *scope);
        if protected {
            decoded = Err(SessionError::Stale);
        }
        Ok::<_, StoreError>(Candidate { original, _claim: claim, decoded, protected })
    });
    match result {
        Ok(candidate) => Ok(Some(candidate)),
        Err(ArtifactError::Storage(cause)) if cause.kind() == io::ErrorKind::NotFound => Ok(None),
        Err(cause) => Err(artifact(cause)),
    }
}
impl Candidate {
    /// Classify the captured bytes after the caller has checked version and scope protection.
    fn generation(&self) -> Generation {
        if self.decoded.is_ok() {
            Generation::Valid(self.original)
        } else {
            Generation::Rejected(self.original)
        }
    }
}

/// Collect pins from all potential restore points, including set-aside and rejected originals.
/// A record whose scope, encoding or references cannot be proven protects the entire store.
#[cfg(all(windows, any(feature = "native-composition", test)))]
pub(super) fn input_generation_references(
    store: &WorkspaceStore,
    context: &JobContext,
) -> Result<Option<std::collections::BTreeSet<String>>, StoreError> {
    let mut records = sugarsubstitute_supervision::RecordDirectory::open(
        &store.directory,
        false,
        false,
        context,
    )?;
    let mut restart = true;
    let mut current = false;
    let mut retained = std::collections::BTreeSet::new();
    loop {
        let page = records.page(restart, context)?;
        restart = false;
        if page.is_empty() {
            return Ok(current.then_some(retained));
        }
        for entry in page {
            let name = entry.name.as_str();
            if name != CURRENT_CHECKPOINT
                && name != PREVIOUS_CHECKPOINT
                && !["workspace.rejected-", "workspace.unrestored-"]
                    .iter()
                    .any(|prefix| name.starts_with(prefix) && name.ends_with(".json"))
            {
                continue;
            }
            let Some(candidate) = read(&store.directory.join(name), &store.scope, context)? else {
                return Ok(None);
            };
            let Ok(checkpoint) = candidate.decoded else { return Ok(None) };
            current |= name == CURRENT_CHECKPOINT;
            retained.extend(
                checkpoint
                    .entries
                    .into_iter()
                    .filter_map(|entry| entry.input.map(|value| value.signature)),
            );
        }
    }
}

pub(super) fn hex(bytes: &[u8]) -> String {
    bytes.iter().map(|byte| format!("{byte:02x}")).collect()
}
pub(super) fn artifact<E: Error + Send + Sync + 'static>(cause: ArtifactError<E>) -> StoreError {
    match cause {
        ArtifactError::Storage(cause) => StoreError::Storage(cause),
        ArtifactError::Producer(cause) => {
            let cause: Box<dyn Error + Send + Sync> = Box::new(cause);
            match cause.downcast::<StoreError>() {
                Ok(cause) => *cause,
                Err(cause) => StoreError::Storage(io::Error::other(cause)),
            }
        }
        other => StoreError::Storage(io::Error::other(other)),
    }
}
