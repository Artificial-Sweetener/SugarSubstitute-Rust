// SPDX-License-Identifier: AGPL-3.0-or-later
// Copyright (C) 2026 Artificial Sweetener and contributors
//! Say once, in the operational log, when pointer input stops reaching the browser.
//!
//! A page that takes no clicks at all looks frozen to the person using it. The log then shows
//! whether the host refused the input, and why. A window whose input is suspended, as it is while
//! its page is replaced or retired, refuses input as intended and is recorded for diagnosis only.
//! An active window whose event fence no longer accepts is the fault worth a warning. Each run of
//! one kind of refusal is logged once, and admission ends the run.

use std::cell::Cell;

use windows::Win32::Foundation::{LPARAM, WPARAM};

use super::{State, mouse};

/// Why the current run of refused pointer input is refused.
#[derive(Clone, Copy, Debug, Eq, PartialEq)]
enum Refusal {
    /// The window's input is suspended; nothing is expected to reach its browser.
    Suspended,
    /// The window is active and its event fence refuses the input.
    Fenced,
}

/// One run of refused input at a time, so a stuck window does not flood the log.
#[derive(Default)]
pub(super) struct RefusalLog {
    logged: Cell<Option<Refusal>>,
}

impl RefusalLog {
    /// Whether input reaches the browser: the window is active and accepting. Admission ends
    /// the current run of refusals.
    pub(super) fn admit(&self, active: bool, accepting: bool) -> bool {
        let admitted = active && accepting;
        if admitted {
            self.logged.set(None);
        }
        admitted
    }

    /// Record a pointer message the window refused, once for each run of one kind of refusal.
    pub(super) fn refused_pointer(&self, active: bool, accepting: bool) {
        let refusal = if active { Refusal::Fenced } else { Refusal::Suspended };
        if self.logged.replace(Some(refusal)) == Some(refusal) {
            return;
        }
        match refusal {
            Refusal::Suspended => tracing::debug!(
                operation = "browser_input_suspended",
                accepting,
                "Pointer input is held while the window's input is suspended"
            ),
            Refusal::Fenced => tracing::warn!(
                operation = "browser_input_refused",
                "Pointer input is not reaching the browser"
            ),
        }
    }
}

impl State {
    /// Whether input reaches the browser now.
    pub(super) fn admits(&self) -> bool {
        self.refusals.admit(self.active.get(), self.events.accepting())
    }

    /// Record a pointer message this window is refusing; each run of refusals is logged once.
    pub(super) fn note_refused_pointer(&self, message: u32, wparam: WPARAM, lparam: LPARAM) {
        if self.admits() {
            return;
        }
        if mouse(message, wparam, lparam).is_some() || self.pen_message(message, wparam).is_some() {
            self.refusals.refused_pointer(self.active.get(), self.events.accepting());
        }
    }
}

#[cfg(test)]
mod tests {
    use super::{Refusal, RefusalLog};

    #[test]
    fn a_run_of_refusals_is_logged_once_and_admission_ends_it() {
        let log = RefusalLog::default();
        assert!(!log.admit(true, false));
        log.refused_pointer(true, false);
        assert_eq!(log.logged.get(), Some(Refusal::Fenced));
        log.refused_pointer(true, false);
        assert_eq!(log.logged.get(), Some(Refusal::Fenced));
        assert!(log.admit(true, true));
        assert_eq!(log.logged.get(), None);
    }

    #[test]
    fn refusing_without_a_pointer_message_starts_no_run() {
        let log = RefusalLog::default();
        assert!(!log.admit(false, true));
        assert!(!log.admit(true, false));
        assert_eq!(log.logged.get(), None);
    }

    #[test]
    fn a_suspended_window_is_not_reported_as_a_fault_until_its_fence_refuses() {
        let log = RefusalLog::default();
        log.refused_pointer(false, true);
        assert_eq!(log.logged.get(), Some(Refusal::Suspended));
        log.refused_pointer(false, false);
        assert_eq!(log.logged.get(), Some(Refusal::Suspended));
        log.refused_pointer(true, false);
        assert_eq!(log.logged.get(), Some(Refusal::Fenced));
    }
}
