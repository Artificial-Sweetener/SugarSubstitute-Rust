// SPDX-License-Identifier: AGPL-3.0-or-later
// Copyright (C) 2026 Artificial Sweetener and contributors
//! Coalesce native replacement intent only after an actual Main reveal.
use crate::MainReloadReason;
/// Whether a window may be replaced for `reason`. A revealed page is replaced for either
/// reason. A replacement window that loses its browser before its page is shown is replaced
/// too: its browser is gone, so that page can never be revealed.
pub(crate) const fn replaceable(
    revealed: bool,
    replacement: bool,
    reason: MainReloadReason,
) -> bool {
    revealed || replacement && matches!(reason, MainReloadReason::ProcessFailed)
}
/// One current actor's fixed pending intent; no page or native capability is stored here.
#[derive(Default)]
pub(crate) struct ReloadAdmission {
    pending: bool,
}
impl ReloadAdmission {
    /// MainActor supplies whether its window may be replaced; duplicates have no further effect.
    pub(crate) fn request(
        &mut self,
        replaceable: bool,
        reason: MainReloadReason,
    ) -> Option<MainReloadReason> {
        if self.pending || !replaceable {
            return None;
        }
        self.pending = true;
        Some(reason)
    }
    /// Whether this actor asked for the reload that is retiring it.
    pub(crate) fn pending(&self) -> bool {
        self.pending
    }
}
#[cfg(test)]
mod tests {
    use super::*;
    #[test]
    fn a_window_that_may_not_be_replaced_cannot_request_reload_or_arm_later_admission() {
        let mut admission = ReloadAdmission::default();
        assert_eq!(admission.request(false, MainReloadReason::ProcessFailed), None);
        assert!(!admission.pending());
        assert_eq!(
            admission.request(true, MainReloadReason::Navigation),
            Some(MainReloadReason::Navigation)
        );
        assert!(admission.pending());
    }
    #[test]
    fn a_replacement_window_is_replaceable_by_process_failure_before_its_reveal() {
        for (revealed, replacement, reason, expected) in [
            (true, false, MainReloadReason::Navigation, true),
            (true, false, MainReloadReason::ProcessFailed, true),
            (false, true, MainReloadReason::ProcessFailed, true),
            // A first start that loses its browser fails its start; nothing is shown to keep.
            (false, false, MainReloadReason::ProcessFailed, false),
            (false, true, MainReloadReason::Navigation, false),
        ] {
            assert_eq!(replaceable(revealed, replacement, reason), expected);
        }
    }
    #[test]
    fn navigation_and_process_failure_coalesce_for_one_revealed_actor() {
        for first in [MainReloadReason::Navigation, MainReloadReason::ProcessFailed] {
            let mut admission = ReloadAdmission::default();
            assert_eq!(admission.request(true, first), Some(first));
            assert_eq!(admission.request(true, MainReloadReason::Navigation), None);
            assert_eq!(admission.request(true, MainReloadReason::ProcessFailed), None);
        }
    }
}
