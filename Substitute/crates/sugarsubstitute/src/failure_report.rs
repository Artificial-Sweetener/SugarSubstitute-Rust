// SPDX-License-Identifier: AGPL-3.0-or-later
// Copyright (C) 2026 Artificial Sweetener and contributors
//! Write a failure a process reports about itself in the one report format.
//!
//! The coordinator, the custody helper and the launcher report their own failures at the moment
//! they happen, with no stored incident behind them. Their reports read like a collected crash
//! report: the plain sentence, the facts, and the long parts collapsed, scrubbed of the person.
use sugarsubstitute_contracts::{incident::PlainFailure, localization::incident::ReportMessages};
use sugarsubstitute_crash::report_view::{FailureDocument, log_section};

/// What one self-reported failure says beyond its plain sentence.
pub(crate) struct SelfReport<'a> {
    /// What happened, in plain words.
    pub(crate) plain: PlainFailure,
    /// How the failing process ended, when it did.
    pub(crate) exit: Option<String>,
    /// What failed, technically, in one line.
    pub(crate) failure: &'a str,
    /// The error and every cause beneath it, one per line; empty when there is none.
    pub(crate) cause: &'a str,
    /// Whether this process's own recent log lines explain the failure.
    pub(crate) with_log: bool,
    /// Further long parts, each collapsed under its title, after the cause and before the log.
    pub(crate) sections: Vec<(String, String)>,
}
impl SelfReport<'_> {
    /// The report as GitHub-flavored Markdown in the reader's language.
    pub(crate) fn markdown(&self, words: &ReportMessages) -> String {
        let scrubber = crate::diagnostics::scrubber();
        let mut sections = Vec::new();
        if !self.cause.trim().is_empty() {
            sections.push(("Cause".to_owned(), scrubber.scrub(self.cause)));
        }
        sections.extend(self.sections.iter().cloned());
        if self.with_log {
            let (log, dropped) = crate::diagnostics::tail::recent();
            sections.extend(log_section(&log, dropped));
        }
        FailureDocument {
            plain: self.plain,
            previous_run: None,
            note: None,
            occurred_unix: std::time::SystemTime::now()
                .duration_since(std::time::UNIX_EPOCH)
                .ok()
                .map(|elapsed| elapsed.as_secs()),
            version: env!("CARGO_PKG_VERSION").to_owned(),
            build: None,
            windows: sugarsubstitute_crash::windows_version().unwrap_or_default(),
            exit: self.exit.clone(),
            failure: scrubber.scrub(self.failure),
            failing_frame: None,
            dump: None,
            sections,
        }
        .markdown(words)
    }
}

#[cfg(test)]
mod tests {
    use super::*;
    use sugarsubstitute_contracts::{
        incident::{FailedPart, FailureActivity, FailureCause},
        localization::messages,
    };

    /// A self-reported failure opens with its plain sentence and facts, keeps its cause chain in
    /// a collapsed section scrubbed of the person, and claims no memory dump.
    #[test]
    fn a_self_reported_failure_reads_like_a_collected_report() {
        let words = messages("en").report;
        let plain = PlainFailure {
            part: FailedPart::Background,
            cause: FailureCause::FailedStart,
            activity: Some(FailureActivity::Starting),
        };
        let report = SelfReport {
            plain,
            exit: None,
            failure: "The backend did not start",
            cause: "The backend did not start\npassword=hunter2",
            with_log: true,
            sections: vec![(
                "Call stacks".to_owned(),
                "thread 1
  main"
                    .to_owned(),
            )],
        }
        .markdown(words);
        assert!(report.starts_with(&format!(
            "## {}\n\n**{}**\n",
            words.title,
            plain.sentence(words)
        )));
        assert!(report.contains("| What failed | The background process (coordinator) |"));
        assert!(report.contains("| Failure | The backend did not start |"));
        assert!(report.contains("<details><summary>Cause</summary>"));
        assert!(
            report.contains(
                "<details><summary>Call stacks</summary>\n\n```text\nthread 1\n  main\n```"
            )
        );
        assert!(report.contains("password=<redacted>") && !report.contains("hunter2"));
        assert!(!report.contains("| Memory dump |"));
    }
}
