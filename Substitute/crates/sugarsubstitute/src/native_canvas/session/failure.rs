// SPDX-License-Identifier: AGPL-3.0-or-later
// Copyright (C) 2026 Artificial Sweetener and contributors
//! Keep why a document or a selection could not be shown, and whose failure it is.
//!
//! A failure belongs to the document it happened to. It leaves the screen with that document,
//! answers the requests that need its picture, and never stops the canvas from serving the rest.
use super::*;

impl Session {
    /// Adopt one original error without destroying the currently displayed image.
    pub(super) fn fail(&mut self, cause: impl Into<Box<dyn Error>>) {
        let cause = cause.into();
        let mut current = Some(cause.as_ref());
        while let Some(error) = current {
            if let Some(memory) = error.downcast_ref::<MemoryClaimError>() {
                tracing::error!(
                    operation = "canvas_viewer_memory",
                    requested_bytes = memory.requested_bytes,
                    available_bytes = memory.available_bytes,
                    "Canvas allocation exceeded its original execution admission"
                );
                break;
            }
            current = error.source();
        }
        tracing::error!(operation="canvas_viewer_work", cause_chain = %crate::diagnostics::CauseChain(cause.as_ref()), "Canvas operation failed");
        if self.failed.is_none() {
            self.failed = Some(cause);
        }
        self.title = self.labels.failed.to_owned();
    }

    /// Record why the selected output cannot be shown: on the document on screen, or beside the
    /// input document shown in its place, which keeps working.
    pub(super) fn fail_selection(&mut self, cause: impl Into<Box<dyn Error>>) {
        #[cfg(feature = "native-composition")]
        if self.input_shown() {
            let cause = cause.into();
            tracing::error!(operation="canvas_output_selection", cause_chain = %crate::diagnostics::CauseChain(cause.as_ref()), "The output behind the input document could not be shown");
            self.inputs.output_failure = Some(cause);
            return;
        }
        self.fail(cause);
    }

    /// Report a retained failure without transferring its original cause or source custody.
    #[cfg(feature = "native-composition")]
    pub(crate) fn source_failed(&self) -> bool {
        self.source_failure().is_some()
    }

    /// Borrow the retained failure, the session's own before a host graphics failure, so a
    /// reply can say what happened.
    #[cfg(feature = "native-composition")]
    pub(crate) fn source_failure(&self) -> Option<&(dyn Error + 'static)> {
        #[cfg(windows)]
        let graphics = self.host_graphics_failure.as_deref();
        #[cfg(not(windows))]
        let graphics = None;
        self.failed.as_deref().or(graphics)
    }

    /// Borrow why the selected output cannot be shown, whichever document is on screen.
    #[cfg(feature = "native-composition")]
    pub(crate) fn selection_failure(&self) -> Option<&(dyn Error + 'static)> {
        self.source_failure().or(self.inputs.output_failure.as_deref())
    }

    /// End a failure the composing owner answered to its page when it happened, so that the
    /// close reports only what closing itself could not finish.
    #[cfg(feature = "native-composition")]
    pub(crate) fn end_answered_failure(&mut self) {
        if !self.closing {
            self.failed = None;
        }
    }
}
