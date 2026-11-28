// SPDX-License-Identifier: AGPL-3.0-or-later
// Copyright (C) 2026 Artificial Sweetener and contributors
//! One failure's report as a document, written the same way wherever it is shown.
//!
//! A crash collected from the incident store and a failure a process reports about itself at
//! the moment it happens are laid out alike: the heading and plain sentence in the reader's
//! language, a table of facts, and each long part collapsed in its own section.
use sugarsubstitute_contracts::{
    incident::{FailedPart, PlainFailure, exception_name},
    installation::{UNRESPONSIVE_EXIT_STATUS, is_fault_status},
    localization::incident::ReportMessages,
};

/// Everything one failure's report says.
#[derive(Clone, Debug)]
pub struct FailureDocument {
    /// What happened, in plain words.
    pub plain: PlainFailure,
    /// For a failure an earlier run left behind, when it happened in the reader's words, such as
    /// "today at 3:12 PM": the heading then says it happened the last time the application ran.
    pub previous_run: Option<String>,
    /// A note shown above the facts, such as a capture that was not available.
    pub note: Option<String>,
    /// When it happened, in Unix seconds, when known.
    pub occurred_unix: Option<u64>,
    /// The application version, as released.
    pub version: String,
    /// The build identity, when known.
    pub build: Option<String>,
    /// The Windows version, empty when unknown.
    pub windows: String,
    /// How the failing process ended, when it did.
    pub exit: Option<String>,
    /// What failed, technically.
    pub failure: String,
    /// The frame a native fault happened in, when one was resolved.
    pub failing_frame: Option<String>,
    /// What became of the memory dump, when one applies.
    pub dump: Option<String>,
    /// Long parts, each collapsed under its title: the cause, a call stack, the log.
    pub sections: Vec<(String, String)>,
}
impl FailureDocument {
    /// The document as GitHub-flavored Markdown.
    pub fn markdown(&self, words: &ReportMessages) -> String {
        let mut out = String::new();
        self.facts(&mut out, words);
        let sections = fitted(&self.sections, BODY_BYTES.saturating_sub(out.len()));
        let mut line = |text: &str| {
            out.push_str(text);
            out.push('\n');
        };
        for (title, text) in &sections {
            if text.trim().is_empty() {
                continue;
            }
            let mut fence = String::from("```");
            while text.contains(fence.as_str()) {
                fence.push('`');
            }
            line(&format!("<details><summary>{title}</summary>"));
            line("");
            line(&format!("{fence}text"));
            line(text.trim_end_matches('\n'));
            line(&fence);
            line("");
            line("</details>");
            line("");
        }
        out
    }

    /// The heading, the plain sentence, any note and the table of facts.
    fn facts(&self, out: &mut String, words: &ReportMessages) {
        let mut line = |text: &str| {
            out.push_str(text);
            out.push('\n');
        };
        let (title, sentence) = match &self.previous_run {
            Some(when) => (words.previous_title, self.plain.past_sentence(words, when)),
            None => (words.title, self.plain.sentence(words)),
        };
        line(&format!("## {title}"));
        line("");
        line(&format!("**{sentence}**"));
        line("");
        if let Some(note) = &self.note {
            line(&format!("> {note}"));
            line("");
        }
        line("| | |");
        line("|---|---|");
        let part = match self.plain.part {
            FailedPart::Window => "The window process",
            FailedPart::Background => "The background process (coordinator)",
            FailedPart::Launcher => "The launcher",
        };
        line(&row("What failed", part));
        if let Some(seconds) = self.occurred_unix {
            line(&row("When", &utc(seconds)));
        }
        let version = match &self.build {
            Some(build) => format!("{} (build {build})", self.version),
            None => self.version.clone(),
        };
        line(&row("Version", &version));
        line(&row("Windows", if self.windows.is_empty() { "unknown" } else { &self.windows }));
        if let Some(exit) = &self.exit {
            line(&row("Exit status", exit));
        }
        line(&row("Failure", &self.failure));
        if let Some(frame) = &self.failing_frame {
            line(&row("Failing frame", frame));
        }
        if let Some(dump) = &self.dump {
            line(&row("Memory dump", dump));
        }
        line("");
    }
}

/// Most bytes of a report body. GitHub caps an issue body at 65,536 characters; a character is
/// at least one byte, so a body this size always fits with room for the person's own words.
pub const BODY_BYTES: usize = 60_000;
/// Room each collapsed section's wrapping takes beyond its title and text.
const SECTION_WRAPPING: usize = 64;

/// Title of the section holding every thread's call stack. It lists the crashing thread first,
/// so when it must give up lines it gives up its last ones.
pub(super) const STACKS_SECTION: &str = "Call stacks of every thread";

/// The sections cut to fit `room` bytes: the longest gives up its oldest lines first (the call
/// stacks their last), and says how many it left out.
fn fitted(sections: &[(String, String)], room: usize) -> Vec<(String, String)> {
    let mut fitted = sections.to_vec();
    let size = |sections: &[(String, String)]| {
        sections
            .iter()
            .map(|(title, text)| title.len() + text.len() + SECTION_WRAPPING)
            .sum::<usize>()
    };
    while size(&fitted) > room {
        let over = size(&fitted) - room;
        let Some((title, text)) = fitted.iter_mut().max_by_key(|(_, text)| text.len()) else {
            break;
        };
        let from_end = title.as_str() == STACKS_SECTION;
        let mut lines: Vec<&str> = text.lines().collect();
        if from_end {
            lines.reverse();
        }
        let mut cut = 0;
        let mut dropped = 0;
        while dropped < lines.len() && cut < over + 80 {
            cut += lines[dropped].len() + 1;
            dropped += 1;
        }
        if dropped == 0 {
            break;
        }
        let mut kept = lines[dropped..].to_vec();
        let shortened = if from_end {
            kept.reverse();
            format!(
                "{}\n[{dropped} later lines left out so the report fits a GitHub issue]",
                kept.join("\n")
            )
        } else {
            format!(
                "[{dropped} earlier lines left out so the report fits a GitHub issue]\n{}",
                kept.join("\n")
            )
        };
        *text = shortened;
    }
    fitted
}

/// The collapsed section of a log's last lines, titled with how many lines it holds and how many
/// older ones were not kept; none for an empty log.
pub fn log_section(text: &str, dropped: u64) -> Option<(String, String)> {
    if text.trim().is_empty() {
        return None;
    }
    let lines = text.lines().count();
    let title = match dropped {
        0 => format!("Log: the last {lines} lines"),
        older => format!("Log: the last {lines} lines ({older} older lines not kept)"),
    };
    Some((title, text.to_owned()))
}

/// An exit status as a developer reads it: an exception or the watchdog's status in hex with
/// its name, anything else in decimal.
pub fn exit_status_text(code: u32) -> String {
    let shown = if is_fault_status(code) || code == UNRESPONSIVE_EXIT_STATUS || code == u32::MAX {
        format!("0x{code:08X}")
    } else {
        code.to_string()
    };
    match exception_name(code) {
        Some(name) => format!("{shown} ({name})"),
        None => shown,
    }
}

fn row(label: &str, value: &str) -> String {
    let value = value.replace('|', "\\|").replace(['\n', '\r'], " ");
    format!("| {label} | {value} |")
}

/// `2026-11-27 15:52:41 UTC` from Unix seconds.
pub fn utc(seconds: u64) -> String {
    let days = i64::try_from(seconds / 86_400).unwrap_or(0);
    let rest = seconds % 86_400;
    // Civil date from days since 1970-01-01 (Howard Hinnant's algorithm).
    let z = days + 719_468;
    let era = z.div_euclid(146_097);
    let doe = z - era * 146_097;
    let yoe = (doe - doe / 1_460 + doe / 36_524 - doe / 146_096) / 365;
    let doy = doe - (365 * yoe + yoe / 4 - yoe / 100);
    let mp = (5 * doy + 2) / 153;
    let day = doy - (153 * mp + 2) / 5 + 1;
    let month = if mp < 10 { mp + 3 } else { mp - 9 };
    let year = yoe + era * 400 + i64::from(month <= 2);
    format!(
        "{year:04}-{month:02}-{day:02} {:02}:{:02}:{:02} UTC",
        rest / 3_600,
        rest % 3_600 / 60,
        rest % 60
    )
}
