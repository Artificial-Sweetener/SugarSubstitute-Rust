// SPDX-License-Identifier: AGPL-3.0-or-later
// Copyright (C) 2026 Artificial Sweetener and contributors
//! Checked rotation for stores that keep a current generation, its predecessor and rejected bytes.
use sha2::{Digest, Sha256};
use std::{
    io::{self, Read},
    path::{Path, PathBuf},
};
use sugarsubstitute_contracts::execution::JobContext;
use sugarsubstitute_supervision::{
    ArtifactError, ArtifactPublication, with_artifact_input, write_artifact,
};

const CHUNK_BYTES: usize = 64 * 1024;
pub(crate) const MAX_ORIGINAL_BYTES: u64 = 4 * 1024 * 1024 * 1024;

/// Facts about an original observed by its store's codec.
#[derive(Clone, Copy)]
pub(crate) struct Original {
    pub(crate) length: u64,
    pub(crate) digest: [u8; 32],
}

/// A store's classification of an original eligible for rotation.
pub(crate) enum Generation {
    Valid(Original),
    Rejected(Original),
}

/// Destination names and evidence naming for one store.
pub(crate) struct GenerationFiles<'a> {
    pub(crate) current: &'a Path,
    pub(crate) previous: &'a Path,
    pub(crate) evidence: &'a dyn Fn(&str, [u8; 32]) -> PathBuf,
}

/// What was copied before the new generation was activated.
#[derive(Default)]
pub(crate) struct Rotation {
    pub(crate) kept_previous: bool,
    pub(crate) evidence: Vec<PathBuf>,
}

impl GenerationFiles<'_> {
    /// Preserve rejected originals and rotate a verified predecessor before publishing staged bytes.
    pub(crate) fn publish(
        &self,
        current: Option<Generation>,
        previous: Option<Generation>,
        bytes: &[u8],
        context: &JobContext,
    ) -> io::Result<Rotation> {
        let mut result = Rotation::default();
        if let Some(Generation::Rejected(original)) = previous {
            result.evidence.push(self.preserve(self.previous, original, "rejected", context)?);
        }
        match current {
            Some(Generation::Valid(original)) => {
                copy(
                    self.current,
                    self.previous,
                    original,
                    ArtifactPublication::ReplaceSelected,
                    context,
                )?;
                result.kept_previous = true;
            }
            Some(Generation::Rejected(original)) => {
                result.evidence.push(self.preserve(self.current, original, "rejected", context)?);
            }
            None => {}
        }
        write_artifact(
            self.current,
            true,
            ArtifactPublication::ReplaceSelected,
            bytes.len().max(1),
            context,
            |output| output.write_all(bytes),
        )
        .map_err(storage)?;
        Ok(result)
    }

    /// Keep an exact original by digest. A name occupied by different bytes stops rotation.
    pub(crate) fn preserve(
        &self,
        source: &Path,
        original: Original,
        kind: &str,
        context: &JobContext,
    ) -> io::Result<PathBuf> {
        let path = (self.evidence)(kind, original.digest);
        let existing = with_artifact_input(&path, MAX_ORIGINAL_BYTES, context, |input| {
            Ok::<_, io::Error>(
                input.len() == original.length
                    && stream(input, context, |_| Ok(()))? == original.digest,
            )
        });
        match existing {
            Ok(true) => Ok(path),
            Ok(false) => Err(changed()),
            Err(ArtifactError::Storage(cause)) if cause.kind() == io::ErrorKind::NotFound => {
                copy(source, &path, original, ArtifactPublication::CreateOnly, context)?;
                Ok(path)
            }
            Err(cause) => Err(storage(cause)),
        }
    }
}

fn copy(
    source: &Path,
    target: &Path,
    original: Original,
    publication: ArtifactPublication,
    context: &JobContext,
) -> io::Result<()> {
    with_artifact_input(source, MAX_ORIGINAL_BYTES, context, |input| {
        if input.len() != original.length {
            return Err(changed());
        }
        let maximum = usize::try_from(original.length).map_err(io::Error::other)?.max(1);
        write_artifact(target, false, publication, maximum, context, |output| {
            if stream(input, context, |chunk| output.write_all(chunk))? != original.digest {
                return Err(changed());
            }
            Ok(())
        })
        .map_err(storage)
    })
    .map_err(storage)
}

/// Digest an original while providing bounded slices to a validator or copy operation.
pub(crate) fn stream(
    input: &mut dyn Read,
    context: &JobContext,
    mut consume: impl FnMut(&[u8]) -> io::Result<()>,
) -> io::Result<[u8; 32]> {
    let _claim = context.memory().claim(CHUNK_BYTES as u64).map_err(io::Error::other)?;
    let mut buffer = vec![0; CHUNK_BYTES];
    let mut hash = Sha256::new();
    loop {
        let count = input.read(&mut buffer)?;
        if count == 0 {
            return Ok(hash.finalize().into());
        }
        hash.update(&buffer[..count]);
        consume(&buffer[..count])?;
    }
}

fn changed() -> io::Error {
    io::Error::new(io::ErrorKind::InvalidData, "Saved generation no longer matches its digest")
}

fn storage(cause: ArtifactError<io::Error>) -> io::Error {
    match cause {
        ArtifactError::Storage(cause) | ArtifactError::Producer(cause) => cause,
        other => io::Error::other(other),
    }
}
