// SPDX-License-Identifier: AGPL-3.0-or-later
// Copyright (C) 2026 Artificial Sweetener and contributors
//! End the application when a failed cleanup has no splash left to show it.
use super::*;

impl<B: StartupBackend> StartupHost<B> {
    /// Follow whether the splash is up from the desktop's own reports of presenting and
    /// retiring it.
    pub(super) fn note_splash(&mut self, observation: &DesktopStartupObservation) {
        match observation {
            DesktopStartupObservation::SplashPresented(_) => self.splash_shown = true,
            DesktopStartupObservation::SplashRetired(_) => self.splash_shown = false,
            _ => {}
        }
    }

    /// A failed cleanup blocks every retry, so closing is all that is left. The splash shows the
    /// failure until the user closes it. With no splash up (a reload retired it together with
    /// the window), nothing could, so the application ends through its failure path instead of
    /// running on with no window.
    /// # Errors
    /// The cleanup failed and no splash is up to show it.
    pub(super) fn end_unshown_cleanup_failure(&self) -> Result<(), Box<dyn Error>> {
        if self.child.cleanup_failed() && !self.splash_shown && !self.closing {
            return Err(std::io::Error::other(
                "Startup attempt cleanup failed with no window left to show it",
            )
            .into());
        }
        Ok(())
    }
}
