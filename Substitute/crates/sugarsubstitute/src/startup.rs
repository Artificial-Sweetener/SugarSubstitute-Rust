// SPDX-License-Identifier: AGPL-3.0-or-later
// Copyright (C) 2026 Artificial Sweetener and contributors
//! Compose actual child startup, application policy and governed splash preparation.
//!
//! This owner stays on the actual native event-loop thread. The child retains real
//! authenticated bootstrap, capture, readiness and profile custody. Matching data,
//! prepared pixels or an execution terminal cannot substitute for those capabilities.

#[cfg(windows)]
#[path = "startup/backend_port.rs"]
mod backend_port;
#[cfg(windows)]
mod canvas;
#[cfg(all(windows, any(feature = "windows-native-host", test)))]
mod canvas_renderer;
#[cfg(all(windows, any(feature = "windows-native-host", test)))]
mod canvas_renderer_host;
#[path = "startup/close_diagnostic.rs"]
mod close_diagnostic;
#[path = "startup/close_save.rs"]
mod close_save;
#[path = "startup/commands.rs"]
mod commands;
#[cfg(all(windows, feature = "native-composition"))]
mod composition;
#[path = "startup/configuration.rs"]
mod configuration;
#[path = "startup/consume_diagnostic.rs"]
mod consume_diagnostic;
#[path = "startup/delivery.rs"]
mod delivery;
#[path = "startup/execution.rs"]
mod execution;
#[path = "startup/held_reload.rs"]
mod held_reload;
#[path = "startup/held_reveal.rs"]
mod held_reveal;
#[cfg(all(windows, any(feature = "windows-native-host", test)))]
#[path = "startup/host_updates.rs"]
mod host_updates;
#[path = "startup/lifetime.rs"]
mod lifetime;
#[cfg(all(windows, any(feature = "windows-native-host", test)))]
pub(crate) mod memory;
#[path = "startup/policy.rs"]
mod policy;
#[cfg(all(windows, any(feature = "windows-native-host", test)))]
pub(crate) mod release_notes_fetch;
#[cfg(all(windows, any(feature = "windows-native-host", test)))]
mod release_notes_host;
#[cfg(all(windows, any(feature = "windows-native-host", test)))]
pub(crate) mod release_notes_page;
#[path = "startup/routing.rs"]
mod routing;
#[path = "startup/scopes.rs"]
mod scopes;
#[cfg(all(windows, any(feature = "windows-native-host", test)))]
mod session_notice_host;
#[cfg(all(windows, any(feature = "windows-native-host", test)))]
mod session_notice_lines;
#[cfg(all(windows, any(feature = "windows-native-host", test)))]
pub(crate) mod session_notice_page;
#[path = "startup/shutdown.rs"]
mod shutdown;
#[path = "startup/unshown_failure.rs"]
mod unshown_failure;
#[cfg(windows)]
#[path = "startup/update_report.rs"]
mod update_report;
#[cfg(all(windows, any(feature = "windows-native-host", test)))]
mod updates_host;
#[cfg(all(windows, any(feature = "windows-native-host", test)))]
pub(crate) mod updates_page;
#[path = "startup/view.rs"]
pub(crate) mod view;
#[path = "startup/window_content.rs"]
mod window_content;
#[path = "startup/workflow_restart.rs"]
mod workflow_restart;

mod appearance;
mod backend;
pub(crate) mod budget_trace;
#[cfg(windows)]
mod native_admission;
mod shutdown_origin;
use crate::{job_sequence::JobSequence, preparation::PreparationDriver};
#[cfg(all(windows, feature = "native-composition"))]
pub use backend::CanvasBackend;
#[cfg(feature = "native-composition")]
pub use backend::CanvasRefusal;
#[cfg(windows)]
pub use backend::WorkspaceContext;
pub use backend::{BackendResult, PreparedStartup, StartupBackend};
#[cfg(all(windows, feature = "native-composition"))]
mod workspace;
use execution::StartupExecution;
#[cfg(all(test, windows, feature = "native-composition", feature = "windows-native-host"))]
pub(crate) use workspace::lifecycle_peer;
mod host_clock;
pub use host_clock::HostClock;
use policy::StartupPolicy;
pub use scopes::StartupScopes;
pub use shutdown_origin::ShutdownInitiation;
use std::{
    error::Error,
    num::NonZeroUsize,
    sync::Arc,
    time::{Duration, Instant},
};
use sugarsubstitute_contracts::{
    appearance::AccentColor,
    execution::{CompletionWake, Scope},
    lifecycle::RunKey,
    presentation::{FrameShape, PreparedFrame},
    startup::LaunchId,
};
use sugarsubstitute_desktop::{
    AccessibleControl, DesktopStartupCommand, DesktopStartupObservation, HitTarget, KeyAction,
    Pointer, PointerAction, StartupPreparationStep, StartupWindowContent, WindowContent,
};
use view::{StartupView, failure_code};

#[cfg(test)]
mod platform_tests;

/// Retain one real native-thread process lifetime until actual native and worker joins.
pub struct StartupHost<B: StartupBackend> {
    #[cfg(windows)]
    canvas: Option<canvas::EmbeddedCanvas>,
    /// The application memory budget, governing once a canvas exists.
    #[cfg(all(windows, any(feature = "windows-native-host", test)))]
    memory: Option<memory::MemoryGovernor>,
    /// The page's canvas device preference and the device state it is owed.
    #[cfg(all(windows, any(feature = "windows-native-host", test)))]
    canvas_renderer: canvas_renderer::RendererPage,
    /// The page's update state and its check and restart answers.
    #[cfg(all(windows, any(feature = "windows-native-host", test)))]
    updates: updates_page::UpdatesPage,
    /// The page's view of the host's release notes, and "What's new" asked for on the caption.
    #[cfg(all(windows, any(feature = "windows-native-host", test)))]
    release_notes: release_notes_page::ReleaseNotesPage,
    /// The fetches that read the release notes, once process composition assigned their scope.
    #[cfg(all(windows, any(feature = "windows-native-host", test)))]
    release_notes_jobs: Option<release_notes_fetch::ReleaseNotesJobs>,
    /// What the host owes the user about the previous close, shown by the page.
    #[cfg(all(windows, any(feature = "windows-native-host", test)))]
    session_notice: session_notice_page::SessionNoticePage,
    /// Which of the host's own lines the page has been told.
    #[cfg(all(windows, any(feature = "windows-native-host", test)))]
    notice_lines: session_notice_lines::LineSources,
    #[cfg(all(windows, feature = "native-composition"))]
    composition: Option<composition::CompositionWork>,
    #[cfg(all(windows, feature = "native-composition"))]
    workspace: Option<workspace::WorkspaceWork>,
    policy: StartupPolicy,
    startup: Option<B::Prepared>,
    child: B,
    execution: StartupExecution,
    clock: Arc<dyn HostClock>,
    jobs: JobSequence,
    scopes: StartupScopes,
    preparation: Option<PreparationDriver>,
    render_scope: Option<Scope>,
    child_scope: Option<Scope>,
    view: Option<StartupView>,
    accent: appearance::SystemAccent,
    visible: bool,
    /// The splash is up, so a failure it shows can wait there for the user to close it.
    splash_shown: bool,
    frame_dirty: bool,
    started: bool,
    prepared: bool,
    closing: bool,
    finished: bool,
    commands: commands::StartupCommands,
    /// The splash retirement or main reveal held while the coordinator restarts into an update
    /// prepared before the window opened, so the user never sees a window that then closes.
    held_reveal: Option<sugarsubstitute_contracts::startup::StartupEffect>,
    /// A reload asked for while ComfyUI is away, with the window it belongs to.
    held_reload: Option<(
        sugarsubstitute_contracts::startup::MainIdentity,
        sugarsubstitute_desktop::MainReloadReason,
    )>,
    next_deadline: Option<Instant>,
    shutdown: shutdown::ShutdownTransaction,
    /// Why the application closes; the first close request decides it.
    close_reason: sugarsubstitute_application::workspace_session::close_save::CloseReason,
    /// A close asked for while SugarCubes files are installed or put back; it begins once that
    /// ended, so the close never cuts it short.
    deferred_close: Option<sugarsubstitute_application::workspace_session::close_save::CloseReason>,
    /// The close save, once the shutdown budget was measured.
    close_save: Option<sugarsubstitute_application::workspace_session::close_save::CloseSave>,
    close_record_submitted: bool,
    /// A restart to apply that waits for the backend's running workflow.
    workflow_restart: workflow_restart::WorkflowRestart,
    /// The resolution of a ComfyUI the application did not start holding the launch port.
    #[cfg(windows)]
    backend_port: Option<backend_port::BackendPortConflict>,
    /// When the current start's port is looked at, and what an early answer leads to.
    #[cfg(windows)]
    backend_port_trigger: backend_port::Trigger,
    /// Wakes the window when the port's resolution has something new.
    #[cfg(windows)]
    backend_port_wake: Option<Arc<dyn CompletionWake>>,
    /// Exports of the update report to files the user selects.
    #[cfg(windows)]
    update_reports: Option<update_report::UpdateReports>,
    /// The answer of the startup error dialog offered for the current failed start.
    #[cfg(windows)]
    startup_error: Option<sugarsubstitute_contracts::startup::StartupErrorAnswer>,
    /// The short graceful cutoff of a critical session end, which waits for nothing.
    critical_until: Option<sugarsubstitute_contracts::execution::Moment>,
    #[cfg(all(test, windows, feature = "native-composition"))]
    input_probe: Option<close_save::InputSaveProbe>,
}

#[cfg(all(test, windows, feature = "windows-native-host"))]
pub(crate) fn constructor_roundtrip<B: StartupBackend>(
    run: RunKey,
    launch: LaunchId,
    child: B,
    jobs: JobSequence,
) -> Result<B, Box<dyn Error>> {
    let content = StartupHost::new(
        run,
        launch,
        child,
        sugarsubstitute_execution::MonotonicClock::new(),
        jobs,
        StartupScopes {
            child: sugarsubstitute_contracts::execution::ScopeSpec {
                id: sugarsubstitute_contracts::execution::ScopeId::new(1)?,
                deadline: None,
            },
            render: sugarsubstitute_contracts::execution::ScopeSpec {
                id: sugarsubstitute_contracts::execution::ScopeId::new(2)?,
                deadline: None,
            },
        },
    )?;
    Ok(content.child)
}
impl<B: StartupBackend> StartupHost<B> {
    /// Retain inert role inputs; the real native wake starts execution exactly once.
    /// Bootstrap authentication and required capture complete only through the child owner.
    /// # Errors
    /// Rejects aliased original child/render scopes before execution or native admission.
    pub fn new(
        run: RunKey,
        launch: LaunchId,
        child: B,
        clock: Arc<dyn HostClock>,
        jobs: JobSequence,
        scopes: StartupScopes,
    ) -> Result<Self, Box<dyn Error>> {
        scopes.validate()?;
        Ok(Self {
            #[cfg(windows)]
            canvas: None,
            #[cfg(all(windows, any(feature = "windows-native-host", test)))]
            memory: None,
            #[cfg(all(windows, any(feature = "windows-native-host", test)))]
            canvas_renderer: canvas_renderer::RendererPage::default(),
            #[cfg(all(windows, any(feature = "windows-native-host", test)))]
            updates: updates_page::UpdatesPage::new()?,
            #[cfg(all(windows, any(feature = "windows-native-host", test)))]
            release_notes: release_notes_page::ReleaseNotesPage::new()?,
            #[cfg(all(windows, any(feature = "windows-native-host", test)))]
            release_notes_jobs: None,
            #[cfg(all(windows, any(feature = "windows-native-host", test)))]
            session_notice: session_notice_page::SessionNoticePage::new(),
            #[cfg(all(windows, any(feature = "windows-native-host", test)))]
            notice_lines: session_notice_lines::LineSources::default(),
            #[cfg(all(windows, feature = "native-composition"))]
            composition: None,
            #[cfg(all(windows, feature = "native-composition"))]
            workspace: None,
            policy: StartupPolicy::new(run, launch),
            startup: None,
            child,
            execution: StartupExecution::new(clock.clone()),
            clock,
            jobs,
            scopes,
            preparation: None,
            render_scope: None,
            child_scope: None,
            view: None,
            accent: appearance::SystemAccent::default(),
            visible: false,
            splash_shown: false,
            frame_dirty: false,
            started: false,
            prepared: false,
            closing: false,
            finished: false,
            commands: commands::StartupCommands::new(),
            held_reveal: None,
            held_reload: None,
            next_deadline: None,
            shutdown: shutdown::ShutdownTransaction::new(),
            close_reason:
                sugarsubstitute_application::workspace_session::close_save::CloseReason::Close,
            deferred_close: None,
            close_save: None,
            close_record_submitted: false,
            workflow_restart: workflow_restart::WorkflowRestart::default(),
            #[cfg(windows)]
            backend_port: None,
            #[cfg(windows)]
            startup_error: None,
            #[cfg(windows)]
            backend_port_trigger: backend_port::Trigger::default(),
            #[cfg(windows)]
            backend_port_wake: None,
            #[cfg(windows)]
            update_reports: None,
            critical_until: None,
            #[cfg(all(test, windows, feature = "native-composition"))]
            input_probe: None,
        })
    }
    fn invalidate(&mut self, changed: bool) -> bool {
        self.frame_dirty |= changed;
        if changed && let Some(render) = &mut self.preparation {
            render.invalidate();
        }
        changed
    }
}
impl<B: StartupBackend> WindowContent for StartupHost<B> {
    fn presentation_visible(&self) -> bool {
        !self.closing
    }
    fn start(&mut self, wake: Arc<dyn CompletionWake>) -> Result<(), Box<dyn Error>> {
        self.start_owned(wake)
    }
    fn request_frame(
        &mut self,
        shape: FrameShape,
        elapsed: Duration,
    ) -> Result<(), Box<dyn Error>> {
        if !self.prepared || self.closing || self.policy.closing() {
            return Err(std::io::Error::other("Startup surface admission closed").into());
        }
        let startup = self
            .startup
            .as_ref()
            .ok_or_else(|| std::io::Error::other("Actual startup policy absent"))?;
        let view =
            self.view.as_mut().ok_or_else(|| std::io::Error::other("Startup view absent"))?;
        view.sample(
            startup.session().phase(),
            failure_code(startup.session()),
            elapsed,
            Instant::now(),
        );
        if self.child.cleanup_failed() {
            view.show_status(sugarsubstitute_splash::StartupStatus::CleanupFailed);
        } else if self.deferred_close.is_some() {
            view.show_status(sugarsubstitute_splash::StartupStatus::FinishingSugarcubes);
        } else if let Some(status) = window_content::restoring(&self.child, view.appearance.status)
            .or_else(|| {
                window_content::updating(&self.child, view.appearance.status, view.retried())
            })
            .or_else(|| {
                window_content::sugarcubes_retry(
                    &self.child,
                    startup.session(),
                    view.appearance.status,
                )
            })
        {
            view.show_status(status);
        }
        view.animation.tick(elapsed);
        let progress = view.progress();
        self.preparation
            .as_mut()
            .ok_or_else(|| std::io::Error::other("Startup renderer absent"))?
            .request(
                shape,
                view.appearance,
                view.animation.frame(elapsed),
                progress,
                self.child.transcript().map(Into::into),
            )?;
        self.frame_dirty = false;
        Ok(())
    }
    fn poll_frame(&mut self, max: NonZeroUsize) -> Result<Option<PreparedFrame>, Box<dyn Error>> {
        let frame = match self.consume(max) {
            Ok(frame) => frame,
            Err(cause) => {
                // Written when it happens: a teardown that never finishes would otherwise take
                // the reason for it along.
                if !self.closing {
                    tracing::error!(
                        operation = "application_frame_failed",
                        cause_chain = %crate::diagnostics::CauseChain(cause.as_ref()),
                        "The running application failed and closes"
                    );
                }
                return Err(cause);
            }
        };
        if frame.is_some()
            && let Some(view) = &mut self.view
        {
            let appearance =
                self.preparation.as_ref().and_then(PreparationDriver::published_appearance);
            let appearance = consume_diagnostic::published_appearance::<B>(appearance)?;
            view.publish_controls(appearance);
        }
        Ok(frame)
    }
    fn set_visible(&mut self, visible: bool) -> Result<(), Box<dyn Error>> {
        self.visible = visible && !self.closing;
        if let Some(render) = &mut self.preparation {
            render.set_visible(self.visible)?;
        }
        Ok(())
    }
    fn failure_close_requested(&mut self) {
        self.child.observe_running_failure();
    }
    fn request_shutdown(&mut self) -> Result<(), Box<dyn Error>> {
        self.close_owned()
    }
    fn poll_shutdown(&mut self) -> Result<bool, Box<dyn Error>> {
        self.poll_owned_shutdown()
    }
    fn finish_shutdown(&mut self) -> Result<(), Box<dyn Error>> {
        self.finish_owned_shutdown()
    }
    fn hit_test(&self, pointer: Pointer) -> HitTarget {
        self.view.as_ref().map_or(HitTarget::Client, |view| view.hit_test(pointer))
    }
    fn pointer(&mut self, action: PointerAction, pointer: Pointer) -> bool {
        let changed = self.view.as_mut().is_some_and(|view| view.pointer(action, pointer));
        self.invalidate(changed)
    }
    fn key(&mut self, action: KeyAction) -> bool {
        let changed = self.view.as_mut().is_some_and(|view| view.key(action));
        self.invalidate(changed)
    }
    fn animating(&self) -> bool {
        self.prepared
            && self.visible
            && !self.closing
            && (self.frame_dirty
                || self
                    .view
                    .as_ref()
                    .is_some_and(|view| view.motion() || view.feedback_due(Instant::now()))
                || !self.preparation.as_ref().is_some_and(PreparationDriver::enriched))
    }
    fn console(&self) -> Option<sugarsubstitute_desktop::ConsoleView<'_>> {
        let view = self.view.as_ref()?;
        Some(view.console(self.child.console_text()))
    }
    fn accessible_controls(&self) -> &[AccessibleControl] {
        self.view.as_ref().map_or(&[], StartupView::controls)
    }
    fn activate(&mut self, id: u16) -> bool {
        let changed = self.view.as_mut().is_some_and(|view| view.activate(id));
        self.invalidate(changed)
    }
}
