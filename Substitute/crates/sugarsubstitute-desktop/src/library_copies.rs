// SPDX-License-Identifier: AGPL-3.0-or-later
// Copyright (C) 2026 Artificial Sweetener and contributors
//! Keep copies of library files of a deep folder under short names that cross no junction, in
//! a hidden folder at the root of their volume.
//!
//! Windows Error Reporting loads a crash helper neither through a junction nor by a path at
//! the legacy Windows limit. A copy is an ordinary file of its own: the installed file keeps
//! its single name, and a copy is used only while its bytes are the installed file's.
use std::{
    ffi::{OsStr, OsString},
    io,
    os::windows::fs::MetadataExt as _,
    path::{Path, PathBuf},
};
use windows::{
    Win32::Storage::FileSystem::{FILE_ATTRIBUTE_HIDDEN, SetFileAttributesW},
    core::HSTRING,
};

const REPARSE_POINT: u32 = 0x400;
const DIRECTORY: u32 = 0x10;
/// The suffix of a copy that is still being written.
const PARTIAL: &str = ".partial";

/// Copy each of `files` into `folder\release`, keeping a copy that already has its bytes, and
/// remove the copies of every other release that nothing holds loaded.
///
/// # Errors
/// Returns the Windows error of creating the folders or a copy. A name of `folder` taken by
/// anything but a plain folder is never replaced.
pub fn ensure(folder: &Path, release: &OsStr, files: &[PathBuf]) -> io::Result<()> {
    if plain_folder(folder)? {
        retire_others(folder, release, files);
    } else {
        std::fs::create_dir(folder).or_else(existing)?;
        // SAFETY: the name is a live NUL-terminated string for the call.
        unsafe { SetFileAttributesW(&HSTRING::from(folder.as_os_str()), FILE_ATTRIBUTE_HIDDEN) }
            .map_err(io::Error::other)?;
    }
    let copies = folder.join(release);
    if !plain_folder(&copies)? {
        std::fs::create_dir(&copies).or_else(existing)?;
    }
    files.iter().try_for_each(|file| copy(&copies.join(leaf(file)?), file))
}

/// Whether `folder\release` holds a copy of each of `files` with that file's bytes.
#[must_use]
pub fn holds(folder: &Path, release: &OsStr, files: &[PathBuf]) -> bool {
    files
        .iter()
        .all(|file| leaf(file).is_ok_and(|name| same_bytes(&folder.join(release).join(name), file)))
}

/// Remove `folder` and the copies named `leaves` in each release folder below it. Anything
/// else found there stays, and so then does its folder.
///
/// A folder that does not exist is already removed.
///
/// # Errors
/// `folder` is not a plain folder, or something other than those copies is left in it.
pub fn remove(folder: &Path, leaves: &[&OsStr]) -> io::Result<()> {
    if !plain_folder(folder)? {
        return Ok(());
    }
    for release in std::fs::read_dir(folder)?.flatten() {
        remove_release(&release.path(), leaves)?;
    }
    std::fs::remove_dir(folder)
}

/// The plain folders named `<prefix>…<suffix>` at `root` whose sibling without the suffix is
/// gone.
#[must_use]
pub fn orphaned(root: &Path, prefix: &str, suffix: &str) -> Vec<PathBuf> {
    let Ok(entries) = std::fs::read_dir(root) else { return Vec::new() };
    entries
        .flatten()
        .filter_map(|entry| {
            let name = entry.file_name().to_string_lossy().into_owned();
            let sibling = name.strip_prefix(prefix).and(name.strip_suffix(suffix))?;
            let gone = matches!(std::fs::symlink_metadata(root.join(sibling)),
                Err(cause) if cause.kind() == io::ErrorKind::NotFound);
            (gone && plain_folder(&entry.path()).is_ok_and(|plain| plain)).then(|| entry.path())
        })
        .collect()
}

/// Whether `path` is a folder that is no link. A missing name is `false`.
fn plain_folder(path: &Path) -> io::Result<bool> {
    match std::fs::symlink_metadata(path) {
        Ok(found) => {
            let attributes = found.file_attributes();
            if attributes & REPARSE_POINT != 0 || attributes & DIRECTORY == 0 {
                return Err(io::Error::other("The copies' folder name is taken"));
            }
            Ok(true)
        }
        Err(cause) if cause.kind() == io::ErrorKind::NotFound => Ok(false),
        Err(cause) => Err(cause),
    }
}

/// Another process of the installation created the same folder first.
fn existing(cause: io::Error) -> io::Result<()> {
    if cause.kind() == io::ErrorKind::AlreadyExists { Ok(()) } else { Err(cause) }
}

fn leaf(file: &Path) -> io::Result<&OsStr> {
    file.file_name().ok_or_else(|| io::Error::other("A copied library has no file name"))
}

fn partial(name: &Path) -> PathBuf {
    let mut partial = OsString::from(name.as_os_str());
    partial.push(PARTIAL);
    partial.into()
}

fn same_bytes(left: &Path, right: &Path) -> bool {
    let sizes = std::fs::metadata(left).and_then(|left| Ok((left, std::fs::metadata(right)?)));
    sizes.is_ok_and(|(left, right)| left.len() == right.len())
        && std::fs::read(left).and_then(|left| Ok(left == std::fs::read(right)?)).unwrap_or(false)
}

/// The copy appears under its name complete: it is written beside the name and renamed.
fn copy(name: &Path, file: &Path) -> io::Result<()> {
    if same_bytes(name, file) {
        return Ok(());
    }
    let staged = partial(name);
    let written = std::fs::copy(file, &staged).and_then(|_| std::fs::rename(&staged, name));
    match written {
        // Another process of the installation wrote the same copy first.
        Err(_) if same_bytes(name, file) => Ok(()),
        other => other,
    }
}

/// Releases other than `release` lose their copies; one a running process still has loaded
/// keeps them until a later start.
fn retire_others(folder: &Path, release: &OsStr, files: &[PathBuf]) {
    let leaves: Vec<&OsStr> = files.iter().filter_map(|file| file.file_name()).collect();
    let Ok(entries) = std::fs::read_dir(folder) else { return };
    for entry in entries.flatten().filter(|entry| entry.file_name() != release) {
        if let Err(cause) = remove_release(&entry.path(), &leaves) {
            tracing::debug!(operation = "library_copies_retained", %cause,
                "Another release's library copies are still in use");
        }
    }
}

fn remove_release(release: &Path, leaves: &[&OsStr]) -> io::Result<()> {
    for leaf in leaves {
        let name = release.join(leaf);
        for file in [partial(&name), name] {
            match std::fs::remove_file(file) {
                Err(cause) if cause.kind() != io::ErrorKind::NotFound => return Err(cause),
                _ => {}
            }
        }
    }
    std::fs::remove_dir(release)
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn a_library_is_copied_for_its_release_and_the_copy_goes_with_the_release() -> io::Result<()> {
        let base =
            std::env::temp_dir().join(format!("sugarsubstitute-copies-{}", std::process::id()));
        let installed = base.join("installed");
        std::fs::create_dir_all(&installed)?;
        let result = (|| {
            let files = [installed.join("client.dll"), installed.join("helper.dll")];
            std::fs::write(&files[0], b"client")?;
            std::fs::write(&files[1], b"helper")?;
            let folder = base.join(".Name-0123-libraries");
            let first = OsStr::new("first");
            ensure(&folder, first, &files)?;
            ensure(&folder, first, &files)?;
            assert!(holds(&folder, first, &files));
            assert_eq!(std::fs::read(folder.join("first").join("helper.dll"))?, b"helper");
            // A copy whose bytes are no longer the installed file's is written again.
            std::fs::write(&files[1], b"second helper")?;
            assert!(!holds(&folder, first, &files));
            std::fs::write(folder.join("first").join("helper.dll.partial"), b"interrupted")?;
            ensure(&folder, first, &files)?;
            assert_eq!(std::fs::read(folder.join("first").join("helper.dll"))?, b"second helper");
            assert!(!folder.join("first").join("helper.dll.partial").exists());
            // The next release takes its own copies, and the release before it loses its own.
            let second = OsStr::new("second");
            ensure(&folder, second, &files)?;
            assert!(holds(&folder, second, &files));
            assert!(!folder.join("first").exists());
            // A folder whose alias is gone is found and removed; the installed files stay.
            assert_eq!(orphaned(&base, ".Name-", "-libraries"), std::slice::from_ref(&folder));
            std::fs::create_dir(base.join(".Name-0123"))?;
            assert!(orphaned(&base, ".Name-", "-libraries").is_empty());
            let leaves: Vec<&OsStr> = files.iter().filter_map(|file| file.file_name()).collect();
            std::fs::write(folder.join("second").join("unknown"), b"kept")?;
            assert!(remove(&folder, &leaves).is_err(), "an unknown file keeps its folder");
            std::fs::remove_file(folder.join("second").join("unknown"))?;
            remove(&folder, &leaves)?;
            assert!(!folder.exists());
            remove(&folder, &leaves)?;
            assert_eq!(std::fs::read(&files[0])?, b"client");
            let taken = base.join("taken");
            std::fs::write(&taken, b"file")?;
            assert!(ensure(&taken, first, &files).is_err(), "a taken name is never replaced");
            Ok(())
        })();
        std::fs::remove_dir_all(&base)?;
        result
    }
}
