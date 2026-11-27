// SPDX-License-Identifier: AGPL-3.0-or-later
// Copyright (C) 2026 Artificial Sweetener and contributors
//! Show one Fluent report through the shared native form window. The report owner decides what
//! each command means; this surface owns layout, details, clipboard and export selection.
use crate::installer::native::CopyFailure;
use std::{error::Error, path::PathBuf, sync::Arc};
use sugarsubstitute_contracts::{
    execution::{CompletionWake, CounterDeadline},
    localization::{Messages, incident::ReportMessages},
    update::{
        attempt::{UpdateReport as UpdateAttempt, sanitize},
        pack_failure::PackUpdateFailure,
    },
};
use sugarsubstitute_ui::report::{
    CommandState, ReportAction, ReportContent, ReportKind, ReportLabels, ReportSeverity,
    ReportState, ReportStatus, SummaryRow,
};

mod conflict;
mod crash;
pub(crate) mod lifetime;
#[cfg(all(test, windows))]
#[allow(unsafe_code)]
pub(crate) mod native_tests;
mod startup;
mod startup_error;
#[cfg(test)]
mod tests;
mod update;

pub use conflict::ConflictReport;
pub use crash::run_report_surface;
#[cfg(target_os = "windows")]
pub(super) use crash::validate_content_capacity;
pub use startup::StartupReport;
pub use startup_error::StartupErrorReport;
pub use update::{UpdateExport, UpdateReport};

/// Everything a report shows, in the user's language.
pub struct ReportPresentation {
    pub(super) content: ReportContent,
    pub(super) details: Option<String>,
    pub(super) labels: ReportLabels,
    pub(super) words: &'static ReportMessages,
    pub(super) locale: &'static str,
    /// The product the report is about and the version of its update when known, which name
    /// its saved file.
    pub(super) subject: String,
}

impl ReportPresentation {
    /// Assemble a report from its content and the localization owner's words.
    pub fn new(content: ReportContent, details: Option<String>, copy: &'static Messages) -> Self {
        let words = copy.report;
        let unresponsive = content.kind == ReportKind::UnresponsiveCopy;
        let labels = ReportLabels {
            close_window: words.close_window,
            show_report: words.show_report,
            hide_report: words.hide_report,
            copy: words.copy,
            export: words.export,
            close: if unresponsive { copy.conflict.close } else { words.close },
            restart: words.restart,
            cancel: copy.conflict.cancel,
            include_dump: words.include_dump,
            dump_warning: words.dump_warning,
        };
        let content = ReportContent { has_details: details.is_some(), ..content };
        let subject = copy.updates.product.to_owned();
        Self { content, details, labels, words, locale: copy.id, subject }
    }

    /// The full report text that Copy copies and Export writes, when the report has one.
    pub fn details(&self) -> Option<&str> {
        self.details.as_deref()
    }

    /// A launch waiting on the previous SugarSubstitute window: a plain heading and the
    /// checking line, with no details. The conflict owner replaces the message as it waits,
    /// and only asks its question once that window has stopped responding.
    pub fn waiting_for_previous_copy(copy: &'static Messages, window_title: &str) -> Self {
        Self::new(
            ReportContent {
                kind: ReportKind::UnresponsiveCopy,
                severity: ReportSeverity::Info,
                window_title: window_title.to_owned(),
                title: copy.conflict.starting.to_owned(),
                message: copy.conflict.checking.to_owned(),
                summary: Vec::new(),
                has_details: false,
            },
            None,
            copy,
        )
    }

    /// A failed start retrying by itself cannot fix: what failed and what to do, with Retry as
    /// the primary action and Close beside it.
    pub fn startup_error(
        copy: &'static Messages,
        window_title: &str,
        question: &sugarsubstitute_contracts::startup::StartupErrorQuestion,
    ) -> Self {
        let mut presentation = Self::new(
            ReportContent {
                kind: ReportKind::UnresponsiveCopy,
                severity: ReportSeverity::Error,
                window_title: window_title.to_owned(),
                title: question.title.to_owned(),
                message: question.message.to_owned(),
                summary: Vec::new(),
                has_details: false,
            },
            None,
            copy,
        );
        presentation.labels.close = question.retry;
        presentation.labels.cancel = question.close;
        presentation
    }

    /// A launch that could not start: heading, explanation and the redacted cause chain.
    /// A failure report written as Markdown explains itself with its plain sentence.
    pub fn startup_failure(
        copy: &'static Messages,
        window_title: &str,
        summary: &str,
        details: String,
    ) -> Self {
        let message = failure_message(&details, copy, copy.report.startup_message);
        Self::new(
            ReportContent {
                kind: ReportKind::StartupFailure,
                severity: ReportSeverity::Error,
                window_title: window_title.to_owned(),
                title: summary.to_owned(),
                message,
                summary: Vec::new(),
                has_details: true,
            },
            Some(details),
            copy,
        )
    }

    /// A run that ended in a failure after its window had opened: the same report, explained
    /// as the application stopping rather than failing to start.
    pub fn running_failure(
        copy: &'static Messages,
        window_title: &str,
        summary: &str,
        details: String,
    ) -> Self {
        let message = failure_message(&details, copy, copy.report.stopped_message);
        let mut report = Self::startup_failure(copy, window_title, summary, details);
        report.content.message = message;
        report
    }

    /// A failed update attempt: version and step as summary facts, then the full report.
    pub fn update_failure(
        copy: &'static Messages,
        window_title: &str,
        version: &str,
        step: &str,
        details: String,
    ) -> Self {
        let words = copy.report;
        let heading = (words.update_title, words.update_message);
        let mut report = Self::failure(copy, window_title, heading, version, step, details);
        report.subject = saved_subject(copy.updates.product, Some(version));
        report
    }

    /// The update report of everything that failed: the application's latest update attempt
    /// and SugarCubes' start-up update, each with its version, step and causes, in that order.
    /// The summary shows the first one's version and step. Every cause is redacted again here,
    /// so a report from any source shows no path, address or credential. `None` when nothing
    /// failed.
    pub fn failed_updates(
        copy: &'static Messages,
        window_title: &str,
        app: Option<&UpdateAttempt>,
        pack: Option<&PackUpdateFailure>,
    ) -> Option<Self> {
        let (heading, version, step, details) = failed_update_sections(copy, app, pack)?;
        let mut report = Self::failure(copy, window_title, heading, &version, &step, details);
        // The saved file names the update the summary shows: the application's when it failed,
        // otherwise SugarCubes'.
        report.subject = match app {
            Some(app) => saved_subject(copy.updates.product, app.version.as_deref()),
            None => {
                saved_subject(copy.pack_updates.product, pack.and_then(PackUpdateFailure::version))
            }
        };
        Some(report)
    }

    /// The window's update report from the host's update status: its latest failed attempt and
    /// the start's SugarCubes update when that couldn't check or install, stopped, or put the
    /// previous version back. `None` when neither has anything to report.
    pub fn updates(
        copy: &'static Messages,
        window_title: &str,
        status: &sugarsubstitute_contracts::update::status::UpdateStatus,
    ) -> Option<Self> {
        let pack = pack_failure(copy, status);
        Self::failed_updates(copy, window_title, status.failure(), pack.as_ref())
    }

    /// An update failure headed by `heading` (title and explanation), with version and step as
    /// summary facts and `details` as the full report.
    fn failure(
        copy: &'static Messages,
        window_title: &str,
        (title, message): (&str, &str),
        version: &str,
        step: &str,
        details: String,
    ) -> Self {
        let summary = vec![
            SummaryRow { label: copy.report.version.to_owned(), value: version.to_owned() },
            SummaryRow { label: copy.report.update_phase.to_owned(), value: step.to_owned() },
        ];
        Self::new(
            ReportContent {
                kind: ReportKind::UpdateFailure,
                severity: ReportSeverity::Warning,
                window_title: window_title.to_owned(),
                title: title.to_owned(),
                message: message.to_owned(),
                summary,
                has_details: true,
            },
            Some(details),
            copy,
        )
    }

    /// The question asked when the previous SugarSubstitute window has stopped responding.
    pub fn unresponsive_copy(copy: &'static Messages, window_title: &str) -> Self {
        Self::conflict(copy, copy.conflict, window_title)
    }

    /// A conflict the user decides, worded by `words`: another copy of the application, or a
    /// backend it did not start.
    pub fn conflict(
        copy: &'static Messages,
        words: &'static sugarsubstitute_contracts::localization::conflict::ConflictMessages,
        window_title: &str,
    ) -> Self {
        let mut presentation = Self::new(
            ReportContent {
                kind: ReportKind::UnresponsiveCopy,
                severity: ReportSeverity::Warning,
                window_title: window_title.to_owned(),
                title: words.title.to_owned(),
                message: words.prompt.to_owned(),
                summary: Vec::new(),
                has_details: false,
            },
            None,
            copy,
        );
        // The buttons name what this conflict closes, not what another kind of conflict does.
        presentation.labels.close = words.close;
        presentation.labels.cancel = words.cancel;
        presentation
    }
}

/// `product` followed by `version` when that version can be part of a file name, for a saved
/// update report's name.
fn saved_subject(product: &str, version: Option<&str>) -> String {
    let nameable = |version: &&str| {
        !version.is_empty()
            && version.chars().all(|c| c.is_ascii_alphanumeric() || matches!(c, '.' | '-' | '+'))
    };
    match version.filter(nameable) {
        Some(version) => format!("{product} {version}"),
        None => product.to_owned(),
    }
}

/// The SugarCubes update `status` reports as a failure, in `copy`'s language.
fn pack_failure(
    copy: &'static Messages,
    status: &sugarsubstitute_contracts::update::status::UpdateStatus,
) -> Option<PackUpdateFailure> {
    status
        .sugarcubes()
        .report()
        .and_then(|report| PackUpdateFailure::from_report(report, copy.pack_updates))
}

/// Whether `status` has an update report to open: its latest attempt failed, or the start's
/// SugarCubes update couldn't check or install, stopped, or put the previous version back.
pub fn has_update_report(status: &sugarsubstitute_contracts::update::status::UpdateStatus) -> bool {
    status.failure().is_some()
        || status
            .sugarcubes()
            .report()
            .is_some_and(sugarsubstitute_contracts::update::pack::PackUpdateReport::needs_attention)
}

/// Whether `status` has an update failure to tell the user about without being asked: an
/// attempt that found a newer version failed, or the start's SugarCubes update failed, stopped
/// or put the previous version back. A check that never reached its repository (offline, a
/// firewall, the host briefly down) offered nothing to the user and is retried on schedule; its
/// report stays openable from Settings and says nothing on its own.
pub fn announces_update_failure(
    status: &sugarsubstitute_contracts::update::status::UpdateStatus,
) -> bool {
    use sugarsubstitute_contracts::update::pack::PackOutcome;
    status.failure().is_some_and(|attempt| attempt.version.is_some())
        || status.sugarcubes().report().is_some_and(|report| {
            report.needs_attention() && report.outcome != PackOutcome::CouldNotCheck
        })
}

/// The heading, version and step the report's summary shows, and the full report text: one
/// section for the application's failed attempt, then one for the SugarCubes update.
fn failed_update_sections(
    copy: &'static Messages,
    app: Option<&UpdateAttempt>,
    pack: Option<&PackUpdateFailure>,
) -> Option<((&'static str, &'static str), String, String, String)> {
    let words = copy.report;
    let mut details = String::new();
    let mut first = None;
    if let Some(app) = app {
        let version = app.version.as_deref().map_or_else(|| words.unavailable.into(), sanitize);
        let step = copy.updates.phase(app.phase);
        let causes = app.causes.iter().map(|cause| sanitize(cause));
        write_section(&mut details, copy, words.update_title, &version, step, causes);
        first = Some(((words.update_title, words.update_message), version, step.to_owned()));
    }
    if let Some(pack) = pack {
        let version = pack.version().unwrap_or(words.unavailable).to_owned();
        let step = pack.step().unwrap_or(words.unavailable);
        let causes = pack.lines().iter().chain(pack.causes()).cloned();
        write_section(&mut details, copy, words.pack_update_title, &version, step, causes);
        let heading = (words.pack_update_title, words.pack_update_message);
        first.get_or_insert((heading, version, step.to_owned()));
    }
    let (heading, version, step) = first?;
    Some((heading, version, step, details))
}

/// Append one failure's section to the full report text: its heading, version and step, then
/// one cause per line. Sections are separated by a blank line.
fn write_section(
    details: &mut String,
    copy: &'static Messages,
    heading: &str,
    version: &str,
    step: &str,
    causes: impl Iterator<Item = String>,
) {
    if !details.is_empty() {
        details.push('\n');
    }
    let words = copy.report;
    for line in [
        heading,
        &format!("{}: {version}", words.version),
        &format!("{}: {step}", words.update_phase),
    ] {
        details.push_str(line);
        details.push('\n');
    }
    let mut causes = causes.peekable();
    if causes.peek().is_some() {
        details.push('\n');
    }
    for cause in causes {
        details.push_str(&cause);
        details.push('\n');
    }
}

/// A command the user chose that the report's owner decides.
#[derive(Clone, Debug, Eq, PartialEq)]
pub enum ReportCommand {
    /// Close, Restart, Force or Cancel.
    Action(ReportAction),
    /// Write the report to the destination the user selected.
    Export {
        /// Selected destination; the export owner validates it.
        destination: PathBuf,
        /// Explicit dump consent at the time of selection.
        include_dump: bool,
    },
}

/// The owner's view of the open report: it may change the message, commands, status and full
/// report text, copy that text, and close the report. Every change repaints.
pub struct ReportControl<'a> {
    pub(super) message: &'a mut String,
    pub(super) state: &'a mut ReportState,
    pub(super) closed: &'a mut bool,
    pub(super) changed: &'a mut bool,
    pub(super) requests: &'a mut ControlRequests,
}

/// Owner requests the report applies after the owner's turn.
#[derive(Default)]
pub(crate) struct ControlRequests {
    /// Replacement for the full report text.
    pub(super) details: Option<String>,
    /// Copy the full report text, optionally only before this counter deadline.
    pub(super) copy: Option<Option<CounterDeadline>>,
}

impl ReportControl<'_> {
    /// Replace the explanation below the heading.
    pub fn set_message(&mut self, message: &str) {
        if self.message != message {
            message.clone_into(self.message);
            *self.changed = true;
        }
    }
    /// Show, hide, enable or disable one command.
    pub fn set_command(&mut self, action: ReportAction, command: CommandState) {
        if self.state.command(action) != command {
            self.state.set(action, command);
            *self.changed = true;
        }
    }
    /// Replace the footer status line.
    pub fn set_status(&mut self, status: Option<ReportStatus>) {
        if self.state.status != status {
            self.state.status = status;
            *self.changed = true;
        }
    }
    /// End the report once the owner has nothing left to do.
    pub fn close(&mut self) {
        *self.closed = true;
    }
    /// Replace the full report text; dump consent resets with it.
    pub fn replace_details(&mut self, details: String) {
        self.requests.details = Some(details);
        *self.changed = true;
    }
    /// Copy the full report text now, or only while `before` has not passed.
    pub fn copy_details(&mut self, before: Option<CounterDeadline>) {
        self.requests.copy = Some(before);
    }
}

/// The application side of one report. Calls arrive on the window's thread between native
/// callbacks and must return promptly; longer work belongs to the owner's own execution.
pub trait ReportOwner {
    /// Begin with a wake that schedules another turn when owner work completes.
    /// # Errors
    /// Preserves the owner's start failure; the report then closes.
    fn start(&mut self, wake: Arc<dyn CompletionWake>) -> Result<(), Box<dyn Error>> {
        let _ = wake;
        Ok(())
    }
    /// Decide a user command. Details and dump consent never reach the owner; Copy and Export
    /// reach it through [`ReportOwner::copy`] and [`ReportOwner::export_requested`].
    /// # Errors
    /// Preserves the owner's failure; the report then closes.
    fn command(
        &mut self,
        command: ReportCommand,
        report: &mut ReportControl<'_>,
    ) -> Result<(), Box<dyn Error>>;
    /// Apply progress since the last turn.
    /// # Errors
    /// Preserves the owner's failure; the report then closes.
    fn poll(&mut self, report: &mut ReportControl<'_>) -> Result<(), Box<dyn Error>> {
        let _ = report;
        Ok(())
    }
    /// The user chose Copy. `Ok(true)` copies the full report at once; an owner that must
    /// authorize the copy first returns `Ok(false)` and later calls
    /// [`ReportControl::copy_details`].
    /// # Errors
    /// Preserves the owner's failure; the report then closes.
    fn copy(&mut self, report: &mut ReportControl<'_>) -> Result<bool, Box<dyn Error>> {
        let _ = report;
        Ok(true)
    }
    /// Observe a finished clipboard transfer; the report already shows its outcome.
    /// # Errors
    /// Preserves the owner's failure; the report then closes.
    fn copied(
        &mut self,
        outcome: Result<(), CopyFailure>,
        report: &mut ReportControl<'_>,
    ) -> Result<(), Box<dyn Error>> {
        let _ = (outcome, report);
        Ok(())
    }
    /// The user chose Export with the current dump consent. `Ok(true)` asks for a destination.
    /// # Errors
    /// Preserves the owner's failure; the report then closes.
    fn export_requested(
        &mut self,
        include_dump: bool,
        report: &mut ReportControl<'_>,
    ) -> Result<bool, Box<dyn Error>> {
        let _ = (include_dump, report);
        Ok(true)
    }
    /// The destination picker was dismissed or failed; no export started.
    /// # Errors
    /// Preserves the owner's failure; the report then closes.
    fn export_abandoned(&mut self, report: &mut ReportControl<'_>) -> Result<(), Box<dyn Error>> {
        let _ = report;
        Ok(())
    }
    /// A frame showing full report text revision `details_revision` was presented natively.
    /// The original text is revision zero; each [`ReportControl::replace_details`] adds one.
    /// # Errors
    /// Preserves the owner's failure; the report then closes.
    fn presented(&mut self, details_revision: u64) -> Result<(), Box<dyn Error>> {
        let _ = details_revision;
        Ok(())
    }
    /// The window is closing (the owner's own close, or a native or rendering failure).
    /// Seal new work.
    /// # Errors
    /// Preserves the failure while settlement continues.
    fn close(&mut self) -> Result<(), Box<dyn Error>> {
        Ok(())
    }
    /// Whether the closing window may retire before [`ReportOwner::settled`].
    /// # Errors
    /// Preserves unresolved cleanup.
    fn window_releasable(&mut self) -> Result<bool, Box<dyn Error>> {
        self.settled()
    }
    /// The window has actually been destroyed; settlement continues without it.
    /// # Errors
    /// Preserves the owner's failure.
    fn window_retired(&mut self) -> Result<(), Box<dyn Error>> {
        Ok(())
    }
    /// Whether the owner's work has actually retired.
    /// # Errors
    /// Preserves unresolved cleanup.
    fn settled(&mut self) -> Result<bool, Box<dyn Error>> {
        Ok(true)
    }
    /// Release final ownership after the window and the event loop have retired.
    /// # Errors
    /// Preserves final cleanup failures.
    fn finish(&mut self) -> Result<(), Box<dyn Error>> {
        Ok(())
    }
}

/// A borrowed owner reports exactly as the owner itself.
impl<T: ReportOwner + ?Sized> ReportOwner for &mut T {
    fn start(&mut self, wake: Arc<dyn CompletionWake>) -> Result<(), Box<dyn Error>> {
        (**self).start(wake)
    }
    fn command(
        &mut self,
        command: ReportCommand,
        report: &mut ReportControl<'_>,
    ) -> Result<(), Box<dyn Error>> {
        (**self).command(command, report)
    }
    fn poll(&mut self, report: &mut ReportControl<'_>) -> Result<(), Box<dyn Error>> {
        (**self).poll(report)
    }
    fn copy(&mut self, report: &mut ReportControl<'_>) -> Result<bool, Box<dyn Error>> {
        (**self).copy(report)
    }
    fn copied(
        &mut self,
        outcome: Result<(), CopyFailure>,
        report: &mut ReportControl<'_>,
    ) -> Result<(), Box<dyn Error>> {
        (**self).copied(outcome, report)
    }
    fn export_requested(
        &mut self,
        include_dump: bool,
        report: &mut ReportControl<'_>,
    ) -> Result<bool, Box<dyn Error>> {
        (**self).export_requested(include_dump, report)
    }
    fn export_abandoned(&mut self, report: &mut ReportControl<'_>) -> Result<(), Box<dyn Error>> {
        (**self).export_abandoned(report)
    }
    fn presented(&mut self, details_revision: u64) -> Result<(), Box<dyn Error>> {
        (**self).presented(details_revision)
    }
    fn close(&mut self) -> Result<(), Box<dyn Error>> {
        (**self).close()
    }
    fn window_releasable(&mut self) -> Result<bool, Box<dyn Error>> {
        (**self).window_releasable()
    }
    fn window_retired(&mut self) -> Result<(), Box<dyn Error>> {
        (**self).window_retired()
    }
    fn settled(&mut self) -> Result<bool, Box<dyn Error>> {
        (**self).settled()
    }
    fn finish(&mut self) -> Result<(), Box<dyn Error>> {
        (**self).finish()
    }
}

/// Show `presentation` until its owner closes it and has settled.
/// Must run on the main thread after any previous native window has retired, never from inside
/// another window's event callback.
/// # Errors
/// Preserves native window, rendering and owner failures.
pub fn show_report(
    presentation: ReportPresentation,
    owner: &mut dyn ReportOwner,
) -> Result<(), Box<dyn Error>> {
    let window = report_window(presentation.content.window_title.clone());
    let mut lifetime = lifetime::ReportLifetime::new(presentation, owner)?;
    crate::installer::native::run(window, &mut lifetime)
}

/// The report's window: fixed width, sized to its content once the first frame is measured.
pub(crate) fn report_window(title: String) -> crate::installer::native::Window {
    crate::installer::native::Window {
        title,
        visible: true,
        close: ReportAction::Dismiss.id(),
        size: [sugarsubstitute_ui::report::WIDTH.into(), 320.0],
        min_size: None,
        resizable: false,
    }
}

/// Command availability shorthand.
pub(super) const fn shown(enabled: bool) -> CommandState {
    CommandState { visible: true, enabled }
}

/// What a failure dialog says beneath its heading: a Markdown report's plain sentence and how to
/// share the report, or the general explanation for a report without one.
fn failure_message(details: &str, copy: &'static Messages, general: &str) -> String {
    match crash::presentation::plain_sentence(details) {
        Some(sentence) => format!("{sentence} {}", copy.report.explanation),
        None => general.to_owned(),
    }
}
