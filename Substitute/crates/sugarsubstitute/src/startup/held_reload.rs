// SPDX-License-Identifier: AGPL-3.0-or-later
// Copyright (C) 2026 Artificial Sweetener and contributors
//! Keep the open page while ComfyUI is away. A reload needs ComfyUI to load the page again, so
//! one asked for meanwhile is carried out once ComfyUI is back, and until then the page keeps
//! its work and its offer to restart ComfyUI.
use super::*;
use policy::StartupRoute;
use sugarsubstitute_contracts::startup::MainIdentity;
use sugarsubstitute_desktop::DesktopStartupObservation;

impl<B: StartupBackend> StartupHost<B> {
    /// Keep a reload that has to wait and return every other observation. Until the reload is
    /// carried out nothing learns of it, because its page stays in use.
    pub(super) fn hold_reload(
        &mut self,
        observation: DesktopStartupObservation,
    ) -> Option<DesktopStartupObservation> {
        let DesktopStartupObservation::MainReloadRequested { identity, reason } = observation
        else {
            return Some(observation);
        };
        if !self.child.reload_waits(reason) {
            self.held_reload = None;
            return Some(observation);
        }
        tracing::info!(
            operation = "frontend_reload_held",
            ?identity,
            ?reason,
            "ComfyUI is away; the page stays until it is back"
        );
        self.held_reload = Some((identity, reason));
        None
    }

    /// Carry out the held reload once ComfyUI no longer keeps it waiting.
    pub(super) fn advance_held_reload(&mut self) -> Result<(), Box<dyn Error>> {
        let Some((identity, reason)) =
            self.held_reload.filter(|(_, reason)| !self.child.reload_waits(*reason))
        else {
            return Ok(());
        };
        self.held_reload = None;
        if self.closing || !self.runs(identity) {
            return Ok(());
        }
        tracing::info!(
            operation = "frontend_reload_resumed",
            ?identity,
            ?reason,
            "ComfyUI no longer keeps the held reload waiting"
        );
        self.route(StartupRoute::Native(DesktopStartupObservation::MainReloadRequested {
            identity,
            reason,
        }))
    }

    /// Whether `identity` is the window that runs now.
    fn runs(&self, identity: MainIdentity) -> bool {
        self.startup.as_ref().is_some_and(|startup| {
            startup.session().phase() == sugarsubstitute_application::startup::StartupPhase::Running
                && self.policy.identity(startup.session()) == identity
        })
    }
}

#[cfg(test)]
#[path = "held_reload/tests.rs"]
mod tests;
