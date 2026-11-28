// SPDX-License-Identifier: AGPL-3.0-or-later
// Copyright (C) 2026 Artificial Sweetener and contributors
//! What the crash report window shows: what happened in plain words, then the report.
//!
//! The report arrives as GitHub-flavored Markdown, which is what "Copy report" puts on the
//! clipboard, so a pasted issue renders as written. The window shows the same text without the
//! Markdown marks, and its message is the report's plain sentence followed by how to share it.
use super::*;

impl ReportPresentation {
    /// A run ended abnormally: heading, what happened and the full report.
    pub(in crate::report) fn crash(copy: &'static Messages, details: String) -> Self {
        let message = match plain_sentence(&details) {
            Some(sentence) => format!("{sentence} {}", copy.report.explanation),
            None => copy.report.explanation.to_owned(),
        };
        Self::new(
            ReportContent {
                kind: ReportKind::Crash,
                severity: ReportSeverity::Error,
                window_title: copy.report.title.to_owned(),
                title: copy.report.title.to_owned(),
                message,
                summary: Vec::new(),
                has_details: true,
            },
            Some(details),
            copy,
        )
    }

    /// A failure an earlier run left behind, shown over the window when the application next
    /// starts: it says the application closed the last time it ran, what happened and when, and
    /// asks for the report to be sent.
    pub(in crate::report) fn previous_run(copy: &'static Messages, details: String) -> Self {
        let words = copy.report;
        let message = match plain_sentence(&details) {
            Some(sentence) => format!("{sentence} {}", words.previous_explanation),
            None => words.previous_explanation.to_owned(),
        };
        let mut presentation = Self::new(
            ReportContent {
                kind: ReportKind::Crash,
                severity: ReportSeverity::Error,
                window_title: words.previous_title.to_owned(),
                title: words.previous_title.to_owned(),
                message,
                summary: Vec::new(),
                has_details: true,
            },
            Some(details),
            copy,
        );
        presentation.copied = words.previous_copied;
        presentation
    }
}

/// The report's plain sentence: its first line written wholly in bold.
pub(in crate::report) fn plain_sentence(report: &str) -> Option<&str> {
    report.lines().find_map(|line| {
        line.strip_prefix("**").and_then(|rest| rest.strip_suffix("**")).filter(|s| !s.is_empty())
    })
}

/// Whether the report's facts say a memory dump was captured: only then is there a snapshot for
/// the person to include or leave out.
pub(in crate::report) fn dump_captured(report: &str) -> bool {
    report.lines().any(|line| line == "| Memory dump | captured |")
}

/// The report as the window shows it: the same words without the Markdown marks, and without the
/// heading and plain sentence the window already shows above it.
pub(in crate::report) fn shown_text(report: &str) -> String {
    let mut shown = String::with_capacity(report.len());
    let mut blank = false;
    let mut fenced = false;
    for line in report.lines() {
        if line.starts_with("```")
            && line.trim_start_matches('`').chars().all(char::is_alphanumeric)
        {
            fenced = !fenced;
            continue;
        }
        let text = if fenced {
            Some(line.to_owned())
        } else if line.starts_with("## ")
            || (line.starts_with("**") && line.ends_with("**") && line.len() > 4)
        {
            // The heading and the plain sentence are what the window says above the report.
            None
        } else if let Some(quote) = line.strip_prefix("> ") {
            Some(quote.to_owned())
        } else if let Some(title) =
            line.strip_prefix("<details><summary>").and_then(|rest| rest.strip_suffix("</summary>"))
        {
            Some(title.to_owned())
        } else if line == "</details>" || line == "| | |" || line == "|---|---|" {
            None
        } else if let Some(cells) = line.strip_prefix("| ").and_then(|rest| rest.strip_suffix(" |"))
        {
            let cells = cells.replace("\\|", "\u{0}");
            let (label, value) = cells.split_once(" | ").unwrap_or(("", &cells));
            let value = value.replace('`', "").replace('\u{0}', "|");
            Some(if label.is_empty() { value } else { format!("{label}: {value}") })
        } else {
            Some(line.to_owned())
        };
        let Some(text) = text else { continue };
        if text.is_empty() {
            if !blank && !shown.is_empty() {
                shown.push('\n');
            }
            blank = true;
            continue;
        }
        blank = false;
        shown.push_str(&text);
        shown.push('\n');
    }
    shown
}

#[cfg(test)]
mod tests {
    use super::*;

    const REPORT: &str = "## SugarSubstitute closed unexpectedly\n\n**The SugarSubstitute window ran out of stack space while drawing the canvas.**\n\n| | |\n|---|---|\n| What failed | The window process |\n| Failing frame | `sugarsubstitute.exe+0x1f6bb07` `__chkstk` |\n| Failure | a \\| b |\n\n<details><summary>Log: the last 2 lines</summary>\n\n```text\n## not a heading\nERROR x\n```\n\n</details>\n\n";

    /// The window shows the report's words without Markdown marks and without repeating its own
    /// heading and sentence; text inside a fence is kept exactly as the process logged it.
    #[test]
    fn the_window_shows_the_report_without_markdown_marks() {
        assert_eq!(
            shown_text(REPORT),
            "What failed: The window process\nFailing frame: sugarsubstitute.exe+0x1f6bb07 __chkstk\nFailure: a | b\n\nLog: the last 2 lines\n\n## not a heading\nERROR x\n\n"
        );
    }

    /// The snapshot choice is offered only for a report whose facts say a dump was captured.
    #[test]
    fn only_a_captured_dump_offers_the_snapshot_choice() {
        assert!(dump_captured("| | |\n|---|---|\n| Memory dump | captured |\n"));
        assert!(!dump_captured(REPORT));
        assert!(!dump_captured("| Memory dump | not captured: no crash was captured |\n"));
    }

    /// An earlier run's report says the application closed the last time it ran, tells what
    /// happened and when, asks for the report to be sent and says where to paste it once copied,
    /// in every language.
    #[test]
    fn an_earlier_runs_report_asks_for_it_to_be_sent() {
        for copy in sugarsubstitute_contracts::localization::LOCALES {
            let words = copy.report;
            let report = format!(
                "## {}\n\n**The window crashed today at 3:12 PM.**\n\n| | |\n|---|---|\n| Failure | x |\n",
                words.previous_title
            );
            let presentation = ReportPresentation::previous_run(copy, report.clone());
            assert_eq!(presentation.content.title, words.previous_title);
            assert_eq!(presentation.content.window_title, words.previous_title);
            assert_eq!(
                presentation.content.message,
                format!("The window crashed today at 3:12 PM. {}", words.previous_explanation)
            );
            assert_eq!(presentation.copied, words.previous_copied);
            assert_eq!(presentation.details(), Some(report.as_str()));
            let current = ReportPresentation::crash(copy, report);
            assert_eq!(current.copied, words.copied);
            assert_eq!(current.content.title, words.title);
        }
        let english = ReportPresentation::previous_run(
            sugarsubstitute_contracts::localization::messages("en"),
            "**X.**\n".to_owned(),
        );
        assert_eq!(
            english.content.message,
            "X. Please send us the report so we can fix it: choose Copy report, then paste it into a new issue on GitHub."
        );
        assert_eq!(english.copied, "Copied. Paste it into a new issue on GitHub.");
    }

    /// The message beneath the heading is the report's plain sentence.
    #[test]
    fn the_message_is_the_reports_plain_sentence() {
        assert_eq!(
            plain_sentence(REPORT),
            Some("The SugarSubstitute window ran out of stack space while drawing the canvas.")
        );
        assert_eq!(plain_sentence("no sentence here\n"), None);
    }
}
