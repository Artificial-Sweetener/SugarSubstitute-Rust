// SPDX-License-Identifier: AGPL-3.0-or-later
// Copyright (C) 2026 Artificial Sweetener and contributors
//! Move a parked document onto the display only after its camera and timing are admissible.
use super::*;
use sugarsubstitute_canvas::NavigationCommand;

pub(in crate::native_canvas::session) enum Activation {
    Route,
    Selection(Option<NavigationCommand>),
}

impl Session {
    /// Route changes retain the document camera. Explicit selection restores the offered camera.
    pub(in crate::native_canvas::session) fn activate_parked(
        &mut self,
        mut incoming: Option<Box<document::DocumentState>>,
        intent: u64,
        activation: Activation,
    ) -> Result<(), Box<dyn Error>> {
        let now = self.navigation_time();
        let extent = self.document.tools.navigation().viewport().surface();
        let document = incoming.as_deref_mut().unwrap_or(&mut self.document);
        let result = (|| -> Result<(), Box<dyn Error>> {
            document.tools.set_refresh_rate(self.display_refresh)?;
            let scene = document.scene.as_ref().map(|scene| &scene.document);
            document.tools.resize(extent, scene, now)?;
            document.tools.advance(now)?;
            if let Activation::Selection(frame) = activation {
                selection_camera::return_to_selection_camera(
                    &mut document.tools,
                    scene,
                    frame,
                    now,
                )?;
            }
            let period = document.tools.navigation().frame_period();
            if self.pacing.period() != period {
                self.pacing.set_frame_period(period, now)?;
            }
            Ok(())
        })();
        if let Err(cause) = result {
            if let Some(incoming) = incoming {
                match activation {
                    Activation::Route => self.stow_document(incoming),
                    Activation::Selection(_) => self.park(incoming),
                }
            }
            return Err(cause);
        }
        if let Some(incoming) = incoming {
            let mut outgoing = std::mem::replace(&mut self.document, incoming);
            self.document.adopt_display(&mut outgoing);
            match activation {
                Activation::Route => self.stow_document(outgoing),
                Activation::Selection(_) => self.park(outgoing),
            }
        }
        self.document.rebind(intent);
        self.expose_pending = true;
        self.title = self.labels.viewing(self.document.tools.navigation().viewport().zoom());
        Ok(())
    }
}
