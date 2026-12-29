// SPDX-License-Identifier: AGPL-3.0-or-later
// Copyright (C) 2026 Artificial Sweetener and contributors
//! Order every job that reads or changes a cache scope's entries, records and pins.
//!
//! The scope's `writer` file is the one owner of that order. Its kernel lock covers jobs of one
//! opened scope, separately opened scopes and other processes alike, so meeting another job is
//! never an error: the later one waits. Payload bytes are read and written outside a turn.
//! A job ends its turn before it asks for the next; methods that need one take it as proof.
use super::*;
use std::os::windows::io::AsHandle;
use sugarsubstitute_contracts::execution::Moment;
use sugarsubstitute_execution::file_lock::{self, FileLockError, LockKind};

const RENDEZVOUS: &str = "writer";

/// Records and pins stay unchanged until this is dropped. Several jobs may look at once.
pub(super) struct Turn {
    _lock: File,
}
/// The only job reading or changing this scope's records and pins until this is dropped.
pub(super) struct WriterTurn(Turn);
impl WriterTurn {
    /// A writer may also read.
    pub(super) fn reading(&self) -> &Turn {
        &self.0
    }
}

/// Create the empty rendezvous of a scope that is not visible to other jobs yet.
pub(super) fn initialize(
    root: &Path,
    protection: &Protection,
    context: &JobContext,
) -> io::Result<()> {
    files::sync(&protection.file(&root.join(RENDEZVOUS), context)?, context)
}
/// Wait to be the only job in the scope at `root`.
/// # Errors
/// `Interrupted` or `TimedOut` when the job itself ends first; otherwise the native cause.
pub(super) fn writer(
    root: &Directory,
    protection: &Protection,
    context: &JobContext,
) -> io::Result<WriterTurn> {
    wait(root, LockKind::Exclusive, protection, context).map(WriterTurn)
}
/// Wait until no job changes the scope at `root`.
/// # Errors
/// As [`writer`].
pub(super) fn reader(
    root: &Directory,
    protection: &Protection,
    context: &JobContext,
) -> io::Result<Turn> {
    wait(root, LockKind::Shared, protection, context)
}

/// Every holder does finite work, so only the waiting job's own deadline bounds the wait.
fn wait(
    root: &Directory,
    kind: LockKind,
    protection: &Protection,
    context: &JobContext,
) -> io::Result<Turn> {
    check(context)?;
    let file = protection.waitable_rendezvous(&root.path().join(RENDEZVOUS), context)?;
    file_lock::lock(context, file.as_handle(), kind, Moment::from_nanos(u64::MAX)).map_err(
        |cause| match cause {
            FileLockError::Timeout => io::Error::new(io::ErrorKind::TimedOut, cause),
            FileLockError::Cancelled => io::Error::new(io::ErrorKind::Interrupted, cause),
            FileLockError::Unavailable => io::Error::other(cause),
            FileLockError::Io(cause) => cause,
        },
    )?;
    Ok(Turn { _lock: file })
}
impl RuntimeCache {
    /// Wait to change this scope's entries, records or pins.
    /// # Errors
    /// As [`writer`].
    pub(super) fn writer(&self, context: &JobContext) -> io::Result<WriterTurn> {
        protection::with(context, |protection| writer(&self.scope.root, protection, context))
            .map_err(record::public_error)
    }
    /// Wait to look at this scope's entries, records and pins.
    /// # Errors
    /// As [`writer`].
    pub(super) fn reader(&self, context: &JobContext) -> io::Result<Turn> {
        protection::with(context, |protection| reader(&self.scope.root, protection, context))
            .map_err(record::public_error)
    }
}
