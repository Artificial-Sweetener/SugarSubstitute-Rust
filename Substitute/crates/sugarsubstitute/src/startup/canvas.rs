// SPDX-License-Identifier: AGPL-3.0-or-later
// Copyright (C) 2026 Artificial Sweetener and contributors
//! Retain the main window's canvas in the existing application execution lifetime.

use crate::{
    diagnostics::DiagnosticHealth,
    job_sequence::JobSequence,
    native_canvas::{
        config::{Config, InitialSource},
        gpu_policy::EmbeddedGpuPolicy,
        session::{Session, runtime::Runtime},
    },
};
use std::{
    error::Error,
    path::PathBuf,
    sync::Arc,
    time::{Duration, Instant},
};
use sugarsubstitute_contracts::execution::{Clock, Moment, ScopeSpec};
use sugarsubstitute_desktop::canvas::{Input, Lifetime};
use sugarsubstitute_execution::ExecutionClient;
use sugarsubstitute_image_ops::Extent;

#[cfg(feature = "native-composition")]
mod close_save;
#[cfg(feature = "native-composition")]
pub(in crate::startup) mod session_source;
mod start;
#[cfg(feature = "native-composition")]
mod surface;
#[cfg(feature = "native-composition")]
pub(in crate::startup) use surface::OutputReplay;
#[cfg(feature = "native-composition")]
pub(super) use surface::RoutedInput;
#[cfg(test)]
mod tests;

/// The input canvas's session directory inside the installation's `user` folder, which holds
/// user data that every installation change preserves.
#[cfg(feature = "native-composition")]
const INPUT_DOCUMENTS: &str = "input-canvas";

/// Canvas storage the application's execution capacity funds.
#[derive(Clone, Copy)]
pub(super) struct CanvasFunding {
    /// Largest canvas extent, in physical pixels.
    pub(super) maximum_extent: Extent,
    /// Storage for recently shown output documents kept for instant reselection, in bytes.
    pub(super) retained_document_bytes: u64,
}

/// One application-owned, initially empty canvas; the desktop owns its eventual native surface.
pub(super) struct EmbeddedCanvas {
    anchor: PathBuf,
    health: DiagnosticHealth,
    clock: Arc<dyn Clock>,
    jobs: JobSequence,
    scope: ScopeSpec,
    funding: CanvasFunding,
    session: Option<Session>,
    /// When a slow software detail frame publishes its finished rows; see `Config`.
    early_publication: Option<Duration>,
    /// The start the reveal armed, held until the page states its device or first uses the canvas.
    armed: Option<start::Armed>,
    /// The device the page stated before the session existed; none leaves the stored preference.
    #[cfg_attr(
        not(all(
            windows,
            any(feature = "native-composition", feature = "windows-native-host", test)
        )),
        allow(dead_code)
    )]
    stated: Option<EmbeddedGpuPolicy>,
    /// Whether the page asked which adapters exist before there was a session to ask.
    #[cfg_attr(
        not(all(
            windows,
            any(feature = "native-composition", feature = "windows-native-host", test)
        )),
        allow(dead_code)
    )]
    adapters_requested: bool,
    #[cfg(feature = "native-composition")]
    input_directory: Option<PathBuf>,
    #[cfg(feature = "native-composition")]
    input_plan: crate::input_documents::InputRestorePlan,
    /// The memory budget's latest retained-document limit, applied to every session.
    #[cfg(feature = "native-composition")]
    retained_limit: Option<u64>,
    cutoff: Option<Moment>,
    /// Whether the close save began; routed gestures can no longer change saved documents.
    #[cfg(feature = "native-composition")]
    close_saving: bool,
    reported_ready: bool,
    /// The showing display's refresh rate, kept for a session created after it was reported.
    #[cfg(feature = "native-composition")]
    display: Option<Option<f64>>,
    #[cfg(feature = "native-composition")]
    surface: surface::NativeSurface,
}

impl EmbeddedCanvas {
    #[cfg(feature = "native-composition")]
    pub(super) fn set_session_source(&mut self, source: Option<session_source::SessionSource>) {
        self.surface.session_source = source;
    }

    /// Expose only the exact held route's original Select correlation to the root classifier.
    #[cfg(feature = "native-composition")]
    pub(super) fn output_replay(&self) -> Option<OutputReplay> {
        self.surface.output_replay(self.session.as_ref()?)
    }

    /// Resume a held route with the independently current native-original decision.
    #[cfg(feature = "native-composition")]
    pub(super) fn resume_output_replay(
        &mut self,
        replay: OutputReplay,
        source: Option<session_source::SessionSource>,
    ) -> Result<(), Box<dyn Error>> {
        let session = self.session.as_mut().ok_or("Native output route has no session")?;
        self.surface.resume_output_replay(replay, source, session)
    }

    #[cfg(feature = "native-composition")]
    pub(super) fn workspace_inputs(
        &self,
    ) -> Result<Option<crate::input_documents::workspace::WorkspaceInputs>, Box<dyn Error>> {
        self.session
            .as_ref()
            .map_or(Ok(None), |session| session.workspace_inputs().map_err(Into::into))
    }
    #[cfg(feature = "native-composition")]
    pub(super) fn workspace_input_generation(&self) -> Option<u64> {
        self.session.as_ref().and_then(Session::workspace_input_generation)
    }
    #[cfg(feature = "native-composition")]
    pub(super) fn select_input_directory(
        &mut self,
        directory: PathBuf,
        plan: crate::input_documents::InputRestorePlan,
    ) -> Result<crate::input_documents::InputRestorePlan, Box<dyn Error>> {
        if self.session.is_some() {
            if self.input_directory.as_ref() != Some(&directory) {
                return Err("Active native input namespace changed".into());
            }
            return Ok(self.input_plan.clone());
        }
        if !directory.is_absolute() {
            return Err("Workspace input directory is relative".into());
        }
        self.input_directory = Some(directory);
        self.input_plan = plan;
        Ok(self.input_plan.clone())
    }
    #[cfg(feature = "native-composition")]
    pub(super) fn resolve_input_association(
        &mut self,
        plan: crate::input_documents::InputRestorePlan,
    ) -> Result<(), Box<dyn Error>> {
        if !matches!(self.input_plan, crate::input_documents::InputRestorePlan::AwaitingAssociation)
        {
            return Err("Native input association is already resolved".into());
        }
        if let Some(session) = &mut self.session {
            session.resolve_input_association(plan.clone())?;
        }
        self.input_plan = plan;
        Ok(())
    }

    /// Keep configuration inert until the accepted main window is revealed.
    #[cfg(any(feature = "windows-native-host", test))]
    pub(super) fn new(
        anchor: PathBuf,
        health: DiagnosticHealth,
        clock: Arc<dyn Clock>,
        jobs: JobSequence,
        scope: ScopeSpec,
        funding: CanvasFunding,
    ) -> Self {
        #[cfg(all(feature = "native-composition", test))]
        let surface = surface::NativeSurface::fixture(anchor.join("canvas-qualification-output"));
        #[cfg(all(feature = "native-composition", not(test)))]
        let surface = surface::NativeSurface::new();
        // Fixtures publish every frame complete unless a test asks otherwise, so an injected
        // clock never decides what a frame holds.
        #[cfg(test)]
        let early_publication = None;
        #[cfg(not(test))]
        let early_publication = Some(crate::native_canvas::config::EARLY_PUBLICATION);
        Self {
            anchor,
            health,
            clock,
            jobs,
            scope,
            funding,
            session: None,
            early_publication,
            armed: None,
            stated: None,
            adapters_requested: false,
            #[cfg(feature = "native-composition")]
            input_directory: None,
            #[cfg(feature = "native-composition")]
            input_plan: crate::input_documents::InputRestorePlan::Current,
            #[cfg(feature = "native-composition")]
            retained_limit: None,
            cutoff: None,
            #[cfg(feature = "native-composition")]
            close_saving: false,
            reported_ready: false,
            #[cfg(feature = "native-composition")]
            display: None,
            #[cfg(feature = "native-composition")]
            surface,
        }
    }

    /// Update the exact authenticated backend and fence any superseded acquisition.
    #[cfg(feature = "native-composition")]
    pub(super) fn backend(
        &mut self,
        backend: Option<crate::startup::CanvasBackend>,
    ) -> Result<(), Box<dyn Error>> {
        self.surface.backend(backend, self.session.as_mut())?;
        if let Some(session) = &mut self.session {
            self.surface.poll(session)?;
        }
        Ok(())
    }

    /// Check that a frame still belongs to the current authenticated backend grant.
    #[cfg(feature = "native-composition")]
    pub(super) fn matches_backend(&self, backend: crate::startup::CanvasBackend) -> bool {
        self.surface.matches_backend(backend)
    }

    /// Whether the main lifetime's current backend grant, if any, is the one this canvas holds.
    #[cfg(feature = "native-composition")]
    pub(super) fn granted(&self, backend: Option<crate::startup::CanvasBackend>) -> bool {
        backend.is_some_and(|backend| self.matches_backend(backend))
    }

    /// Whether timed canvas work is due within a few display frames, so the event loop needs
    /// a fine system timer period to meet display-rate deadlines.
    pub(super) fn animating(&self) -> bool {
        let soon = Instant::now() + Duration::from_millis(100);
        self.next_deadline().is_some_and(|deadline| deadline <= soon)
    }

    /// Retire a closed native navigation even when it never acquired an attachment.
    #[cfg(feature = "native-composition")]
    pub(super) fn main_retired(
        &mut self,
        identity: sugarsubstitute_contracts::startup::MainIdentity,
    ) -> Result<(), Box<dyn Error>> {
        self.surface.retire_navigation(identity, self.session.as_mut())
    }

    /// Bound retained output documents to the memory budget's native allowance, in bytes.
    #[cfg(feature = "native-composition")]
    pub(super) fn limit_retained(&mut self, bytes: u64) {
        self.retained_limit = Some(bytes);
        if let Some(session) = &mut self.session {
            if self.surface.live_originals.bytes().saturating_add(session.retained_bytes()) > bytes
            {
                self.surface.live_originals = Default::default();
            }
            session.set_retained_limit(bytes.saturating_sub(self.surface.live_originals.bytes()));
        }
    }

    /// Bytes retained output documents hold, as charged to the memory budget.
    #[cfg(feature = "native-composition")]
    pub(super) fn retained_bytes(&self) -> u64 {
        self.session
            .as_ref()
            .map_or(0, Session::retained_bytes)
            .saturating_add(self.surface.live_originals.bytes())
    }

    /// Advance the canvas after the application's single completion drain.
    pub(super) fn poll(&mut self) -> Result<(), Box<dyn Error>> {
        if let Some(session) = &mut self.session {
            session.poll(Duration::ZERO)?;
            #[cfg(feature = "native-composition")]
            self.surface.poll(session)?;
            #[cfg(feature = "native-composition")]
            if let Some(cutoff) = self.cutoff
                && self.surface.preview_custody_settled()
            {
                session.close_until(cutoff)?;
            }
            #[cfg(feature = "native-composition")]
            let restored = session.inputs_restored();
            #[cfg(not(feature = "native-composition"))]
            let restored = true;
            if !self.reported_ready
                && session.initialized()
                && session.renderer_settled()
                && restored
            {
                self.reported_ready = true;
                tracing::info!(
                    operation = "embedded_canvas_ready",
                    gpu = session.gpu_active(),
                    gpu_fallback = session.gpu_fallback().unwrap_or("none"),
                    "Application canvas storage is ready"
                );
            }
        }
        Ok(())
    }

    /// Receive the current panel's bounded native canvas protocol request.
    ///
    /// The surface dispatches each request family to its own entry point; see
    /// NativeSurface::native.
    #[cfg(feature = "native-composition")]
    pub(super) fn native(
        &mut self,
        identity: sugarsubstitute_contracts::startup::MainIdentity,
        request: sugarsubstitute_contracts::canvas_native::CanvasNativeRequest,
        claim: sugarsubstitute_contracts::execution::MemoryClaim,
        storage: sugarsubstitute_desktop::CanvasNativeRequestStorage,
    ) -> Result<(), Box<dyn Error>> {
        self.start_armed()?;
        self.admit_composition_gpu();
        let edit = matches!(
            request,
            sugarsubstitute_contracts::canvas_native::CanvasNativeRequest::Edit(_)
        );
        self.surface.native(identity, request, claim, storage, self.session.as_mut())?;
        // An edit changes the document or tools now; advance so its frame is admitted at once.
        if edit { self.poll() } else { Ok(()) }
    }

    /// Only composition-hosted main lifetimes deliver canvas messages here, so the first one
    /// admits the opted-in GPU; windowed hosting never creates a device for an unused canvas.
    #[cfg(feature = "native-composition")]
    fn admit_composition_gpu(&mut self) {
        #[cfg(windows)]
        if let Some(session) = &mut self.session {
            session.admit_composition_gpu();
        }
    }

    /// Receive the current panel's shared surface operation.
    #[cfg(feature = "native-composition")]
    pub(super) fn surface(
        &mut self,
        identity: sugarsubstitute_contracts::startup::MainIdentity,
        message: sugarsubstitute_contracts::canvas_surface::CanvasSurfaceMessage,
        allocation: Option<sugarsubstitute_desktop::canvas::placement::WebViewAllocation>,
        claim: sugarsubstitute_contracts::execution::MemoryClaim,
    ) -> Result<(), Box<dyn Error>> {
        self.start_armed()?;
        self.admit_composition_gpu();
        match message {
            sugarsubstitute_contracts::canvas_surface::CanvasSurfaceMessage::Cancel {
                request_id,
                ..
            } => self.surface.cancel(identity, request_id, claim, self.session.as_mut()),
            message => match self.session.as_mut() {
                Some(session) => {
                    self.surface.receive(identity, message, allocation, claim, session)?;
                    // Act on the operation now, as routed input does, rather than on the event
                    // loop's next wake: a retained output reselected here presents in this pass.
                    self.poll()
                }
                None => self.surface.refuse(identity, message, claim, None),
            },
        }
    }

    /// Preserve terminal response custody when the current page lacks application authority.
    #[cfg(feature = "native-composition")]
    pub(super) fn refuse_surface(
        &mut self,
        identity: sugarsubstitute_contracts::startup::MainIdentity,
        message: sugarsubstitute_contracts::canvas_surface::CanvasSurfaceMessage,
        claim: sugarsubstitute_contracts::execution::MemoryClaim,
    ) -> Result<(), Box<dyn Error>> {
        self.surface.refuse(identity, message, claim, self.session.as_mut())
    }

    /// Answer a native request the current page has no canvas authority for as unavailable,
    /// naming `reason` in its developer detail.
    #[cfg(feature = "native-composition")]
    pub(super) fn refuse_native(
        &mut self,
        identity: sugarsubstitute_contracts::startup::MainIdentity,
        request: &sugarsubstitute_contracts::canvas_native::CanvasNativeRequest,
        claim: sugarsubstitute_contracts::execution::MemoryClaim,
        reason: super::CanvasRefusal,
    ) -> Result<(), Box<dyn Error>> {
        self.surface.refuse_native(identity, request, claim, reason)
    }

    /// Transfer a correlated native canvas or surface reply with its admitted allocation.
    #[cfg(feature = "native-composition")]
    pub(super) fn take_command(
        &mut self,
    ) -> Option<sugarsubstitute_desktop::DesktopStartupCommand> {
        self.surface.take_command()
    }

    /// Distinguish a pending source from withdrawal of the authorized native surface.
    #[cfg(feature = "native-composition")]
    pub(super) fn presentation(
        &self,
    ) -> sugarsubstitute_desktop::canvas::MainCanvasPresentation<'_> {
        self.session
            .as_ref()
            .map_or(sugarsubstitute_desktop::canvas::MainCanvasPresentation::Hide, |session| {
                self.surface.presentation(session)
            })
    }

    /// Describe where routed native gestures may reach the shown final image.
    #[cfg(feature = "native-composition")]
    pub(super) fn input_region(
        &self,
    ) -> Option<sugarsubstitute_desktop::canvas::MainCanvasInputRegion<'_>> {
        self.surface.input_region(self.session.as_ref()?)
    }

    /// Take the copied original of the latest routed drag-out for the desktop's OS drag.
    #[cfg(feature = "native-composition")]
    pub(super) fn take_drag_out(
        &mut self,
    ) -> Option<sugarsubstitute_desktop::canvas::MainCanvasDragOut> {
        self.surface.take_drag_out(self.session.as_mut()?)
    }

    /// Apply one gesture the desktop routed into the published native input region, then
    /// advance at once so its frame is admitted on this turn rather than after the next wake.
    #[cfg(feature = "native-composition")]
    pub(super) fn input(
        &mut self,
        input: sugarsubstitute_desktop::canvas::MainCanvasInput,
    ) -> Result<surface::RoutedInput, Box<dyn Error>> {
        let routed = match self.session.as_mut() {
            Some(session) if !self.close_saving => self.surface.routed_input(input, session)?,
            _ => return Ok(surface::RoutedInput::Refused),
        };
        if routed == surface::RoutedInput::Applied {
            self.poll()?;
        }
        Ok(routed)
    }

    /// Follow the active display's refresh rate so navigation and presentation pace to it.
    #[cfg(feature = "native-composition")]
    pub(super) fn display(&mut self, hertz: Option<f64>) -> Result<(), Box<dyn Error>> {
        self.display = Some(hertz);
        if let Some(session) = &mut self.session {
            session.input(Input::DisplayRefresh(hertz))?;
            tracing::info!(
                operation = "canvas_display_timing",
                hertz = hertz.unwrap_or(60.0),
                "Embedded canvas display timing updated"
            );
        }
        Ok(())
    }

    /// Accept the exact native frame, resolve the matching shared operation, and admit the
    /// next frame at once: presentation released the display slot this frame held.
    #[cfg(feature = "native-composition")]
    pub(super) fn presented(
        &mut self,
        target: sugarsubstitute_canvas::FrameStamp,
    ) -> Result<(), Box<dyn Error>> {
        let session = self.session.as_mut().ok_or("Application canvas is not started")?;
        self.surface.presented(target, session)?;
        self.poll()
    }

    /// Resolve hidden geometry only after the matching native hide completed in composition.
    #[cfg(feature = "native-composition")]
    pub(super) fn hidden(
        &mut self,
        identity: sugarsubstitute_contracts::startup::MainIdentity,
    ) -> Result<(), Box<dyn Error>> {
        match self.session.as_mut() {
            Some(session) => self.surface.hidden(identity, session),
            None => Ok(()),
        }
    }

    /// Borrow its actual refinement deadline without creating a timer.
    pub(super) fn next_deadline(&self) -> Option<Instant> {
        let native = self.session.as_ref().and_then(Lifetime::next_deadline);
        #[cfg(feature = "native-composition")]
        {
            let preview = self.surface.preview_deadline(self.clock.now());
            let editing = self.surface.editing_deadline(self.clock.now());
            [native, preview, editing].into_iter().flatten().min()
        }
        #[cfg(not(feature = "native-composition"))]
        native
    }

    /// Fence the session under the same original shutdown budget as the application.
    pub(super) fn close_until(&mut self, cutoff: Moment) -> Result<(), Box<dyn Error>> {
        if self.cutoff.is_some_and(|original| original <= cutoff) {
            return Ok(());
        }
        #[cfg(feature = "native-composition")]
        let cutoff = self
            .session
            .as_mut()
            .map_or(cutoff, |session| session.adopt_preview_retirement_cutoff(cutoff));
        self.cutoff = Some(cutoff);
        #[cfg(feature = "native-composition")]
        self.surface.close(self.session.as_mut())?;
        if let Some(session) = &mut self.session {
            #[cfg(feature = "native-composition")]
            if !self.surface.preview_custody_settled() {
                return Ok(());
            }
            close_session(session, cutoff)?;
        }
        Ok(())
    }

    /// A requested cancellation is not settlement; retain all work until it actually stops.
    pub(super) fn settled(&mut self) -> Result<bool, Box<dyn Error>> {
        #[cfg(feature = "native-composition")]
        if let Some(session) = &mut self.session
            && let Some(cutoff) = self.cutoff
        {
            self.surface.poll(session)?;
            if !self.surface.preview_custody_settled() {
                return Ok(false);
            }
            close_session(session, cutoff)?;
        }
        match &mut self.session {
            None => Ok(true),
            Some(_) if self.cutoff.is_none() => Ok(false),
            Some(session) => session.settled(),
        }
    }

    /// Release only the already-settled canvas; the application owns the executor join.
    pub(super) fn finish(&mut self) -> Result<(), Box<dyn Error>> {
        if let Some(session) = &mut self.session {
            session.finish()?;
        }
        self.session = None;
        Ok(())
    }
}

/// Close the session under the application's cutoff. A picture that could not be shown was
/// answered to its page when that happened, so it is no failure of the close.
fn close_session(session: &mut Session, cutoff: Moment) -> Result<(), Box<dyn Error>> {
    #[cfg(feature = "native-composition")]
    session.end_answered_failure();
    session.close_until(cutoff)
}
