// SPDX-License-Identifier: AGPL-3.0-or-later
// Copyright (C) 2026 Artificial Sweetener and contributors
//! Let Windows Error Reporting load crashpad's helper for the running release.
//!
//! A fail-fast exit skips every in-process handler. Windows Error Reporting then loads the
//! runtime exception helpers listed for the user under [`HELPERS`], and crashpad's helper
//! writes the dump. Like Chrome, the application lists its helper at each start and keeps it
//! listed between runs, so a crash early in the next start is covered too. An update installs
//! into a new release folder, so the start also removes this installation's entries for its
//! other releases. Entries of any other application or installation are never touched.
use std::path::Path;
use windows::{
    Win32::{Foundation::ERROR_NO_MORE_ITEMS, System::Registry::*},
    core::{HSTRING, PCWSTR, PWSTR},
};

/// The per-user list Windows Error Reporting reads runtime exception helpers from.
pub(crate) const HELPERS: &str =
    r"Software\Microsoft\Windows\Windows Error Reporting\RuntimeExceptionHelperModules";
/// crashpad's helper, shipped beside the crash client in each release folder.
pub(crate) const HELPER_FILE: &str = "crashpad_wer.dll";
/// Bound on entries read from the list; other applications' entries are counted, not changed.
const MAX_ENTRIES: u32 = 256;

/// List `helper` for Windows Error Reporting and remove this installation's entries for its
/// other releases. Returns how many earlier entries were removed.
/// # Errors
/// Preserves the Windows error of opening, writing or enumerating the per-user list.
pub(crate) fn register(helper: &Path) -> windows::core::Result<usize> {
    let mut key = HKEY::default();
    // SAFETY: the subkey is a NUL-terminated constant; `key` receives the opened handle.
    unsafe {
        RegCreateKeyExW(
            HKEY_CURRENT_USER,
            &HSTRING::from(HELPERS),
            None,
            None,
            REG_OPTION_NON_VOLATILE,
            KEY_QUERY_VALUE | KEY_SET_VALUE,
            None,
            &mut key,
            None,
        )
    }
    .ok()?;
    let result = list_and_prune(key, helper);
    // SAFETY: `key` was opened above and is closed once.
    let closed = unsafe { RegCloseKey(key) }.ok();
    let removed = result?;
    closed?;
    Ok(removed)
}

fn list_and_prune(key: HKEY, helper: &Path) -> windows::core::Result<usize> {
    let name = HSTRING::from(helper.as_os_str());
    // Windows Error Reporting loads a listed helper whose value is the DWORD 0.
    let enabled = 0u32.to_le_bytes();
    // SAFETY: `key` is open with KEY_SET_VALUE; name and data are borrowed for the call.
    unsafe { RegSetValueExW(key, &name, None, REG_DWORD, Some(&enabled)) }.ok()?;
    let mut stale = Vec::new();
    let mut buffer = vec![0u16; 32_768];
    for index in 0..MAX_ENTRIES {
        let mut length = buffer.len() as u32;
        // SAFETY: `buffer` holds `length` UTF-16 units; only the name is read.
        let status = unsafe {
            RegEnumValueW(
                key,
                index,
                Some(PWSTR(buffer.as_mut_ptr())),
                &mut length,
                None,
                None,
                None,
                None,
            )
        };
        if status == ERROR_NO_MORE_ITEMS {
            break;
        }
        status.ok()?;
        let entry = String::from_utf16_lossy(&buffer[..length as usize]);
        if other_release(helper, &entry) {
            stale.push(HSTRING::from(entry));
        }
    }
    for entry in &stale {
        // SAFETY: `key` is open with KEY_SET_VALUE; the name is borrowed for the call.
        unsafe { RegDeleteValueW(key, PCWSTR(entry.as_ptr())) }.ok()?;
    }
    Ok(stale.len())
}

/// Whether `entry` lists this helper in another release folder of the same installation:
/// `<installation>\releases\<other>\crashpad_wer.dll` beside the current
/// `<installation>\releases\<release>\crashpad_wer.dll`. A deep installation's helper is named
/// in the copied-library folder beside its alias, `<alias>-libraries\<release>\…`: its other
/// releases there are stale, and so is any entry under the alias itself. Windows paths compare
/// without case.
pub(crate) fn other_release(helper: &Path, entry: &str) -> bool {
    use sugarsubstitute_contracts::windows_long_paths::alias::LIBRARIES;
    let entry = Path::new(entry);
    let folded = |path: &Path| path.as_os_str().to_string_lossy().to_lowercase();
    let named = |path: &Path, name: &str| {
        path.file_name().is_some_and(|leaf| leaf.to_string_lossy().eq_ignore_ascii_case(name))
    };
    let (Some(home), Some(listed)) =
        (helper.parent().and_then(Path::parent), entry.parent().and_then(Path::parent))
    else {
        return false;
    };
    let copied = folded(home).ends_with(LIBRARIES);
    let beside = (named(home, "releases") || copied) && folded(listed) == folded(home);
    let under_alias = copied
        && named(listed, "releases")
        && listed
            .parent()
            .is_some_and(|alias| format!("{}{LIBRARIES}", folded(alias)) == folded(home));
    named(entry, HELPER_FILE) && folded(entry) != folded(helper) && (beside || under_alias)
}

#[cfg(test)]
mod tests {
    use super::*;

    /// Only this installation's helper in its other release folders is removed; the current
    /// release, other installations and other applications keep their entries.
    #[test]
    fn only_this_installations_other_releases_are_stale() {
        let helper = Path::new(r"D:\SugarSubstitute\releases\b2\crashpad_wer.dll");
        assert!(other_release(helper, r"D:\SugarSubstitute\releases\a1\crashpad_wer.dll"));
        assert!(other_release(helper, r"d:\sugarsubstitute\RELEASES\a1\CRASHPAD_WER.DLL"));
        assert!(!other_release(helper, r"D:\SugarSubstitute\releases\b2\crashpad_wer.dll"));
        assert!(!other_release(helper, r"d:\sugarsubstitute\releases\B2\crashpad_wer.dll"));
        assert!(!other_release(helper, r"E:\SugarSubstitute\releases\a1\crashpad_wer.dll"));
        assert!(!other_release(helper, r"D:\SugarSubstitute\releases\a1\other.dll"));
        assert!(!other_release(helper, r"C:\Program Files\Google\Chrome\chrome_wer.dll"));
        assert!(!other_release(helper, r"D:\SugarSubstitute\releases\a1\x\crashpad_wer.dll"));
        let copied = Path::new(r"E:\.SugarSubstitute-0123-libraries\b2\crashpad_wer.dll");
        assert!(other_release(copied, r"E:\.SugarSubstitute-0123-libraries\a1\crashpad_wer.dll"));
        assert!(other_release(copied, r"e:\.sugarsubstitute-0123\releases\b2\crashpad_wer.dll"));
        assert!(!other_release(copied, r"E:\.SugarSubstitute-0123-libraries\B2\crashpad_wer.dll"));
        assert!(!other_release(copied, r"E:\.SugarSubstitute-4567\releases\b2\crashpad_wer.dll"));
        assert!(!other_release(copied, r"E:\.SugarSubstitute-4567-libraries\a1\crashpad_wer.dll"));
        let outside = Path::new(r"D:\Elsewhere\b2\crashpad_wer.dll");
        assert!(!other_release(outside, r"D:\Elsewhere\a1\crashpad_wer.dll"));
    }
}
