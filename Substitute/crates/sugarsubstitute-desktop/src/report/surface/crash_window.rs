// SPDX-License-Identifier: AGPL-3.0-or-later
// Copyright (C) 2026 Artificial Sweetener and contributors
//! Route the native window callbacks through the current crash report session.
use super::*;

impl<C: ReportSessionContent> ReportOwner for CrashReport<C> {
    fn start(&mut self, wake: Arc<dyn CompletionWake>) -> Result<(), Box<dyn Error>> {
        if let Err(cause) = self.session().and_then(|session| session.start(wake)) {
            self.fail(cause, None);
        }
        Ok(())
    }
    fn command(
        &mut self,
        command: ReportCommand,
        report: &mut ReportControl<'_>,
    ) -> Result<(), Box<dyn Error>> {
        let result = match command {
            ReportCommand::Action(ReportAction::Close) => {
                self.dismiss_requested = true;
                self.advance_dismissal()
            }
            ReportCommand::Action(ReportAction::Restart) => {
                self.act(SessionAction::DismissAndRequestRestart)
            }
            ReportCommand::Export { destination, .. } => self.export(&destination),
            ReportCommand::Action(_) => Ok(()),
        };
        match result {
            Ok(()) => self.project(report),
            Err(cause) => self.fail(cause, Some(report)),
        }
        Ok(())
    }
    fn poll(&mut self, report: &mut ReportControl<'_>) -> Result<(), Box<dyn Error>> {
        if let Err(cause) = self.turn(report) {
            self.fail(cause, Some(report));
        }
        Ok(())
    }
    fn copy(&mut self, report: &mut ReportControl<'_>) -> Result<bool, Box<dyn Error>> {
        if let Err(cause) = self.act(SessionAction::CopyText) {
            self.fail(cause, Some(report));
        }
        self.project(report);
        Ok(false)
    }
    fn copied(
        &mut self,
        outcome: Result<(), CopyFailure>,
        report: &mut ReportControl<'_>,
    ) -> Result<(), Box<dyn Error>> {
        let Some((request, binding)) = self.copying.take() else {
            return Ok(());
        };
        let outcome = match outcome {
            Ok(()) => Ok(()),
            Err(CopyFailure::Expired) => {
                self.fail(
                    ReportSurfaceError::rejected("report_copy_original_counter_expired"),
                    Some(report),
                );
                return Ok(());
            }
            Err(CopyFailure::Transfer(_)) => {
                self.retain(ReportSurfaceError::rejected("report_clipboard_transfer"));
                Err(ReportSurfaceFailure::Clipboard)
            }
        };
        self.state.completed_request();
        let finished = ReportSurfaceObservation::CopyFinished { request, binding, outcome };
        if let Err(cause) = self.session().and_then(|session| session.observe(finished)) {
            self.fail(cause, Some(report));
        }
        self.project(report);
        Ok(())
    }
    fn export_requested(
        &mut self,
        include_dump: bool,
        report: &mut ReportControl<'_>,
    ) -> Result<bool, Box<dyn Error>> {
        let content = if include_dump {
            ExportSelection::TextAndNativeDump
        } else {
            ExportSelection::TextOnly
        };
        let admitted = self.request(Intent::Export(content));
        self.exporting = admitted.map(|(request, binding)| (request, binding, content));
        self.project(report);
        Ok(admitted.is_some())
    }
    fn export_abandoned(&mut self, report: &mut ReportControl<'_>) -> Result<(), Box<dyn Error>> {
        if let Some((request, binding, _)) = self.exporting.take() {
            self.state.completed_request();
            if let Err(cause) = self.session().and_then(|session| {
                session.observe(ReportSurfaceObservation::SaveCancelled { request, binding })
            }) {
                self.fail(cause, Some(report));
            }
        }
        self.project(report);
        Ok(())
    }
    fn presented(&mut self, details_revision: u64) -> Result<(), Box<dyn Error>> {
        let observation = if !self.state.is_presented() {
            match self.state.presented() {
                Ok(()) => Some(ReportSurfaceObservation::Presented(self.state.binding())),
                Err(cause) => {
                    self.fail(cause, None);
                    return Ok(());
                }
            }
        } else if let Some((current, revision)) = self.replacing
            && details_revision >= revision
        {
            self.replacing = None;
            self.state.replaced(current, self.view.restart());
            Some(ReportSurfaceObservation::ViewReplaced(current))
        } else {
            None
        };
        if let Some(observation) = observation
            && let Err(cause) = self.session().and_then(|session| session.observe(observation))
        {
            self.fail(cause, None);
        }
        Ok(())
    }
    fn close(&mut self) -> Result<(), Box<dyn Error>> {
        // A report of this run's failure closes on its own only after a native or rendering
        // failure. An earlier run's report is owned by the main window and closes with it when
        // the application closes; it stays pending and is shown at the next start.
        if !self.closing_chosen {
            if self.view.occasion() == ReportOccasion::PreviousRun {
                tracing::info!(
                    operation = "previous_run_report_closed_with_window",
                    "The earlier run's report closed with the application window"
                );
            } else {
                self.fail(ReportSurfaceError::rejected("report_window_closed"), None);
            }
        }
        self.begin_close();
        Ok(())
    }
    fn window_releasable(&mut self) -> Result<bool, Box<dyn Error>> {
        Ok(true)
    }
    fn window_retired(&mut self) -> Result<(), Box<dyn Error>> {
        self.window_retired = true;
        match self.state.native_retired() {
            Ok(()) => {
                let session = self.state.binding().session();
                if let Err(cause) = self.session().and_then(|content| {
                    content.observe(ReportSurfaceObservation::NativeRetired(session))
                }) {
                    self.retain(cause);
                }
            }
            Err(cause) => self.retain(cause),
        }
        Ok(())
    }
    fn settled(&mut self) -> Result<bool, Box<dyn Error>> {
        if !self.window_retired {
            return Ok(false);
        }
        if !self.settled {
            match self.session().and_then(C::poll_shutdown) {
                Ok(settled) => self.settled = settled,
                Err(cause) => self.retain(cause),
            }
        }
        if !self.settled && self.close_deadline.is_some_and(|deadline| (self.now)() >= deadline) {
            return Err(Box::new(ReportSurfaceError::rejected("report_native_shutdown_deadline")));
        }
        Ok(self.settled)
    }
    fn finish(&mut self) -> Result<(), Box<dyn Error>> {
        if self.finished {
            return Ok(());
        }
        self.finished = true;
        let Some(mut content) = self.content.take() else {
            return Ok(());
        };
        if !self.settled {
            self.retain(ReportSurfaceError::rejected("report_native_shutdown_deadline"));
            // Unsettled content keeps its workers, pipes and credit through process exit.
            std::mem::forget(content);
            return Ok(());
        }
        if let Err(cause) = content.finish_shutdown() {
            self.retain(cause);
        }
        Ok(())
    }
}
