// SPDX-License-Identifier: AGPL-3.0-or-later
// Copyright (C) 2026 Artificial Sweetener and contributors
//! Decline the Windows dialogs a page left open over a window that is leaving.
//!
//! WebView2 shows a page's file dialog from inside its own task on the UI thread. Until that
//! dialog returns, no message from the page arrives, so the page cannot save, and its message
//! bridge cannot retire, so the window cannot end. WebView2 offers no call that takes such a
//! dialog back; a window that is leaving answers it the way a person who changed their mind
//! does. A question the dialog asks, such as replacing a file, stands in front of it and is
//! answered first.
use crate::windows_thread_windows;
use windows::Win32::{
    Foundation::{HWND, LPARAM, WPARAM},
    UI::{
        Controls::TDM_CLICK_BUTTON,
        Input::KeyboardAndMouse::IsWindowEnabled,
        WindowsAndMessaging::{GW_OWNER, GetWindow, IDNO, PostMessageW, WM_CLOSE},
    },
};

/// The class Windows gives every dialog box.
const DIALOG_CLASS: &str = "#32770";

/// The dialogs one leaving window declines, each asked once.
#[derive(Debug, Default)]
pub(crate) struct PageDialogs {
    declined: Option<HWND>,
}

impl PageDialogs {
    /// Decline the front dialog over `window`, on the thread that owns both. The dialog under
    /// it comes to the front once this one returned, so a leaving window calls this every turn.
    pub(crate) fn decline_front(&mut self, window: HWND) {
        let Some((dialog, question)) = front_over(window) else { return };
        if self.declined.replace(dialog) == Some(dialog) {
            return;
        }
        tracing::info!(
            operation = "page_dialog_declined",
            question,
            "The window is leaving; the dialog its page left open is declined"
        );
        // A question that offers no way out but its buttons ignores being closed.
        if question {
            post(dialog, TDM_CLICK_BUTTON.0.unsigned_abs(), WPARAM(IDNO.0.unsigned_abs() as usize));
        }
        post(dialog, WM_CLOSE, WPARAM(0));
    }
}

/// The dialog over `window` that takes input now, and whether it asks something about another
/// dialog. Windows disables a dialog while another stands in front of it.
fn front_over(window: HWND) -> Option<(HWND, bool)> {
    windows_thread_windows::all().into_iter().find_map(|dialog| {
        // SAFETY: A plain query of a window of this thread.
        let front = unsafe { IsWindowEnabled(dialog) }.as_bool() && is_dialog(dialog);
        let owner = owner(dialog).filter(|_| front)?;
        (root(owner) == Some(window)).then_some((dialog, owner != window))
    })
}

/// The window the dialogs from `above` upwards belong to. A dialog of another window that
/// `window` owns, such as a report's, belongs to that one.
fn root(above: HWND) -> Option<HWND> {
    std::iter::successors(Some(above), |dialog| owner(*dialog)).find(|above| !is_dialog(*above))
}

fn is_dialog(hwnd: HWND) -> bool {
    windows_thread_windows::class_name(hwnd).as_deref() == Some(DIALOG_CLASS)
}

/// The window that owns `hwnd`.
fn owner(hwnd: HWND) -> Option<HWND> {
    // SAFETY: A plain query of a window of this thread.
    unsafe { GetWindow(hwnd, GW_OWNER) }.ok().filter(|owner| !owner.is_invalid())
}

fn post(dialog: HWND, message: u32, value: WPARAM) {
    // SAFETY: The message carries no pointer, and the dialog's own thread takes it.
    if let Err(cause) = unsafe { PostMessageW(Some(dialog), message, value, LPARAM(0)) } {
        tracing::warn!(operation = "page_dialog_declined", cause = %cause,
            "The dialog could not be told");
    }
}

#[cfg(test)]
#[path = "windows_page_dialogs_tests.rs"]
mod tests;
