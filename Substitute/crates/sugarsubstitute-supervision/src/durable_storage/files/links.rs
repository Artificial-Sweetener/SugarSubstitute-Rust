// SPDX-License-Identifier: AGPL-3.0-or-later
// Copyright (C) 2026 Artificial Sweetener and contributors
//! A junction or symbolic link is a name for content that lives elsewhere: recognise one,
//! find the folder it leads to, and remove the name without touching that content.
use super::{REPARSE_POINT, invalid};
use std::{
    io,
    os::windows::fs::MetadataExt,
    path::{Component, Path, PathBuf, Prefix},
};

/// Whether `path` is itself a junction or symbolic link.
pub(crate) fn is_link(path: &Path) -> io::Result<bool> {
    match std::fs::symlink_metadata(path) {
        Ok(metadata) => {
            Ok(metadata.file_attributes() & REPARSE_POINT != 0 && std::fs::read_link(path).is_ok())
        }
        Err(cause) if cause.kind() == io::ErrorKind::NotFound => Ok(false),
        Err(cause) => Err(cause),
    }
}

/// Remove a junction or symbolic link itself, leaving the content it leads to. An absent
/// name is already removed.
pub(crate) fn remove_link(path: &Path) -> io::Result<()> {
    let removed = match std::fs::symlink_metadata(path) {
        // A junction reports as a link, not a folder, so its directory attribute decides.
        Ok(metadata) if metadata.file_attributes() & 0x10 != 0 => std::fs::remove_dir(path),
        Ok(_) => std::fs::remove_file(path),
        Err(cause) => Err(cause),
    };
    match removed {
        Err(cause) if cause.kind() == io::ErrorKind::NotFound => Ok(()),
        other => other,
    }
}

/// The local folder a link names, in the namespace `link` is spelled in.
pub(crate) fn link_target(link: &Path) -> io::Result<PathBuf> {
    let canonical = std::fs::canonicalize(link)?;
    let Some(Component::Prefix(prefix)) = canonical.components().next() else {
        return Err(invalid("Select an absolute local folder below a drive root"));
    };
    let Prefix::VerbatimDisk(drive) = prefix.kind() else {
        return Err(invalid("Select an absolute local folder below a drive root"));
    };
    let verbatim = matches!(link.components().next(),
        Some(Component::Prefix(prefix)) if matches!(prefix.kind(), Prefix::VerbatimDisk(_)));
    if verbatim {
        return Ok(canonical);
    }
    let mut target = PathBuf::from(format!("{}:", char::from(drive)));
    for component in canonical.components().skip(1) {
        target.push(component);
    }
    Ok(target)
}
