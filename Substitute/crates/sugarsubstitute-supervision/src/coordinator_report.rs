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
use crate::durable_storage::files::{self, Directory};
use std::{
    io,
    path::{Path, PathBuf},
};
use sugarsubstitute_contracts::lifecycle::CoordinatorKey;

/// Largest report left: a whole report fits a GitHub issue body, which is smaller.
pub const REPORT_BYTES: usize = 65_536;

/// The folder under `<installation>\user\runtime` that holds reports left for a helper.
fn folder(installation: &Path) -> PathBuf {
    installation.join("user").join("runtime").join("coordinator-reports-v1")
}

/// The one report file of the coordinator `owner`.
fn leaf(owner: &CoordinatorKey) -> String {
    let hex = |bytes: &[u8]| bytes.iter().map(|byte| format!("{byte:02x}")).collect::<String>();
    format!("{}-{}.md", hex(owner.namespace.bytes()), hex(owner.epoch.bytes()))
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
