// SPDX-License-Identifier: AGPL-3.0-or-later
// Copyright (C) 2026 Artificial Sweetener and contributors
//! Read the Windows version a crash happened on, for its report.
//!
//! The version-query functions answer what an application's manifest claims to support rather
//! than what is installed. The kernel's shared data page holds the real numbers, mapped
//! read-only at one fixed address in every Windows process.

/// Fixed address of `KUSER_SHARED_DATA` in every Windows process.
const SHARED_DATA: usize = 0x7FFE_0000;
/// Offsets of `NtMajorVersion`, `NtMinorVersion` and `NtBuildNumber` in it.
const MAJOR: usize = 0x26C;
const MINOR: usize = 0x270;
const BUILD: usize = 0x260;

/// The Windows version as `major.minor.build`, such as `10.0.26200`.
pub fn windows_version() -> Option<String> {
    let read = |offset: usize| {
        let address = std::ptr::with_exposed_provenance::<u32>(SHARED_DATA + offset);
        // SAFETY: KUSER_SHARED_DATA is mapped read-only at this fixed address in every Windows
        // process for its whole life; these are aligned 32-bit fields documented by the WDK.
        unsafe { address.read_volatile() }
    };
    let (major, minor, build) = (read(MAJOR), read(MINOR), read(BUILD));
    (major >= 6).then(|| format!("{major}.{minor}.{build}"))
}

#[cfg(test)]
mod tests {
    /// The running Windows reports a real version.
    #[test]
    fn the_running_windows_reports_its_version() {
        let version = super::windows_version();
        let version = version.as_deref().unwrap_or("");
        let parts: Vec<u32> = version.split('.').filter_map(|part| part.parse().ok()).collect();
        assert_eq!(parts.len(), 3, "{version}");
        assert!(parts[0] >= 10 && parts[2] >= 10_000, "{version}");
    }
}
