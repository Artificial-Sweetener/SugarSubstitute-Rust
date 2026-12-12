// SPDX-License-Identifier: AGPL-3.0-or-later
// Copyright (C) 2026 Artificial Sweetener and contributors
//! Hand a coordinator's own report of its death to the custody helper that outlives it.
//!
//! A coordinator that catches its own panic still knows what happened: the message, where it
//! happened, the call stack and the log leading up to it. It cannot show that report itself:
//! once its lifetime is released it stops answering its watchdog, which would end it while the
//! dialog is open. Its custody helper outlives it and reports its death, but knows only its exit
//! status. So the coordinator leaves its complete report in the installation's runtime folder,
//! named by its own identity, and the helper takes it when it sees that coordinator die.
//!
//! Before the helper shows a death it marks that coordinator as shown, so the next launch does
//! not report the crash dump that coordinator left a second time.
use crate::durable_storage::files::{self, Directory};
use std::{
    io,
    path::{Path, PathBuf},
};
use sugarsubstitute_contracts::lifecycle::{CoordinatorKey, ResourceKey};

/// Largest report left: a whole report fits a GitHub issue body, which is smaller.
pub const REPORT_BYTES: usize = 65_536;

/// The folder under `<installation>\user\runtime` that holds reports left for a helper.
fn folder(installation: &Path) -> PathBuf {
    installation.join("user").join("runtime").join("coordinator-reports-v1")
}

/// The one report file of the coordinator `owner`.
fn leaf(owner: &CoordinatorKey) -> String {
    format!("{}.md", stem(owner))
}

/// The marker that the helper watching coordinator `owner` showed its death.
fn presented_leaf(owner: &CoordinatorKey) -> String {
    format!("{}.presented", stem(owner))
}

fn stem(owner: &CoordinatorKey) -> String {
    let hex = |bytes: &[u8]| bytes.iter().map(|byte| format!("{byte:02x}")).collect::<String>();
    format!("{}-{}", hex(owner.namespace.bytes()), hex(owner.epoch.bytes()))
}

/// The readable report for one failed managed backend generation.
fn backend_leaf(key: ResourceKey) -> String {
    format!("{}-{}-{}.txt", stem(&key.owner), key.id.get(), key.generation.get())
}

/// Flush the first scrubbed report of this generation. Several windows can witness the
/// same failure, but none can replace the evidence another window already left.
/// # Errors
/// Rejects oversized reports, unavailable storage and failures to flush the report.
pub fn leave_backend(
    installation: &sugarsubstitute_configuration::layout::InstallationLayout,
    key: ResourceKey,
    report: &str,
) -> io::Result<()> {
    if report.is_empty() || report.len() > REPORT_BYTES {
        return Err(io::Error::other("Invalid backend report length"));
    }
    let folder = installation
        .runtime_base()
        .join(sugarsubstitute_configuration::layout::RUNTIME)
        .join("backend-incidents-v1");
    let _folder = Directory::open(&folder, true)?;
    match files::write_new(&folder.join(backend_leaf(key)), report.as_bytes()) {
        Err(error) if error.kind() == io::ErrorKind::AlreadyExists => Ok(()),
        result => result,
    }
}

/// Record that the death of coordinator `owner` of `installation` was shown to the user, before
/// it is shown. A crash dump that coordinator left is then not reported again at the next launch.
/// # Errors
/// A folder or file that cannot be written.
pub fn mark_presented(installation: &Path, owner: &CoordinatorKey) -> io::Result<()> {
    let folder = folder(installation);
    let _folder = Directory::open(&folder, true)?;
    let path = folder.join(presented_leaf(owner));
    files::remove_file(&path)?;
    files::write_new(&path, &[])
}

/// Whether the death of coordinator `owner` of `installation` was shown to the user.
/// # Errors
/// A folder or marker that exists but cannot be opened.
pub fn presented(installation: &Path, owner: &CoordinatorKey) -> io::Result<bool> {
    let directory = match Directory::open(&folder(installation), false) {
        Ok(directory) => directory,
        Err(cause) if cause.kind() == io::ErrorKind::NotFound => return Ok(false),
        Err(cause) => return Err(cause),
    };
    match directory.read(&presented_leaf(owner)) {
        Ok(_) => Ok(true),
        Err(cause) if cause.kind() == io::ErrorKind::NotFound => Ok(false),
        Err(cause) => Err(cause),
    }
}

/// Remove the marker that the death of coordinator `owner` of `installation` was shown, once
/// nothing of that coordinator is left to report; an absent marker is already removed.
/// # Errors
/// A folder or marker that exists but cannot be removed.
pub fn clear_presented(installation: &Path, owner: &CoordinatorKey) -> io::Result<()> {
    let folder = folder(installation);
    let _folder = match Directory::open(&folder, false) {
        Ok(directory) => directory,
        Err(cause) if cause.kind() == io::ErrorKind::NotFound => return Ok(()),
        Err(cause) => return Err(cause),
    };
    files::remove_file(&folder.join(presented_leaf(owner)))
}

/// Leave `report` for the helper watching coordinator `owner` of `installation`, replacing an
/// earlier one of the same coordinator.
/// # Errors
/// A report over [`REPORT_BYTES`], or a folder or file that cannot be written.
pub fn leave(installation: &Path, owner: &CoordinatorKey, report: &str) -> io::Result<()> {
    if report.len() > REPORT_BYTES {
        return Err(io::Error::other("Coordinator report exceeds its bound"));
    }
    let folder = folder(installation);
    let _folder = Directory::open(&folder, true)?;
    let path = folder.join(leaf(owner));
    files::remove_file(&path)?;
    files::write_new(&path, report.as_bytes())
}

/// Take the report coordinator `owner` of `installation` left, removing it; `None` when it left
/// none.
/// # Errors
/// A report that cannot be read, is over [`REPORT_BYTES`], is not UTF-8 or cannot be removed.
pub fn take(installation: &Path, owner: &CoordinatorKey) -> io::Result<Option<String>> {
    let folder = folder(installation);
    let directory = match Directory::open(&folder, false) {
        Ok(directory) => directory,
        Err(cause) if cause.kind() == io::ErrorKind::NotFound => return Ok(None),
        Err(cause) => return Err(cause),
    };
    let leaf = leaf(owner);
    let mut file = match directory.read(&leaf) {
        Ok(file) => file,
        Err(cause) if cause.kind() == io::ErrorKind::NotFound => return Ok(None),
        Err(cause) => return Err(cause),
    };
    let bytes = files::read_bounded(&mut file, REPORT_BYTES)?;
    drop(file);
    files::remove_file(&folder.join(&leaf))?;
    String::from_utf8(bytes).map(Some).map_err(io::Error::other)
}

#[cfg(test)]
#[path = "coordinator_report/tests.rs"]
mod tests;
