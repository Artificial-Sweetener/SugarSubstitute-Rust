// SPDX-License-Identifier: AGPL-3.0-or-later
// Copyright (C) 2026 Artificial Sweetener and contributors
//! What the host tells the user about the SugarCubes update during start-up: the splash line
//! while it runs, the one plain line after it, and its update report.
//!
//! [`PackUpdateReport`] is the update report the coordinator keeps as
//! `state/pack-updates/SugarCubes/report.json`; this module owns its bytes, so the writer and
//! every reader (the window's update report) agree. [`PackUpdateStatus`] is the live state a
//! coordinator publishes to its window while the update runs, carried inside the host's update
//! status; it holds the same report the coordinator recorded.
mod vocabulary;
use crate::localization::{pack_updates::PackUpdateMessages, updates::UpdateMessages};
use serde::{Deserialize, Serialize};
pub use vocabulary::{ErrorCode, NotOwnedReason, PackCode, PackReason, RestoreReason, StartupStep};

/// The only supported report schema.
pub const PACK_REPORT_SCHEMA: u32 = 1;
/// The largest report read.
pub const MAX_PACK_REPORT_BYTES: usize = 16 * 1024;
/// The longest version, source, reason, step or code a report carries.
pub const MAX_PACK_REPORT_FIELD_BYTES: usize = 64;
/// The most release sources a report lists as unchecked: the registry and GitHub.
pub const MAX_PACK_REPORT_UNCHECKED: usize = 2;

/// What one SugarCubes startup update ended with; spelled as in the report.
#[derive(Clone, Copy, Debug, Deserialize, Eq, PartialEq, Serialize)]
#[serde(rename_all = "kebab-case")]
pub enum PackOutcome {
    /// A newer version was installed.
    Updated,
    /// Nothing newer is published.
    UpToDate,
    /// The previous version was installed again after the new one failed.
    Restored,
    /// An earlier update is still being judged.
    Judging,
    /// The folder is left alone.
    NotManaged,
    /// No release source answered usefully.
    CouldNotCheck,
    /// SugarCubes' own updater was changing the folder.
    Busy,
    /// A step failed; the installed version runs.
    Failed,
    /// The update was cancelled or ran out of time before changing anything.
    Stopped,
    /// A newer version exists for a ComfyUI the host does not start.
    Available,
}

/// The update report of one SugarCubes startup update.
#[derive(Clone, Debug, Deserialize, Eq, PartialEq, Serialize)]
#[serde(rename_all = "camelCase", deny_unknown_fields)]
pub struct PackUpdateReport {
    /// Always [`PACK_REPORT_SCHEMA`].
    pub schema: u32,
    /// What happened.
    pub outcome: PackOutcome,
    /// The version replaced, or the one that failed and was removed.
    #[serde(default, skip_serializing_if = "Option::is_none")]
    pub from: Option<String>,
    /// The version now installed, available or being judged.
    #[serde(default, skip_serializing_if = "Option::is_none")]
    pub to: Option<String>,
    /// `registry` or `github-release` for an installed version.
    #[serde(default, skip_serializing_if = "Option::is_none")]
    pub source: Option<String>,
    /// Release sources that did not answer.
    #[serde(default, skip_serializing_if = "Vec::is_empty")]
    pub unchecked: Vec<String>,
    /// Why the folder is left alone, or why a version was restored; shared spellings.
    #[serde(default, skip_serializing_if = "Option::is_none")]
    pub reason: Option<PackReason>,
    /// The step that failed: `checking`, `downloading` or `installing`.
    #[serde(default, skip_serializing_if = "Option::is_none")]
    pub step: Option<StartupStep>,
    /// The failure's shared refusal code.
    #[serde(default, skip_serializing_if = "Option::is_none")]
    pub code: Option<PackCode>,
}

/// A report that cannot be read; a reader treats it as no report.
#[derive(Clone, Copy, Debug, Eq, PartialEq)]
pub struct PackReportError;

impl std::fmt::Display for PackReportError {
    fn fmt(&self, formatter: &mut std::fmt::Formatter<'_>) -> std::fmt::Result {
        formatter.write_str("The SugarCubes update report is unreadable")
    }
}

impl std::error::Error for PackReportError {}

impl PackUpdateReport {
    /// A report of `outcome` with no further facts.
    pub fn new(outcome: PackOutcome) -> Self {
        Self {
            schema: PACK_REPORT_SCHEMA,
            outcome,
            from: None,
            to: None,
            source: None,
            unchecked: Vec::new(),
            reason: None,
            step: None,
            code: None,
        }
    }

    /// Read report bytes.
    ///
    /// # Errors
    /// Refuses oversized, malformed, unknown-schema or out-of-bounds bytes.
    pub fn parse(bytes: &[u8]) -> Result<Self, PackReportError> {
        if bytes.len() > MAX_PACK_REPORT_BYTES {
            return Err(PackReportError);
        }
        let report: Self = serde_json::from_slice(bytes).map_err(|_| PackReportError)?;
        report.valid().then_some(report).ok_or(PackReportError)
    }

    /// Whether the report has the supported schema and every field is within its bound, as a
    /// report from another process must be before it is shown.
    pub fn valid(&self) -> bool {
        let field =
            |value: &String| !value.is_empty() && value.len() <= MAX_PACK_REPORT_FIELD_BYTES;
        self.schema == PACK_REPORT_SCHEMA
            && [
                self.reason.as_ref().map(PackReason::as_str),
                self.code.as_ref().map(PackCode::as_str),
            ]
            .into_iter()
            .flatten()
            .all(|text| !text.is_empty() && text.len() <= MAX_PACK_REPORT_FIELD_BYTES)
            && [&self.from, &self.to, &self.source]
                .into_iter()
                .all(|value| value.as_ref().is_none_or(field))
            && self.unchecked.len() <= MAX_PACK_REPORT_UNCHECKED
            && self.unchecked.iter().all(field)
    }

    /// Whether the user should be able to open this report from the window: the update could
    /// not be checked or installed, or the previous version runs again.
    pub fn needs_attention(&self) -> bool {
        matches!(
            self.outcome,
            PackOutcome::Restored
                | PackOutcome::CouldNotCheck
                | PackOutcome::Failed
                | PackOutcome::Stopped
        )
    }

    /// Whether a start tells the user about this report without being asked: SugarCubes was
    /// updated, a newer version is available, its update failed, or the previous version runs
    /// again. A check that could not reach the release sources offered nothing; the next start
    /// checks again, and the report stays openable from Settings.
    pub fn announced_at_start(&self) -> bool {
        self.outcome != PackOutcome::CouldNotCheck
            && self.notice_template(&crate::localization::pack_updates::EN).is_some()
    }

    /// The report's bytes.
    ///
    /// # Errors
    /// Returns an error only if serialization itself fails.
    pub fn render(&self) -> Result<Vec<u8>, PackReportError> {
        serde_json::to_vec(self).map_err(|_| PackReportError)
    }

    /// The one plain line a start shows about this report, if it needs one: an update, a
    /// newer version available, a failure to check or update, or the previous version
    /// running again.
    pub fn notice(&self, words: &PackUpdateMessages) -> Option<String> {
        let template = self.notice_template(words)?;
        Some(match self.to.as_deref() {
            Some(version) => UpdateMessages::with_version(template, version),
            None => template.to_owned(),
        })
    }

    /// The localized words of [`Self::notice`] before a version is filled in; a window names
    /// the line by them.
    pub fn notice_template(&self, words: &PackUpdateMessages) -> Option<&'static str> {
        match self.outcome {
            PackOutcome::Updated if self.to.is_some() => Some(words.updated),
            PackOutcome::Available if self.to.is_some() => Some(words.available),
            PackOutcome::Restored => Some(match &self.reason {
                Some(PackReason::Restore(RestoreReason::DidNotStart)) => {
                    words.restored_did_not_start
                }
                Some(PackReason::Restore(RestoreReason::PageDidNotLoad)) => words.restored_page,
                Some(PackReason::Restore(RestoreReason::Interrupted)) => words.restored_interrupted,
                _ => words.previous_running,
            }),
            PackOutcome::CouldNotCheck => Some(words.could_not_check),
            PackOutcome::Failed => Some(self.failure_line(words)),
            PackOutcome::Updated
            | PackOutcome::Available
            | PackOutcome::UpToDate
            | PackOutcome::Judging
            | PackOutcome::NotManaged
            | PackOutcome::Busy
            | PackOutcome::Stopped => None,
        }
    }

    fn failure_line(&self, words: &PackUpdateMessages) -> &'static str {
        match self.code {
            Some(
                PackCode::ReleaseSourceSetup | PackCode::ReleaseSource | PackCode::OutdatedPack,
            ) => words.could_not_check,
            _ => words.could_not_update,
        }
    }

    /// The update report's plain lines.
    pub fn lines(&self, words: &PackUpdateMessages) -> Vec<String> {
        let mut lines = Vec::new();
        let first = match self.outcome {
            PackOutcome::Updated | PackOutcome::Available | PackOutcome::Restored => {
                self.notice(words)
            }
            PackOutcome::UpToDate | PackOutcome::Judging => Some(words.up_to_date.to_owned()),
            PackOutcome::NotManaged => Some(
                match &self.reason {
                    Some(PackReason::Ownership(NotOwnedReason::GitCheckout)) => words.kept_git,
                    Some(PackReason::Ownership(NotOwnedReason::ChangedFiles)) => words.kept_edited,
                    _ => words.kept_unregistered,
                }
                .to_owned(),
            ),
            PackOutcome::CouldNotCheck | PackOutcome::Stopped => {
                Some(words.could_not_check.to_owned())
            }
            PackOutcome::Busy => Some(words.busy.to_owned()),
            PackOutcome::Failed => Some(self.failure_line(words).to_owned()),
        };
        lines.extend(first);
        if self.outcome == PackOutcome::Failed
            && let Some(step) = self.step
        {
            lines.push(step.label(words).to_owned());
        }
        for source in &self.unchecked {
            lines.push(
                if source == "registry" {
                    words.registry_unchecked
                } else {
                    words.github_unchecked
                }
                .to_owned(),
            );
        }
        lines
    }
}

/// The live SugarCubes update state a coordinator publishes to its window.
#[derive(Clone, Debug, Default, Deserialize, Eq, PartialEq, Serialize)]
#[serde(rename_all = "snake_case")]
pub enum PackUpdateStatus {
    /// No SugarCubes update ran in this start.
    #[default]
    Idle,
    /// A SugarCubes update is running and holds the backend start.
    Updating,
    /// The previous SugarCubes version is being put back after the new one failed; it holds
    /// the next backend start, and no retry is offered until it finishes.
    Restoring,
    /// The start's SugarCubes update finished with this report.
    Finished(PackUpdateReport),
}

impl PackUpdateStatus {
    /// The splash line while a SugarCubes update holds the start.
    pub fn splash_line(&self, words: &PackUpdateMessages) -> Option<&'static str> {
        match self {
            Self::Updating => Some(words.updating),
            Self::Restoring => Some(words.restoring),
            Self::Idle | Self::Finished(_) => None,
        }
    }

    /// The one plain line to show once the update finished, if any.
    pub fn notice(&self, words: &PackUpdateMessages) -> Option<String> {
        self.report().and_then(|report| report.notice(words))
    }

    /// The report of the finished update.
    pub fn report(&self) -> Option<&PackUpdateReport> {
        match self {
            Self::Finished(report) => Some(report),
            Self::Idle | Self::Updating | Self::Restoring => None,
        }
    }

    /// Whether a status from another process is within its bounds.
    pub fn valid(&self) -> bool {
        self.report().is_none_or(PackUpdateReport::valid)
    }
}

#[cfg(test)]
#[path = "pack_tests.rs"]
mod tests;
