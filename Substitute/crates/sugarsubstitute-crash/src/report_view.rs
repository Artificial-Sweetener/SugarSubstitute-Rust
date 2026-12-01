// SPDX-License-Identifier: AGPL-3.0-or-later
// Copyright (C) 2026 Artificial Sweetener and contributors
//! Write a failure's report: what happened in plain words, then everything needed to fix it.
//!
//! The report is GitHub-flavored Markdown, so copying it into an issue renders as written: a
//! heading and the plain sentence in the reader's language, a table of facts, and every long
//! part (the cause, the log) collapsed in its own section. The report window shows the same
//! text with the Markdown marks removed. Nothing here reads files or grants native authority.
mod document;
mod markdown;
pub use document::{BODY_BYTES, FailureDocument, exit_status_text, log_section, utc};
#[cfg(test)]
mod tests;
mod writer;
use crate::incident::{FailureLog, HostFailureFact};
use std::{collections::TryReserveError, error::Error, fmt};
use sugarsubstitute_contracts::{
    execution::{MemoryClaim, MemoryClaimError, MemoryLease},
    incident::*,
    localization::{incident::LocalDateTime, messages},
};
use writer::Writer;

/// What the incident store kept besides its summary, for the report to explain.
#[derive(Clone, Copy, Debug, Default)]
pub struct ReportEvidence<'a> {
    /// The error the failing process reported, when it reported one.
    pub host_failure: Option<&'a HostFailureFact>,
    /// The failing process's recent log and what the run was.
    pub log: Option<&'a FailureLog>,
    /// Every thread's call stack from the dump, crashing thread first, when it was walked.
    pub stacks: Option<&'a str>,
    /// What the run was when nothing kept its log, as a background process that crashed with
    /// nothing left to collect it: the reading process's own version and Windows, given only
    /// for a run of the same build on this machine. A kept log's facts come first.
    pub runtime: Option<&'a crate::incident::FailureRuntime>,
}

/// When an earlier run's failure happened and the time now, both in the reader's time zone, for
/// a report shown when the application next starts.
#[derive(Clone, Copy, Debug, Eq, PartialEq)]
pub struct PreviousRunTime {
    /// When the failure happened.
    pub occurred: LocalDateTime,
    /// The time the report is written.
    pub now: LocalDateTime,
}

/// Owned immutable report text with its actual allocation charge.
/// Dropping this data performs no acknowledgement, export or cleanup.
pub struct ReportView {
    text: String,
    binding: ReportBinding,
    claim: MemoryClaim,
}
impl ReportView {
    /// Bound every formatted byte, including the localized omission marker and final LF.
    pub const MAX_BYTES: usize = MAX_TEXT_ATTACHMENT_BYTES as usize;
    /// Reserve header credit for charged transfer into native presentation.
    pub const TRANSFER_HEADER_BYTES: u64 = 512;

    /// Write the report of one committed incident from its summary and kept evidence.
    ///
    /// Its first line is the heading and its first bold line the plain sentence a report window
    /// shows beneath it. The coverage flag adds a localized note within the same bound. A
    /// failure an earlier run left behind is told in the past, saying when it happened.
    ///
    /// # Errors
    /// Rejects mismatched binding/namespace, allocation failure or insufficient already
    /// admitted credit before retaining new text.
    #[allow(clippy::too_many_arguments)]
    pub fn format(
        summary: &IncidentSummary,
        binding: ReportBinding,
        evictions: SummaryEvictions,
        evidence: ReportEvidence<'_>,
        locale: &str,
        lease: &MemoryLease,
        root_capture_degraded: bool,
        previous_run: Option<PreviousRunTime>,
    ) -> Result<Self, ReportViewError> {
        if summary.seed().key() != binding.incident()
            || summary.revision() != binding.revision()
            || evictions.namespace() != binding.incident().subject().coordinator().namespace
        {
            return Err(ReportViewError::Identity);
        }
        let claim = lease
            .claim(Self::MAX_BYTES as u64 + Self::TRANSFER_HEADER_BYTES)
            .map_err(ReportViewError::Credit)?;
        let labels = messages(locale).report;
        let mut writer = Writer::new(Self::MAX_BYTES, labels.omitted)?;
        markdown::write(
            &mut writer,
            summary,
            evidence,
            labels,
            root_capture_degraded,
            previous_run,
        );
        Ok(Self { text: writer.finish(), binding, claim })
    }
    /// Borrow the complete report text, with LF line endings and final LF.
    pub fn text(&self) -> &str {
        &self.text
    }
    /// Return exact incident/revision/session matching facts, not native authority.
    pub const fn binding(&self) -> ReportBinding {
        self.binding
    }
    /// Transfer the same allocation and noncloneable claim into another inert view owner.
    pub fn into_parts(self) -> (ReportBinding, String, MemoryClaim) {
        (self.binding, self.text, self.claim)
    }
}

/// Reject view construction without formatting private paths or native causes.
#[derive(Debug)]
pub enum ReportViewError {
    /// Allocation or omission framing exceeded the bounded writer contract.
    Bounds,
    /// Full binding or ledger namespace disagrees with supplied facts.
    Identity,
    /// Existing reservation cannot cover this owned allocation.
    Credit(MemoryClaimError),
    /// Checked bounded allocation failed.
    Allocation(TryReserveError),
}
impl fmt::Display for ReportViewError {
    fn fmt(&self, f: &mut fmt::Formatter<'_>) -> fmt::Result {
        write!(f, "Incident view rejected: {self:?}")
    }
}
impl Error for ReportViewError {
    fn source(&self) -> Option<&(dyn Error + 'static)> {
        match self {
            Self::Credit(e) => Some(e),
            Self::Allocation(e) => Some(e),
            _ => None,
        }
    }
}
