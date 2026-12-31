// SPDX-License-Identifier: AGPL-3.0-or-later
// Copyright (C) 2026 Artificial Sweetener and contributors
//! List the top-level windows of the calling thread and name each one's class.
use windows::{
    Win32::{
        Foundation::{HWND, LPARAM, TRUE},
        System::Threading::GetCurrentThreadId,
        UI::WindowsAndMessaging::{EnumThreadWindows, GetClassNameW},
    },
    core::BOOL,
};

/// Every top-level window of the calling thread.
pub(crate) fn all() -> Vec<HWND> {
    unsafe extern "system" fn collect(hwnd: HWND, found: LPARAM) -> BOOL {
        // SAFETY: `found` is the Vec this call lends for the synchronous enumeration only.
        unsafe { (*(found.0 as *mut Vec<HWND>)).push(hwnd) };
        TRUE
    }
    let mut found = Vec::new();
    // SAFETY: The enumeration is synchronous and `found` outlives it. A thread without
    // windows reports failure, which is the empty result.
    let _ = unsafe {
        EnumThreadWindows(GetCurrentThreadId(), Some(collect), LPARAM(&raw mut found as isize))
    };
    found
}

/// The class name of `hwnd`, or `None` when it cannot be read.
pub(crate) fn class_name(hwnd: HWND) -> Option<String> {
    let mut buffer = [0_u16; 256];
    // SAFETY: The buffer outlives the call and its length bounds the copy.
    let length = unsafe { GetClassNameW(hwnd, &mut buffer) };
    let length = usize::try_from(length).ok().filter(|length| *length > 0)?;
    String::from_utf16(&buffer[..length]).ok()
}
