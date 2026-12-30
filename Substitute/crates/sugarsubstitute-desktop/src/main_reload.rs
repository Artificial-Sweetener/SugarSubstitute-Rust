// SPDX-License-Identifier: AGPL-3.0-or-later
// Copyright (C) 2026 Artificial Sweetener and contributors
//! Coalesce native replacement intent only after an actual Main reveal.
use crate::MainReloadReason;
/// Whether a window may be replaced for `reason`. A revealed page is replaced when it asks for a
/// reload or loses its browser. A replacement window whose browser died or whose page could not
/// be loaded is replaced too: that page can never be revealed, and ComfyUI is still running.
pub(crate) const fn replaceable(
    revealed: bool,
    replacement: bool,
    reason: MainReloadReason,
) -> bool {
    match reason {
        MainReloadReason::Navigation => revealed,
        MainReloadReason::ProcessFailed => revealed || replacement,
        MainReloadReason::PageFailed => replacement && !revealed,
    }
}
/// One current actor's fixed pending intent; no page or native capability is stored here.
#[derive(Default)]
pub(crate) struct ReloadAdmission {
    pending: Option<MainReloadReason>,
}
impl ReloadAdmission {
    /// MainActor supplies whether its window may be replaced; duplicates have no further effect.
    /// A browser that dies after a reload was asked for is said too: the application may have
    /// kept the page up until ComfyUI is back, and that page is now gone.
    pub(crate) fn request(
        &mut self,
        replaceable: bool,
        reason: MainReloadReason,
    ) -> Option<MainReloadReason> {
        let news = match self.pending {
            None => true,
            Some(pending) => {
                pending == MainReloadReason::Navigation && reason == MainReloadReason::ProcessFailed
            }
        };
        if !news || !replaceable {
            return None;
        }
        self.pending = Some(reason);
        Some(reason)
    }
    /// Whether this actor asked for the reload that is retiring it.
    pub(crate) fn pending(&self) -> bool {
        self.pending.is_some()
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
    fn a_replacement_window_is_replaceable_by_its_own_failure_before_its_reveal() {
        for (revealed, replacement, reason, expected) in [
            (true, false, MainReloadReason::Navigation, true),
            (true, false, MainReloadReason::ProcessFailed, true),
            (false, true, MainReloadReason::ProcessFailed, true),
            // A first start that loses its browser fails its start; nothing is shown to keep.
            (false, false, MainReloadReason::ProcessFailed, false),
            (false, true, MainReloadReason::Navigation, false),
            (false, true, MainReloadReason::PageFailed, true),
            (false, false, MainReloadReason::PageFailed, false),
            // A shown page finished loading; nothing it does later is a failed load.
            (true, false, MainReloadReason::PageFailed, false),
            (true, true, MainReloadReason::PageFailed, false),
        ] {
            assert_eq!(replaceable(revealed, replacement, reason), expected);
        }
    }
    #[test]
    fn navigation_and_process_failure_coalesce_for_one_revealed_actor() {
        let mut admission = ReloadAdmission::default();
        let failed = Some(MainReloadReason::ProcessFailed);
        assert_eq!(admission.request(true, MainReloadReason::ProcessFailed), failed);
        assert_eq!(admission.request(true, MainReloadReason::Navigation), None);
        assert_eq!(admission.request(true, MainReloadReason::ProcessFailed), None);
    }
    /// The page asked for a reload while ComfyUI was away, so it stayed up; then it died.
    #[test]
    fn a_browser_that_dies_while_its_reload_waits_is_still_reported_once() {
        let mut admission = ReloadAdmission::default();
        let (asked, died) = (MainReloadReason::Navigation, MainReloadReason::ProcessFailed);
        assert_eq!(admission.request(true, asked), Some(asked));
        assert_eq!(admission.request(true, asked), None);
        assert_eq!(admission.request(true, died), Some(died));
        assert_eq!(admission.request(true, died), None);
        assert!(admission.pending());
    }
}
