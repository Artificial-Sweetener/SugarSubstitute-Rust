// SPDX-License-Identifier: AGPL-3.0-or-later
// Copyright (C) 2026 Artificial Sweetener and contributors
//! Give a deep installation its short alias and tell each process about it.
//!
//! The stable entry creates the alias, a hidden junction at the root of the installation's
//! volume, before it starts a release. Every process of the application reads here which
//! installation the alias leads to, so each can spell a path through it for code that cannot
//! take a long one. The alias holds no file and stays in place between runs, because
//! processes of a run outlive the entry. An alias whose installation is gone is removed by
//! the next entry that starts.
use std::{
    ffi::OsString,
    os::windows::ffi::{OsStrExt as _, OsStringExt as _},
    path::{Path, PathBuf},
};
use sugarsubstitute_contracts::windows_long_paths::alias;
use sugarsubstitute_desktop::{library_copies, volume_junction};

/// Record in this process the alias of the installation it runs from: the alias its image
/// was started through, or the alias of a folder above its image.
/// Call before the process reads its own image path.
pub(crate) fn adopt_running() {
    let Ok(image) = std::env::current_exe() else { return };
    let units: Vec<u16> = image.as_os_str().encode_wide().collect();
    if let Some(root) = alias::root_of(&units) {
        if let Some(installation) = volume_junction::target(&path(root)) {
            alias::adopt(&installation, root);
            copy_libraries(&image);
        }
        return;
    }
    // Only a folder deep enough to need an alias is looked up, so a shallow one costs nothing.
    for folder in image.ancestors().skip(1) {
        let folder_units: Vec<u16> = folder.as_os_str().encode_wide().collect();
        if !alias::needed(&folder_units) {
            return;
        }
        if let Some(root) = alias::root(&folder_units)
            && volume_junction::leads_to(&path(&root), folder)
        {
            alias::adopt(&folder_units, &root);
            copy_libraries(&image);
            return;
        }
    }
}

/// Create the alias of a deep `installation` and adopt it in this process.
/// An installation that needs none, or whose alias cannot be created, keeps its own path.
pub(crate) fn establish(installation: &Path) {
    retire_abandoned();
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
            "The installation's short alias could not be created; it keeps its own path"),
    }
}

/// Remove every alias at a fixed volume's root whose installation no longer exists: one that
/// was moved or deleted leaves its alias behind.
/// Copy this release's crash libraries beside the adopted alias, when its
/// executables are deep enough to be started through it. Without them a fail-fast exit of a
/// deep installation leaves no dump; every other crash report is unaffected.
fn copy_libraries(image: &Path) {
    let units: Vec<u16> = image.as_os_str().encode_wide().collect();
    let Some(aliased) =
        alias::installed(&units).ok().and_then(|installed| alias::image(&installed))
    else {
        return;
    };
    let aliased = path(&aliased);
    let (Some(alias), Some(release)) = (alias::adopted(), aliased.parent()) else { return };
    let Some(generation) = release.file_name() else { return };
    let files = alias::COPIED_LIBRARIES.map(|leaf| release.join(leaf));
    let folder = path(&alias::libraries(alias));
    if library_copies::holds(&folder, generation, &files) {
        alias::adopt_libraries();
        return;
    }
    match library_copies::ensure(&folder, generation, &files) {
        Ok(()) => alias::adopt_libraries(),
        Err(cause) => tracing::warn!(operation = "installation_libraries_uncopied", %cause,
            "The crash libraries could not be copied beside the installation's alias"),
    }
}

/// Remove the copied-library folder `folder`.
fn retire_libraries(folder: &Path) {
    let leaves = alias::COPIED_LIBRARIES.map(std::ffi::OsStr::new);
    if let Err(cause) = library_copies::remove(folder, &leaves) {
        tracing::warn!(operation = "installation_libraries_retained", %cause,
            "The library copies of an installation that is gone could not be removed");
    }
}

fn retire_abandoned() {
    for root in volume_junction::fixed_roots() {
        for folder in library_copies::orphaned(&root, alias::NAME, alias::LIBRARIES) {
            retire_libraries(&folder);
        }
    }
    for link in volume_junction::abandoned(alias::NAME) {
        let units: Vec<u16> = link.as_os_str().encode_wide().collect();
        retire_libraries(&path(&alias::libraries(&units)));
        match volume_junction::remove(&link) {
            Ok(()) => tracing::info!(
                operation = "installation_alias_retired",
                "An alias of an installation that is gone was removed"
            ),
            Err(cause) => tracing::warn!(operation = "installation_alias_retained", %cause,
                "An alias of an installation that is gone could not be removed"),
        }
    }
}

fn path(units: &[u16]) -> PathBuf {
    OsString::from_wide(units).into()
}
