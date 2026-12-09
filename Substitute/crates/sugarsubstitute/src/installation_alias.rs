// SPDX-License-Identifier: AGPL-3.0-or-later
// Copyright (C) 2026 Artificial Sweetener and contributors
//! Give a deep installation the short alias its executables start through.
//!
//! The stable entry creates the alias, a hidden junction at the root of the installation's
//! volume, before it starts a release. Every process the application starts afterwards runs
//! through the alias and reads here which installation it leads to. The alias holds no file
//! and stays in place between runs, because processes of a run outlive the entry.
use std::{
    ffi::OsString,
    os::windows::ffi::{OsStrExt as _, OsStringExt as _},
    path::{Path, PathBuf},
};
use sugarsubstitute_contracts::windows_long_paths::alias;
use sugarsubstitute_desktop::volume_junction;

/// In a process started through an alias, record the installation the alias leads to.
/// Call before the process reads its own image path.
pub(crate) fn adopt_running() {
    let Ok(image) = std::env::current_exe() else { return };
    let image: Vec<u16> = image.as_os_str().encode_wide().collect();
    let Some(root) = alias::root_of(&image) else { return };
    if let Some(installation) = volume_junction::target(&path(root)) {
        alias::adopt(&installation, root);
    }
}

/// Create the alias of a deep `installation` and start its executables through it.
/// An installation that needs none, or whose alias cannot be created, starts under its own
/// path.
pub(crate) fn establish(installation: &Path) {
    let units: Vec<u16> = installation.as_os_str().encode_wide().collect();
    if !alias::needed(&units) {
        return;
    }
    let Some(root) = alias::root(&units) else { return };
    match volume_junction::ensure(&path(&root), installation) {
        Ok(_) => {
            alias::adopt(&units, &root);
        }
        Err(cause) => tracing::warn!(operation = "installation_alias_unavailable", %cause,
            "The installation's short alias could not be created; it starts under its own path"),
    }
}

fn path(units: &[u16]) -> PathBuf {
    OsString::from_wide(units).into()
}
