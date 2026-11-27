// SPDX-License-Identifier: AGPL-3.0-or-later
// Copyright (C) 2026 Artificial Sweetener and contributors
//! Route the page's canvas device preference to the canvas and its device state back, through
//! the startup host.
use super::*;

impl<B: StartupBackend> StartupHost<B> {
    /// Consume the canvas device setting's own observations; returns any other unchanged.
    ///
    /// A stated preference reaches the canvas at once: it decides the device of a canvas that
    /// has not started, and starts it.
    pub(super) fn observe_canvas_renderer(
        &mut self,
        observation: DesktopStartupObservation,
    ) -> Result<Option<DesktopStartupObservation>, Box<dyn Error>> {
        match observation {
            DesktopStartupObservation::CanvasRendererMessage(observed) => {
                let (identity, message, lease, claim) = observed.into_parts();
                let stated = self.canvas_renderer.observe(identity, message, lease, claim)?;
                if let Some(canvas) = &mut self.canvas {
                    if let Some(value) = stated {
                        canvas.prefer_renderer(crate::native_canvas::gpu_policy::stated_policy(
                            &value,
                        ))?;
                    }
                    if self.canvas_renderer.watching() {
                        canvas.request_adapters();
                    }
                }
                Ok(None)
            }
            DesktopStartupObservation::MainRetired(identity) => {
                self.canvas_renderer.retire(identity);
                Ok(Some(DesktopStartupObservation::MainRetired(identity)))
            }
            DesktopStartupObservation::MainReloadRequested { identity, reason } => {
                self.canvas_renderer.retire(identity);
                Ok(Some(DesktopStartupObservation::MainReloadRequested { identity, reason }))
            }
            other => Ok(Some(other)),
        }
    }

    /// Queue the canvas's device state for a watching page whenever it has not seen it.
    pub(super) fn present_canvas_renderer(&mut self) {
        if self.closing {
            return;
        }
        // The desktop drops what is sent to a page before its window is revealed, so the state
        // stays owed until then.
        let Some(status) = self
            .canvas
            .as_ref()
            .filter(|canvas| canvas.revealed())
            .map(canvas::EmbeddedCanvas::renderer_status)
        else {
            return;
        };
        if let Err(error) = self.canvas_renderer.present(&status) {
            tracing::warn!(operation = "canvas_renderer_state", %error,
                "The page's canvas device state could not be funded; it keeps the previous state");
        }
    }
}
