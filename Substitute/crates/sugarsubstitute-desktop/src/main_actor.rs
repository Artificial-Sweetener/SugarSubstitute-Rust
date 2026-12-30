// SPDX-License-Identifier: AGPL-3.0-or-later
// Copyright (C) 2026 Artificial Sweetener and contributors
//! Drive one admitted UI-affine browser lifetime through explicit native stages.

mod admission;
mod browser_memory;
mod caption;
mod close_request;
#[cfg(feature = "native-composition")]
mod composition;
mod construction;
mod evidence;
mod file_choice;
mod focus;
mod frame;
#[cfg(feature = "native-composition")]
mod hosting;
mod kept_frame;
mod panel;
mod placement;
mod probe_diagnostics;
mod recovery;
#[cfg(any(feature = "k1-native-qualification", test))]
mod render_preview;
mod retirement;
mod session;
mod timeout;
mod update_report;
mod window_lifecycle;
use crate::{
    DesktopError, DesktopStartupObservation, MainWindowRequest, NativeMaterial,
    main_events::{Command, Events},
    main_readiness::MainReadiness,
    native_action::NativeAction,
    windows::Presenter,
    windows_controls::Controls,
};
use admission::Admission;
use std::rc::Rc;
use tao::{
    event_loop::{EventLoopProxy, EventLoopWindowTarget},
    window::Window,
};
use wry::{WebView, WebViewConstruction, WebViewRetirement};

#[derive(Clone, Copy, Eq, PartialEq)]
enum ConstructionStage {
    Window,
    Presenter,
    Controls,
    /// Fix composition or windowed hosting before the browser exists.
    #[cfg(feature = "native-composition")]
    Hosting,
    Begin,
    Native,
    /// Bind the composition-hosted browser before its controller is observed.
    #[cfg(feature = "native-composition")]
    Bind,
    /// Retire an unbound composition browser before rebuilding it windowed.
    #[cfg(feature = "native-composition")]
    Rebuild,
    PausedEnvironment,
    Browser,
    Live,
}

/// Every partial native output remains with this owner across errors and cancellation.
/// The outer apartment and event loop outlive actual retirement of this complete actor.
pub(crate) struct MainActor {
    request: Option<MainWindowRequest>,
    admission: Admission,
    recovery: crate::main_backend::Recovery,
    /// What the page is told of the application's update report, and its request to see it.
    update_report: crate::main_update_report::ReportOffer,
    /// The page's request for a file dialog, held until the application shows it.
    file_choice: crate::main_file_choice::ChoiceDesk,
    stage: ConstructionStage,
    window: Option<Rc<Window>>,
    presenter: Option<Presenter>,
    controls: Option<Controls>,
    constructor: Option<WebViewConstruction>,
    partial: Option<WebViewRetirement>,
    view: Option<WebView>,
    /// Focus reporting and Tab wrapping registered on a windowed browser's controller.
    windowed_focus: Option<focus::Focus>,
    #[cfg(feature = "native-composition")]
    composition: Option<composition::Composition>,
    #[cfg(feature = "native-composition")]
    composition_registered: bool,
    #[cfg(feature = "native-composition")]
    hosting: hosting::HostingSelection,
    #[cfg(feature = "native-composition")]
    composition_source: composition::CompositionSource,
    /// The authorized environment retained across a windowed rebuild.
    #[cfg(feature = "native-composition")]
    reused_environment:
        Option<webview2_com::Microsoft::Web::WebView2::Win32::ICoreWebView2Environment>,
    panel_bridge: Option<panel::bridge::Bridge>,
    session: Option<session::Channel>,
    canvas_replies: panel::Replies,
    panel_messages: panel::HostMessages,
    panel_transport: panel::admission::Admission,
    /// Oversized panel messages and their single-use tokens, shared with the bulk channel.
    bulk: Rc<crate::main_bulk::Transfers>,
    panel_navigation_started: bool,
    receivers: Option<crate::windows_main_receivers::Receivers>,
    events: Option<Rc<Events>>,
    readiness: Option<MainReadiness>,
    revealed: bool,
    /// This window takes the place of one the user was looking at, so its frame is shown while
    /// its page loads instead of leaving the screen without a window.
    replacement: bool,
    /// This lifetime's own frame, kept on screen after its reload retired everything else,
    /// for the lifetime that replaces it.
    kept_frame: Option<kept_frame::KeptFrame>,
    /// The frame of the lifetime this one replaces, retired once this one's frame is shown.
    inherited_frame: Option<kept_frame::KeptFrame>,
    /// A window owned by this one is open; Windows would destroy it with this window.
    owned_window_open: bool,
    reload: crate::main_reload::ReloadAdmission,
    retired: bool,
    /// Whether the last live step did work, so the native loop takes the next one at once.
    advanced: bool,
    navigations: u64,
    material: Option<NativeMaterial>,
    native_storage: Option<sugarsubstitute_contracts::execution::MemoryClaim>,
    placement: crate::main_placement::Observations,
    failure_observation: &'static str,
    probe_diagnostics: probe_diagnostics::ProbeDiagnostics,
    #[cfg(feature = "k1-native-qualification")]
    preview: Option<render_preview::Capture>,
    #[cfg(feature = "k1-native-qualification")]
    preview_requested: bool,
}

impl MainActor {
    /// Allocate only bounded authored state, before any window or COM effect.
    ///
    /// `replacement` says this window takes the place of a retired one in the same run, as
    /// after a frontend reload.
    pub(crate) fn new(
        request: MainWindowRequest,
        proxy: EventLoopProxy<NativeAction>,
        replacement: bool,
    ) -> Result<Self, DesktopError> {
        let admission = Admission::new(request.identity());
        let recovery = crate::main_backend::Recovery::new(request.identity());
        recovery::check_storage()?;
        let native_storage = request
            .storage_lease()
            .claim(recovery::NATIVE_BYTES)
            .map_err(|cause| DesktopError::new("claim_main_native_metadata", cause))?;
        let events = Events::new(request.storage_lease(), move || {
            if let Err(cause) = proxy.send_event(NativeAction::Main) {
                tracing::error!(operation="wake_main_actor", cause=%cause,
                    "Native main actor wake failed");
            }
        })?;
        let readiness = MainReadiness::new(
            request.identity(),
            request.origin(),
            request.versions(),
            request.storage_lease(),
        )?;
        let panel_transport = panel::admission::Admission::new(request.storage_lease())?;
        let bulk_partition = request
            .storage_lease()
            .claim(crate::main_bulk::SESSION_BYTES)
            .map_err(|cause| DesktopError::new("claim_bulk_transfers", cause))?
            .into_lease();
        // The channel lives on the exact frontend root this lifetime navigates to.
        let endpoint = crate::main_bulk::Endpoint::for_root(&crate::main_navigation::root_url(
            request.origin(),
        ))?;
        let bulk = Rc::new(crate::main_bulk::Transfers::new(
            endpoint,
            bulk_partition,
            crate::windows_main_receivers::random_token,
        )?);
        Ok(Self {
            request: Some(request),
            admission,
            recovery,
            update_report: crate::main_update_report::ReportOffer::default(),
            file_choice: crate::main_file_choice::ChoiceDesk::default(),
            stage: ConstructionStage::Window,
            window: None,
            presenter: None,
            controls: None,
            constructor: None,
            partial: None,
            view: None,
            windowed_focus: None,
            #[cfg(feature = "native-composition")]
            composition: None,
            #[cfg(feature = "native-composition")]
            composition_registered: false,
            #[cfg(feature = "native-composition")]
            hosting: hosting::HostingSelection::new(),
            #[cfg(feature = "native-composition")]
            composition_source: composition::CompositionSource::System,
            #[cfg(feature = "native-composition")]
            reused_environment: None,
            panel_bridge: None,
            session: None,
            canvas_replies: panel::Replies::new(),
            panel_messages: panel::HostMessages::new(),
            panel_transport,
            bulk,
            panel_navigation_started: false,
            advanced: false,
            receivers: None,
            events: Some(events),
            readiness: Some(readiness),
            revealed: false,
            replacement,
            kept_frame: None,
            inherited_frame: None,
            owned_window_open: false,
            reload: crate::main_reload::ReloadAdmission::default(),
            retired: false,
            navigations: 0,
            material: None,
            native_storage: Some(native_storage),
            placement: crate::main_placement::Observations::default(),
            failure_observation: "None",
            probe_diagnostics: probe_diagnostics::ProbeDiagnostics::default(),
            #[cfg(feature = "k1-native-qualification")]
            preview: None,
            #[cfg(feature = "k1-native-qualification")]
            preview_requested: false,
        })
    }

    pub(crate) fn identity(&self) -> crate::MainIdentity {
        self.admission.identity()
    }
    pub(crate) fn retired(&self) -> bool {
        self.retired
    }
    /// Whether nothing can reach this window's page anymore: the window closes, or its browser
    /// died and the window stays only until the application replaces it.
    pub(crate) fn page_gone(&self) -> bool {
        self.closing() || self.events().is_ok_and(|events| events.process_failed().is_some())
    }
    /// Whether nothing native is left: retired, with no frame kept for a successor.
    pub(crate) fn settled(&self) -> bool {
        self.retired && self.kept_frame.is_none()
    }
    /// Hand this retired lifetime's kept frame to the lifetime replacing it.
    pub(crate) fn take_kept_frame(&mut self) -> Option<kept_frame::KeptFrame> {
        self.kept_frame.take()
    }
    /// Keep the replaced lifetime's frame on screen until this one's frame is shown.
    pub(crate) fn inherit_frame(&mut self, frame: Option<kept_frame::KeptFrame>) {
        self.inherited_frame = frame;
    }
    /// Retire a kept frame no successor will take, one native owner per call, as when the
    /// application closes during a reload. True once none is left.
    ///
    /// # Errors
    /// Returns the native failure; custody stays here for another attempt.
    pub(crate) fn abandon_kept_frame(&mut self) -> Result<bool, DesktopError> {
        if let Some(frame) = &mut self.kept_frame
            && frame.retire_step()?
        {
            self.kept_frame = None;
        }
        Ok(self.kept_frame.is_none())
    }
    /// Whether the replaced lifetime's frame can go: this one's window is on screen.
    fn inherited_frame_due(&self) -> bool {
        self.inherited_frame.is_some()
            && self.window.as_ref().is_some_and(|window| window.is_visible())
    }
    /// Return only the closed kind of the actual failed native observation.
    pub(crate) fn failure_observation(&self) -> &'static str {
        self.failure_observation
    }
    /// Borrow this exact owned native surface only while its admission remains live.
    /// The activity adapter retains its own callback/window custody before observing HWND facts.
    pub(crate) fn activity_window(&self) -> Option<&Rc<Window>> {
        if self.admission.closing() || self.retired { None } else { self.window.as_ref() }
    }
    pub(crate) fn material(&self) -> Option<NativeMaterial> {
        self.material
    }
    pub(crate) fn navigations(&self) -> u64 {
        self.navigations
    }
    /// Return the selected browser hosting; an undecided lifetime is never composition-hosted.
    pub(crate) fn hosting(&self) -> crate::MainHosting {
        #[cfg(feature = "native-composition")]
        {
            self.hosting.selected().unwrap_or(crate::MainHosting::Windowed)
        }
        #[cfg(not(feature = "native-composition"))]
        {
            crate::MainHosting::Windowed
        }
    }
    /// Whether the last live step did work, cleared as it is read.
    pub(crate) fn take_advanced(&mut self) -> bool {
        std::mem::take(&mut self.advanced)
    }

    /// Native cadence advances finite construction/retirement without a separate scheduler.
    pub(crate) fn needs_progress(&self) -> bool {
        !self.retired
            && (self.admission.closing()
                || self.inherited_frame_due()
                || (self.stage != ConstructionStage::Live
                    && self.stage != ConstructionStage::PausedEnvironment)
                || self.events.as_ref().is_some_and(|events| events.remaining() != 0)
                || self.panel_bridge_needs_progress()
                || self.session.as_ref().is_some_and(session::Channel::needs_progress)
                || self.canvas_reply_needs_progress()
                || self.panel_message_needs_progress()
                || self.panel_transport_needs_progress()
                || self.preview_needs_progress()
                || self.placement.pending(self.revealed))
    }
    fn request(&self) -> Result<&MainWindowRequest, DesktopError> {
        self.request
            .as_ref()
            .ok_or_else(|| DesktopError::message("main_request", "request retired"))
    }
    /// Preserve a genuine completed preview wake without polling its pending native callback.
    fn preview_needs_progress(&self) -> bool {
        #[cfg(feature = "k1-native-qualification")]
        {
            self.preview.as_ref().is_some_and(render_preview::Capture::publication_pending)
        }
        #[cfg(not(feature = "k1-native-qualification"))]
        {
            false
        }
    }
    /// Preserve a real bridge callback wake without polling a pending native registration.
    fn panel_bridge_needs_progress(&self) -> bool {
        !self.panel_navigation_started
            && self.panel_bridge.as_ref().is_some_and(panel::bridge::Bridge::needs_progress)
    }
    fn window(&self) -> Result<&Rc<Window>, DesktopError> {
        self.window
            .as_ref()
            .ok_or_else(|| DesktopError::message("main_window", "window not created"))
    }
    fn events(&self) -> Result<&Rc<Events>, DesktopError> {
        self.events.as_ref().ok_or_else(|| DesktopError::message("main_events", "events retired"))
    }
    fn view(&self) -> Result<&WebView, DesktopError> {
        self.view
            .as_ref()
            .ok_or_else(|| DesktopError::message("main_view", "controller not created"))
    }
    fn readiness(&mut self) -> Result<&mut MainReadiness, DesktopError> {
        self.readiness
            .as_mut()
            .ok_or_else(|| DesktopError::message("main_readiness", "readiness retired"))
    }
    fn receivers(&self) -> Result<&crate::windows_main_receivers::Receivers, DesktopError> {
        self.receivers
            .as_ref()
            .ok_or_else(|| DesktopError::message("main_receivers", "receivers not created"))
    }

    /// Advance one native stage or one immutable observation; never pump or wait.
    pub(crate) fn progress(
        &mut self,
        target: &EventLoopWindowTarget<NativeAction>,
        proxy: EventLoopProxy<NativeAction>,
        title: &str,
    ) -> Result<Option<DesktopStartupObservation>, DesktopError> {
        if self.retired {
            return Ok(None);
        }
        if self.admission.closing() {
            return self.retire_step();
        }
        if self.inherited_frame_due() {
            if let Some(frame) = &mut self.inherited_frame
                && frame.retire_step()?
            {
                self.inherited_frame = None;
            }
            return Ok(None);
        }
        if let Some(cause) = self.events()?.take_failure() {
            return Err(cause);
        }
        if self.constructor.as_ref().is_some_and(WebViewConstruction::take_close_requested)
            || self.view.as_ref().is_some_and(WebView::take_close_requested)
        {
            return close_request::observe(self.revealed);
        }
        if let Some(kind) = self.events()?.process_failed()
            && let Some(reason) = self.reload.request(
                crate::main_reload::replaceable(
                    self.revealed,
                    self.replacement,
                    crate::MainReloadReason::ProcessFailed,
                ),
                crate::MainReloadReason::ProcessFailed,
            )
        {
            tracing::warn!(operation="main_process_failed", identity=?self.identity(), kind,
                "Actual WebView process failure requested checked frontend replacement");
            return Ok(Some(DesktopStartupObservation::MainReloadRequested {
                identity: self.identity(),
                reason,
            }));
        }
        if self.reload.pending() && self.page_gone() {
            // The application replaces this window once ComfyUI is back. Until then it can be
            // closed, and nothing else of it is left to serve.
            return Ok(None);
        }
        if self.revealed
            && self.receivers()?.take_reload_after_reveal()
            && let Some(reason) =
                self.reload.request(self.revealed, crate::MainReloadReason::Navigation)
        {
            tracing::info!(operation="main_reload_after_reveal", identity=?self.identity(),
                "A reload the page asked for while it loaded follows its reveal");
            return Ok(Some(DesktopStartupObservation::MainReloadRequested {
                identity: self.identity(),
                reason,
            }));
        }
        if let Some(cause) = self.view.as_ref().and_then(WebView::take_owned_error) {
            return Err(DesktopError::new("main_owned_callback", cause));
        }
        if self.stage != ConstructionStage::Live {
            return self.construct_step(target, proxy, title);
        }
        if let Some(observation) = self.placement_step()? {
            return Ok(Some(observation));
        }
        if let Some(session) = &mut self.session {
            if !session.installed() && !session.install_step()? {
                return Ok(None);
            }
            if let Some(observation) = session.step()? {
                return Ok(Some(observation));
            }
        }
        if self.progress_panel_transport()? || self.progress_panel_messages()? {
            self.advanced = true;
            return Ok(None);
        }
        #[cfg(feature = "native-composition")]
        self.forward_file_drag()?;
        let reply_was_due = self.canvas_replies.reply_due();
        if reply_was_due && self.progress_canvas_reply()? {
            self.advanced = true;
            return Ok(None);
        }
        let evidence = self.evidence_step()?;
        if evidence.consumed {
            self.advanced = true;
            self.canvas_replies.evidence_serviced();
        }
        let observed = evidence.observation;
        if observed.is_some() || self.events()?.remaining() != 0 {
            return Ok(observed);
        }
        if !reply_was_due && !self.canvas_replies.is_empty() && self.progress_canvas_reply()? {
            self.advanced = true;
            return Ok(None);
        }
        if !self.panel_navigation_started
            && let Some(bridge) = &mut self.panel_bridge
            && bridge.install_step()?
        {
            self.panel_navigation_started = true;
            return self.navigate_frontend();
        }
        #[cfg(feature = "k1-native-qualification")]
        {
            Ok(self.preview_progress())
        }
        #[cfg(not(feature = "k1-native-qualification"))]
        {
            Ok(observed)
        }
    }

    /// Reject stale authorizations before invoking either native stage.
    pub(crate) fn authorize_environment(
        &mut self,
        identity: crate::MainIdentity,
    ) -> Result<(), DesktopError> {
        self.admission.authorize_environment(identity)?;
        self.constructor
            .as_mut()
            .ok_or_else(|| DesktopError::message("authorize_environment", "constructor missing"))?
            .authorize_environment()
            .map_err(|cause| DesktopError::new("authorize_environment", cause))?;
        self.stage = ConstructionStage::Native;
        Ok(())
    }
    pub(crate) fn authorize_browser(
        &mut self,
        identity: crate::MainIdentity,
    ) -> Result<(), DesktopError> {
        self.admission.authorize_browser(identity)?;
        self.stage = ConstructionStage::Browser;
        #[cfg(feature = "k1-native-qualification")]
        tracing::info!(operation="main_browser_authorized", identity=?identity,
            "Actual Main browser stage authorized");
        #[cfg(feature = "k1-native-qualification")]
        crate::qualification_trace::progress(
            crate::qualification_trace::Progress::BrowserAuthorized,
            identity,
        );
        Ok(())
    }

    /// Request one actual current document sample, preserving any pending sample's identity.
    pub(crate) fn probe(&mut self, identity: crate::MainIdentity) -> Result<(), DesktopError> {
        // A page that is being replaced has nothing left to report.
        if self.reload.pending() || !self.admission.probe_admitted(identity)? {
            return Ok(());
        }
        if let Some(target) =
            self.readiness()?.poll_probe(std::time::Instant::now()).map_err(readiness_error)?
        {
            let parameters = evidence::probe_parameters(target, self.request()?)?;
            self.receivers()?.call(Command::Probe(target), "Runtime.evaluate", &parameters)?;
            self.probe_diagnostics.submitted(target);
        }
        Ok(())
    }

    /// Return the current incomplete sample wake for the outer native event loop.
    pub(crate) fn next_probe_deadline(&self) -> Option<std::time::Instant> {
        self.readiness
            .as_ref()
            .and_then(MainReadiness::next_probe_deadline)
            .into_iter()
            .chain(self.session.as_ref().and_then(session::Channel::deadline))
            .min()
    }
}

fn readiness_error(cause: crate::main_readiness_types::ReadinessFault) -> DesktopError {
    DesktopError::new("main_frontend_evidence", cause)
}
