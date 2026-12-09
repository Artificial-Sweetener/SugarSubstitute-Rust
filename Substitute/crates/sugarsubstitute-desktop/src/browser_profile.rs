// SPDX-License-Identifier: AGPL-3.0-or-later
// Copyright (C) 2026 Artificial Sweetener and contributors
//! Name the main browser's profile folder in a spelling the browser can use.
//!
//! The browser's own executable is not long-path aware: it stores nothing below a profile
//! folder whose files would pass the legacy Windows path limit. A profile folder that deep is
//! given to the browser through the installation's short alias. The profile's files stay in
//! the installation; only the name the browser sees is short.
use std::{
    ffi::OsString,
    os::windows::ffi::{OsStrExt as _, OsStringExt as _},
    path::{Path, PathBuf},
};
use sugarsubstitute_contracts::windows_long_paths::alias;

/// The folder to hand the browser for `profile`: the folder itself, or its short spelling.
pub(crate) fn folder_for_browser(profile: &Path) -> PathBuf {
    let units: Vec<u16> = profile.as_os_str().encode_wide().collect();
    alias::short(&units, alias::BROWSER_ROOM_UNITS)
        .map_or_else(|| profile.to_path_buf(), |short| OsString::from_wide(&short).into())
}

/// The installation's spelling of a folder the browser `reported`: a path below the short
/// spelling of `profile` is named below `profile`.
pub(crate) fn installed_spelling(reported: Vec<u16>, profile: &Path) -> Vec<u16> {
    let given = folder_for_browser(profile);
    if given == profile {
        return reported;
    }
    let prefix: Vec<u16> = given.as_os_str().encode_wide().collect();
    let below = reported.get(prefix.len()..).filter(|rest| {
        reported[..prefix.len()].iter().zip(&prefix).all(|(a, b)| fold(*a) == fold(*b))
            && rest.first().is_none_or(|unit| *unit == u16::from(b'\\'))
    });
    match below {
        Some(below) => profile.as_os_str().encode_wide().chain(below.iter().copied()).collect(),
        None => reported,
    }
}

fn fold(unit: u16) -> u16 {
    if (u16::from(b'A')..=u16::from(b'Z')).contains(&unit) { unit + 32 } else { unit }
}

#[cfg(test)]
mod tests {
    use super::*;

    fn wide(path: &Path) -> Vec<u16> {
        path.as_os_str().encode_wide().collect()
    }

    #[test]
    fn a_profile_folder_with_room_for_the_browser_is_used_as_it_is() {
        let profile = Path::new(r"E:\SugarSubstitute\user\desktop-data\profile");
        assert_eq!(folder_for_browser(profile), profile);
        let reported = wide(&profile.join("EBWebView"));
        assert_eq!(installed_spelling(reported.clone(), profile), reported);
    }

    #[test]
    fn a_deep_profile_folder_reaches_the_browser_through_the_installations_alias() {
        let installation = PathBuf::from(format!(
            r"Q:\{}\Installed",
            ["folder-of-forty-characters-0000000000000"; 6].join(r"\")
        ));
        let root = alias::root(&wide(&installation)).unwrap_or_default();
        assert!(alias::adopt(&wide(&installation), &root));
        let profile = installation.join(r"user\desktop-data\profile");
        let given = folder_for_browser(&profile);
        let short = PathBuf::from(OsString::from_wide(&root)).join(r"user\desktop-data\profile");
        assert_eq!(given, short);
        assert_eq!(
            installed_spelling(wide(&given.join("EBWebView")), &profile),
            wide(&profile.join("EBWebView"))
        );
        let elsewhere = wide(Path::new(r"Q:\elsewhere"));
        assert_eq!(installed_spelling(elsewhere.clone(), &profile), elsewhere);
    }
}
