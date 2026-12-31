// SPDX-License-Identifier: AGPL-3.0-or-later
// Copyright (C) 2026 Artificial Sweetener and contributors
//! Keep another program's synchronous repaint from ending a process with a Tao event loop.
//!
//! Tao 0.37 creates a hidden thread-target window per event loop and uses its WM_PAINT only to
//! learn that the message queue is empty: the handler flushes the paint messages of Tao's
//! windows and asserts that no flush is already running. The window is a visible layered popup,
//! so a program that repaints every window synchronously (RedrawWindow or UpdateWindow from
//! another thread) delivers it a sent WM_PAINT. When that send arrives while a flush is peeking
//! messages, from any of the loop's windows, the assertion panics and the process ends.
//!
//! Queued WM_PAINT is never sent, so a sent WM_PAINT carries nothing Tao needs: this subclass
//! validates it and answers without reaching Tao. Everything else passes through unchanged.
//! Install it on the UI thread right after every event loop is built.
use crate::windows_thread_windows::{all as thread_windows, class_name};
use windows::Win32::{
    Foundation::{HWND, LPARAM, LRESULT, WPARAM},
    Graphics::Gdi::ValidateRect,
    UI::{
        Shell::{DefSubclassProc, RemoveWindowSubclass, SetWindowSubclass},
        WindowsAndMessaging::{ISMEX_NOSEND, InSendMessageEx, WM_CLOSE, WM_NCDESTROY, WM_PAINT},
    },
};

/// The class Tao 0.37 registers for its hidden thread-target window.
const TAO_THREAD_TARGET_CLASS: &str = "Tao Thread Event Target";
/// This subclass's identity among the thread target's subclasses.
const SUBCLASS_ID: usize = 0x5355_4750; // "SUGP"

/// Guard every Tao thread-target window of the calling thread. Installing twice replaces the
/// same subclass, so calling it after each event loop is built is safe.
pub(crate) fn guard_current_thread() {
    for hwnd in thread_windows() {
        if class_name(hwnd).as_deref() == Some(TAO_THREAD_TARGET_CLASS) {
            guard(hwnd);
        }
    }
}

/// Install the guard on one window owned by the calling thread. A window that cannot be
/// subclassed keeps Tao's own behaviour; nothing else depends on the guard.
pub(crate) fn guard(hwnd: HWND) {
    // SAFETY: `hwnd` belongs to the calling thread and the procedure keeps no data.
    let installed = unsafe { SetWindowSubclass(hwnd, Some(procedure), SUBCLASS_ID, 0) };
    if !installed.as_bool() {
        tracing::warn!(
            operation = "thread_target_paint_guard",
            "The event loop's paint guard could not be installed"
        );
    }
}

/// Whether a message with `send` flags is a WM_PAINT another thread sent synchronously.
fn sent_paint(message: u32, send: u32) -> bool {
    message == WM_PAINT && send != ISMEX_NOSEND
}

/// Whether `message` would close the thread target window from outside.
///
/// The window is a visible, unowned top-level window, so a program that closes a process's main
/// windows (`Process.CloseMainWindow`, an "end task" tool, the Restart Manager) picks it and posts
/// WM_CLOSE. Tao does not answer it, so the default handler destroys the window, and with it the
/// target every `EventLoopProxy` wake is posted to: each later completion wake fails, a coordinator
/// stops answering and is ended by its custodian, and a custody helper spins on wakes it can never
/// deliver. Tao closes its loop by destroying the window itself, never through WM_CLOSE.
fn closes_target(message: u32) -> bool {
    message == WM_CLOSE
}

unsafe extern "system" fn procedure(
    hwnd: HWND,
    message: u32,
    wparam: WPARAM,
    lparam: LPARAM,
    _id: usize,
    _data: usize,
) -> LRESULT {
    // SAFETY: Reads only the calling thread's current message state.
    if sent_paint(message, unsafe { InSendMessageEx(None) }) {
        // SAFETY: Validating this thread's own window has no other effect.
        let _ = unsafe { ValidateRect(Some(hwnd), None) };
        return LRESULT(0);
    }
    if closes_target(message) {
        tracing::info!(
            operation = "thread_target_close_refused",
            "A request to close the event loop's target window was refused"
        );
        return LRESULT(0);
    }
    if message == WM_NCDESTROY {
        // SAFETY: The window is being destroyed on its own thread.
        let _ = unsafe { RemoveWindowSubclass(hwnd, Some(procedure), SUBCLASS_ID) };
    }
    // SAFETY: Every other message keeps the window's own procedure chain.
    unsafe { DefSubclassProc(hwnd, message, wparam, lparam) }
}

#[cfg(test)]
#[path = "windows_thread_target_tests.rs"]
mod tests;
