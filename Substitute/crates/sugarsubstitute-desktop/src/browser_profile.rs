// SPDX-License-Identifier: AGPL-3.0-or-later
// Copyright (C) 2026 Artificial Sweetener and contributors
//! Name the main browser's profile folder in a spelling the browser can use.
//!
//! The browser's own executable is not long-path aware: it stores nothing below a profile
//! folder whose files would pass the legacy Windows path limit. A profile folder that deep is
//! given to the browser through a hidden junction at the root of its volume. The profile's
//! files stay in the installation; only the name the browser sees is short.
use crate::volume_junction;
use std::{
    ffi::OsString,
    io,
    os::windows::ffi::{OsStrExt as _, OsStringExt as _},
    path::{Path, PathBuf},
    sync::Mutex,
};
use sugarsubstitute_contracts::windows_long_paths::{LEGACY_PATH_UNITS, alias::volume_name};

/// Path units the browser needs below its profile folder for its deepest stored file.
const BROWSER_ROOM_UNITS: usize = 160;
const NAME: &str = ".SugarSubstitute-profile-";

/// The junctions this process handed the browser, removed when the desktop ends.
static USED: Mutex<Vec<PathBuf>> = Mutex::new(Vec::new());

/// Whether the browser can store its files directly below `profile`.
fn fits(profile: &Path) -> bool {
    profile.as_os_str().encode_wide().count() + BROWSER_ROOM_UNITS < LEGACY_PATH_UNITS
}

/// The junction that names `profile` to the browser.
fn junction_for(profile: &Path) -> io::Result<PathBuf> {
    let units: Vec<u16> = profile.as_os_str().encode_wide().collect();
    volume_name(&units, NAME)
        .map(|name| OsString::from_wide(&name).into())
        .ok_or_else(|| io::Error::other("The browser profile folder is not on a lettered drive"))
}

/// The folder to hand the browser for `profile`: the folder itself, or its junction.
///
/// # Errors
/// Returns the Windows error of creating the junction. An existing folder of the junction's
/// name that is not a junction is never replaced.
pub(crate) fn folder_for_browser(profile: &Path) -> io::Result<PathBuf> {
    if fits(profile) {
        return Ok(profile.to_path_buf());
    }
    let link = junction_for(profile)?;
    if volume_junction::ensure(&link, profile)? {
        tracing::info!(
            operation = "browser_profile_junction_created",
            "The browser reaches its profile folder through a junction at the volume root"
        );
    }
    // A junction an earlier run left behind is this run's to remove as well.
    let mut used = USED.lock().unwrap_or_else(std::sync::PoisonError::into_inner);
    if !used.contains(&link) {
        used.push(link.clone());
    }
    drop(used);
    Ok(link)
}

/// The installation's spelling of a folder the browser `reported`: a path below this profile's
/// junction is named below `profile`, once the junction is confirmed to still lead there.
pub(crate) fn installed_spelling(reported: Vec<u16>, profile: &Path) -> Vec<u16> {
    if fits(profile) {
        return reported;
    }
    let Ok(link) = junction_for(profile) else { return reported };
    let prefix: Vec<u16> = link.as_os_str().encode_wide().collect();
    let below = reported.get(prefix.len()..).filter(|rest| {
        reported[..prefix.len()].iter().zip(&prefix).all(|(a, b)| fold(*a) == fold(*b))
            && rest.first().is_none_or(|unit| *unit == u16::from(b'\\'))
    });
    let Some(below) = below else { return reported };
    if !volume_junction::leads_to(&link, profile) {
        return reported;
    }
    profile.as_os_str().encode_wide().chain(below.iter().copied()).collect()
}

/// Removes this process's junctions when the desktop run that holds it ends.
pub(crate) struct Retirement;

impl Drop for Retirement {
    fn drop(&mut self) {
        retire();
    }
}

/// Remove the junctions this process used; the profile's files are untouched.
fn retire() {
    let used = std::mem::take(&mut *USED.lock().unwrap_or_else(std::sync::PoisonError::into_inner));
    for link in used {
        // Removing a junction as a directory removes the name alone.
        if let Err(cause) = std::fs::remove_dir(&link) {
            tracing::warn!(operation = "browser_profile_junction_retained", %cause,
                "The browser profile junction could not be removed");
        }
    }
}

fn fold(unit: u16) -> u16 {
    if (u16::from(b'A')..=u16::from(b'Z')).contains(&unit) { unit + 32 } else { unit }
}

#[cfg(test)]
mod tests {
    use super::*;

    fn deep(base: &Path) -> PathBuf {
        let mut path = base.to_path_buf();
        for _ in 0..5 {
            path.push("a-folder-name-of-fifty-characters-long-0000000000");
        }
        path.join("profile")
    }

    #[test]
    fn a_profile_folder_with_room_for_the_browser_is_used_as_it_is() -> io::Result<()> {
        let profile = Path::new(r"E:\SugarSubstitute\user\desktop-data\profile");
        assert_eq!(folder_for_browser(profile)?, profile);
        let reported: Vec<u16> = profile.join("EBWebView").as_os_str().encode_wide().collect();
        assert_eq!(installed_spelling(reported.clone(), profile), reported);
        Ok(())
    }

    #[test]
    fn a_deep_profile_folder_reaches_the_browser_through_a_junction_that_keeps_its_files()
    -> io::Result<()> {
        let base =
            std::env::temp_dir().join(format!("sugarsubstitute-alias-{}", std::process::id()));
        let profile = deep(&base);
        std::fs::create_dir_all(&profile)?;
        let result = (|| {
            let link = folder_for_browser(&profile)?;
            assert_ne!(link, profile);
            assert!(fits(&link));
            assert_eq!(folder_for_browser(&profile)?, link, "a second launch reuses the name");
            std::fs::write(link.join("stored"), b"kept")?;
            assert_eq!(std::fs::read(profile.join("stored"))?, b"kept");
            let reported: Vec<u16> = link.join("EBWebView").as_os_str().encode_wide().collect();
            let expected: Vec<u16> = profile.join("EBWebView").as_os_str().encode_wide().collect();
            assert_eq!(installed_spelling(reported, &profile), expected);
            let elsewhere: Vec<u16> =
                Path::new(r"E:\elsewhere").as_os_str().encode_wide().collect();
            assert_eq!(installed_spelling(elsewhere.clone(), &profile), elsewhere);
            retire();
            assert!(std::fs::symlink_metadata(&link).is_err(), "the junction is removed");
            // A run that ended abnormally leaves its junction behind.
            volume_junction::ensure(&link, &profile)?;
            assert_eq!(folder_for_browser(&profile)?, link);
            retire();
            assert!(std::fs::symlink_metadata(&link).is_err(), "a leftover junction is removed");
            assert_eq!(std::fs::read(profile.join("stored"))?, b"kept");
            Ok(())
        })();
        retire();
        std::fs::remove_dir_all(&base)?;
        result
    }

    #[test]
    fn a_plain_folder_of_the_junctions_name_is_never_replaced() -> io::Result<()> {
        let base =
            std::env::temp_dir().join(format!("sugarsubstitute-taken-{}", std::process::id()));
        let profile = deep(&base);
        std::fs::create_dir_all(&profile)?;
        let link = junction_for(&profile)?;
        std::fs::create_dir(&link)?;
        let refused = folder_for_browser(&profile);
        std::fs::remove_dir(&link)?;
        std::fs::remove_dir_all(&base)?;
        assert!(refused.is_err());
        Ok(())
    }
}
