// SPDX-License-Identifier: AGPL-3.0-or-later
// Copyright (C) 2026 Artificial Sweetener and contributors
//! Give a deep folder a short name: a hidden junction at the root of its volume.
//!
//! Programs outside the application that cannot use a path at the legacy Windows limit reach
//! the folder through the junction. The folder's files stay where they are.
use std::{
    fs::OpenOptions,
    io,
    os::windows::{
        ffi::{OsStrExt as _, OsStringExt as _},
        fs::{MetadataExt as _, OpenOptionsExt as _},
        io::AsRawHandle as _,
    },
    path::{Path, PathBuf},
};
use windows::{
    Win32::{
        Foundation::HANDLE,
        Storage::FileSystem::{
            FILE_ATTRIBUTE_HIDDEN, GetDriveTypeW, GetLogicalDrives, SetFileAttributesW,
        },
        System::IO::DeviceIoControl,
    },
    core::HSTRING,
};

const OPEN_REPARSE_POINT: u32 = 0x0020_0000;
const BACKUP_SEMANTICS: u32 = 0x0200_0000;
const REPARSE_POINT: u32 = 0x400;
const MOUNT_POINT: u32 = 0xa000_0003;
const SET_REPARSE_POINT: u32 = 0x0009_00a4;
const MAX_REPARSE_BYTES: usize = 16 * 1024;
const NT_PREFIX: [u16; 4] = [92, 63, 63, 92];
const DRIVE_FIXED: u32 = 3;

/// Make `link` a junction to the existing folder `target`, keeping one that already leads
/// there. Returns whether this call created it.
///
/// # Errors
/// Returns the Windows error of creating the junction. An existing folder named `link` that
/// is not a junction is never replaced.
pub fn ensure(link: &Path, target: &Path) -> io::Result<bool> {
    match std::fs::symlink_metadata(link) {
        Ok(existing) if existing.file_attributes() & REPARSE_POINT == 0 => {
            return Err(io::Error::other("The junction's name is taken by a folder"));
        }
        Ok(_) if leads_to(link, target) => return Ok(false),
        // Removing a junction as a directory removes the name alone.
        Ok(_) => std::fs::remove_dir(link)?,
        Err(cause) if cause.kind() == io::ErrorKind::NotFound => {}
        Err(cause) => return Err(cause),
    }
    create(link, target)?;
    Ok(true)
}

/// The folder the junction `link` leads to, in ordinary spelling.
#[must_use]
pub fn target(link: &Path) -> Option<Vec<u16>> {
    plain(&std::fs::read_link(link).ok()?)
}

/// Whether the junction `link` leads to `folder`, whichever namespace spells either.
#[must_use]
pub fn leads_to(link: &Path, folder: &Path) -> bool {
    let folded = |units: Vec<u16>| units.into_iter().map(fold).collect::<Vec<_>>();
    target(link).map(folded).is_some_and(|target| plain(folder).map(folded) == Some(target))
}

fn plain(path: &Path) -> Option<Vec<u16>> {
    let units: Vec<u16> = path.as_os_str().encode_wide().collect();
    let units = units.strip_prefix(&NT_PREFIX[..]).map_or(units.clone(), <[u16]>::to_vec);
    sugarsubstitute_contracts::windows_long_paths::logical(&units).ok()
}

fn fold(unit: u16) -> u16 {
    if (u16::from(b'A')..=u16::from(b'Z')).contains(&unit) { unit + 32 } else { unit }
}

/// Create `link` as a junction to the existing folder `target`.
/// See <https://learn.microsoft.com/windows-hardware/drivers/ddi/ntifs/ns-ntifs-_reparse_data_buffer>.
fn create(link: &Path, target: &Path) -> io::Result<()> {
    if !std::fs::metadata(target)?.is_dir() {
        return Err(io::Error::other("The junction's target is not a folder"));
    }
    let display = plain(target)
        .ok_or_else(|| io::Error::other("The junction's target has no ordinary name"))?;
    let substitute: Vec<u16> = NT_PREFIX.into_iter().chain(display.iter().copied()).collect();
    let substitute_bytes = u16::try_from(substitute.len() * 2).map_err(io::Error::other)?;
    let display_bytes = u16::try_from(display.len() * 2).map_err(io::Error::other)?;
    let data_length = 8 + usize::from(substitute_bytes) + 2 + usize::from(display_bytes) + 2;
    if data_length + 8 > MAX_REPARSE_BYTES {
        return Err(io::Error::other("The junction's target name is too long to link"));
    }
    let mut buffer = Vec::new();
    buffer.try_reserve_exact(data_length + 8).map_err(io::Error::other)?;
    buffer.extend_from_slice(&MOUNT_POINT.to_le_bytes());
    buffer.extend_from_slice(&u16::try_from(data_length).map_err(io::Error::other)?.to_le_bytes());
    buffer.extend_from_slice(&0_u16.to_le_bytes());
    buffer.extend_from_slice(&0_u16.to_le_bytes());
    buffer.extend_from_slice(&substitute_bytes.to_le_bytes());
    buffer.extend_from_slice(&(substitute_bytes + 2).to_le_bytes());
    buffer.extend_from_slice(&display_bytes.to_le_bytes());
    for unit in substitute.into_iter().chain([0]).chain(display).chain([0]) {
        buffer.extend_from_slice(&unit.to_le_bytes());
    }
    std::fs::create_dir(link)?;
    let linked = (|| {
        let folder = OpenOptions::new()
            .read(true)
            .write(true)
            .share_mode(0)
            .custom_flags(OPEN_REPARSE_POINT | BACKUP_SEMANTICS)
            .open(link)?;
        let mut returned = 0;
        // SAFETY: `folder` owns this synchronous directory handle for the call. The complete
        // bounded input buffer and the returned count stay live; there is no output buffer and
        // no overlapped I/O.
        unsafe {
            DeviceIoControl(
                HANDLE(folder.as_raw_handle()),
                SET_REPARSE_POINT,
                Some(buffer.as_ptr().cast()),
                u32::try_from(buffer.len()).map_err(io::Error::other)?,
                None,
                0,
                Some(&mut returned),
                None,
            )
        }
        .map_err(io::Error::other)?;
        if folder.metadata()?.file_attributes() & REPARSE_POINT == 0 {
            return Err(io::Error::other("The junction was not created"));
        }
        drop(folder);
        // SAFETY: the name is a live NUL-terminated string for the call.
        unsafe { SetFileAttributesW(&HSTRING::from(link.as_os_str()), FILE_ATTRIBUTE_HIDDEN) }
            .map_err(io::Error::other)
    })();
    if linked.is_err() {
        // Whatever stage failed left a junction or an empty folder; removing it restores the root.
        if let Err(cause) = std::fs::remove_dir(link) {
            tracing::warn!(operation = "volume_junction_retained", %cause,
                "A junction that could not be completed could not be removed");
        }
    }
    linked
}

/// Remove the junction `link`, leaving the folder it leads to. A plain folder is left alone.
/// # Errors
/// `link` is not a junction, or the name cannot be removed.
pub fn remove(link: &Path) -> io::Result<()> {
    if target(link).is_none() {
        return Err(io::Error::other("The name is not a junction"));
    }
    // Removing a junction as a directory removes the name alone.
    std::fs::remove_dir(link)
}

/// The junctions named `<prefix>…` at the root of a fixed volume whose folder no longer exists.
#[must_use]
pub fn abandoned(prefix: &str) -> Vec<PathBuf> {
    fixed_roots().iter().flat_map(|root| abandoned_in(root, prefix)).collect()
}

/// The root folder of every fixed volume that has a drive letter.
#[must_use]
pub fn fixed_roots() -> Vec<PathBuf> {
    // SAFETY: the call takes no argument and returns a bit mask of drive letters.
    let drives = unsafe { GetLogicalDrives() };
    (0..26_u8)
        .filter(|index| drives & (1 << index) != 0)
        .map(|index| format!("{}:\\", char::from(b'A' + index)))
        // SAFETY: the name is a live NUL-terminated string for the call.
        .filter(|root| unsafe { GetDriveTypeW(&HSTRING::from(root.as_str())) } == DRIVE_FIXED)
        .map(PathBuf::from)
        .collect()
}

fn abandoned_in(folder: &Path, prefix: &str) -> Vec<PathBuf> {
    let Ok(entries) = std::fs::read_dir(folder) else { return Vec::new() };
    entries
        .flatten()
        .filter(|entry| entry.file_name().to_string_lossy().starts_with(prefix))
        .map(|entry| entry.path())
        .filter(|link| {
            target(link).is_some_and(|target| {
                let target: PathBuf = std::ffi::OsString::from_wide(&target).into();
                matches!(std::fs::metadata(&target), Err(cause) if cause.kind() == io::ErrorKind::NotFound)
            })
        })
        .collect()
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn a_junction_names_its_folder_and_is_abandoned_once_the_folder_is_gone() -> io::Result<()> {
        let base =
            std::env::temp_dir().join(format!("sugarsubstitute-junction-{}", std::process::id()));
        let folder = base.join("installed");
        std::fs::create_dir_all(&folder)?;
        let link = base.join(".Name-0123");
        let result = (|| {
            assert!(ensure(&link, &folder)?);
            assert!(!ensure(&link, &folder)?, "a junction that leads there is kept");
            std::fs::write(link.join("stored"), b"kept")?;
            assert_eq!(std::fs::read(folder.join("stored"))?, b"kept");
            assert!(leads_to(&link, &folder));
            assert!(abandoned_in(&base, ".Name-").is_empty());
            let taken = base.join(".Name-taken");
            std::fs::create_dir(&taken)?;
            assert!(ensure(&taken, &folder).is_err(), "a plain folder is never replaced");
            std::fs::remove_dir_all(&folder)?;
            assert_eq!(abandoned_in(&base, ".Name-"), std::slice::from_ref(&link));
            std::fs::remove_dir(&link)
        })();
        std::fs::remove_dir_all(&base)?;
        result
    }
}
