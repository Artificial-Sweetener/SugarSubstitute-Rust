// SPDX-License-Identifier: AGPL-3.0-or-later
// Copyright (C) 2026 Artificial Sweetener and contributors
//! Say in one plain sentence what happened when SugarSubstitute failed.
//!
//! The sentence names which part of SugarSubstitute failed, what went wrong and, when the
//! evidence says, what it was doing. Every word comes from a closed vocabulary in the reader's
//! language, chosen from the evidence: the exception code a crash left, a panic, an error the
//! application reported, the operation it failed in and the module a fault happened in.
use crate::localization::incident::ReportMessages;

/// Which part of SugarSubstitute failed.
#[derive(Clone, Copy, Debug, Eq, PartialEq)]
pub enum FailedPart {
    /// The window process: the page, the canvas and everything shown.
    Window,
    /// The background process that starts, supervises and closes everything else.
    Background,
    /// The launcher that picks the installed release and starts it.
    Launcher,
}

/// What went wrong, as far as the evidence tells.
#[derive(Clone, Copy, Debug, Eq, PartialEq)]
pub enum FailureCause {
    /// An access violation (0xC0000005).
    AccessViolation,
    /// A stack overflow (0xC00000FD).
    StackOverflow,
    /// Memory could not be had (0xC0000017, 0xC000012D).
    OutOfMemory,
    /// The process stopped itself on a detected fault: a fail-fast or an abort (0xC0000409).
    FailFast,
    /// Another unhandled exception, such as a C++ exception (0xE06D7363).
    UnhandledException,
    /// A Rust panic.
    InternalError,
    /// The application reported an error it could not recover from.
    ReportedError,
    /// The application did not finish starting.
    FailedStart,
    /// It stopped responding and its watchdog ended it.
    StoppedResponding,
    /// Its watchdog helper ended unexpectedly, so it closed.
    WatchdogLost,
    /// Nothing says why.
    NoReason,
}

/// What it was doing when it failed.
#[derive(Clone, Copy, Debug, Eq, PartialEq)]
pub enum FailureActivity {
    /// Drawing the window.
    DrawingWindow,
    /// Drawing the canvas.
    DrawingCanvas,
    /// Loading the ComfyUI page.
    LoadingPage,
    /// Starting.
    Starting,
    /// Closing.
    Closing,
    /// Running code of the graphics driver.
    GraphicsDriver,
    /// Running code of the embedded browser.
    EmbeddedBrowser,
}

impl FailureCause {
    /// What a host exit establishes on its own, before considering log or capture evidence.
    pub const fn from_host_status(status: u32) -> Option<Self> {
        match status {
            crate::installation::UNRESPONSIVE_EXIT_STATUS => Some(Self::StoppedResponding),
            crate::installation::PANIC_EXIT_STATUS => Some(Self::InternalError),
            _ => Self::from_exception(status),
        }
    }

    /// The cause an exception status names, when it is one.
    pub const fn from_exception(code: u32) -> Option<Self> {
        Some(match code {
            0xC000_0005 => Self::AccessViolation,
            0xC000_00FD => Self::StackOverflow,
            0xC000_0017 | 0xC000_012D => Self::OutOfMemory,
            0xC000_0409 | 0xC000_0602 => Self::FailFast,
            code if crate::installation::is_fault_status(code) => Self::UnhandledException,
            _ => return None,
        })
    }
}

/// The name a developer searches for, for an exception status.
pub const fn exception_name(code: u32) -> Option<&'static str> {
    Some(match code {
        0xC000_0005 => "access violation",
        0xC000_00FD => "stack overflow",
        0xC000_0017 => "out of memory",
        0xC000_012D => "commitment limit reached",
        0xC000_0409 => "fail-fast: stack buffer overrun or abort",
        0xC000_0602 => "fail-fast exception",
        0xC000_001D => "illegal instruction",
        0xC000_0094 => "integer divide by zero",
        0xE06D_7363 => "C++ exception",
        crate::installation::UNRESPONSIVE_EXIT_STATUS => "ended by the watchdog for not responding",
        0xFFFF_FFFF => "ended from outside, as Task Manager does",
        crate::installation::PANIC_EXIT_STATUS => "Rust panic",
        _ => return None,
    })
}

impl FailureActivity {
    /// What a failing operation of the window process was doing.
    pub fn from_operation(operation: &str) -> Option<Self> {
        let operation = operation.to_ascii_lowercase();
        let has = |word: &str| operation.contains(word);
        Some(if has("canvas") {
            Self::DrawingCanvas
        } else if has("frame") || has("visibility") || has("present") || has("render") {
            Self::DrawingWindow
        } else if has("frontend") || has("navigation") || has("page") || has("readiness") {
            Self::LoadingPage
        } else if has("shutdown") || has("close") || has("retire") {
            Self::Closing
        } else if has("startup") || has("prepar") || has("connection") || has("launch") {
            Self::Starting
        } else {
            return None;
        })
    }
    /// Where a fault happened, from the name of the module it happened in.
    pub fn from_module(module: &str) -> Option<Self> {
        let module = module.to_ascii_lowercase();
        let has = |word: &str| module.contains(word);
        if [
            "nvoglv",
            "nvwgf",
            "nvd3d",
            "nvlddmkm",
            "nvgpucomp",
            "amdvlk",
            "atio",
            "atiu",
            "igvk",
            "igd",
            "vulkan-1",
        ]
        .iter()
        .any(|name| has(name))
        {
            Some(Self::GraphicsDriver)
        } else if has("msedge") || has("webview") {
            Some(Self::EmbeddedBrowser)
        } else {
            None
        }
    }
}

/// One failure, said plainly.
#[derive(Clone, Copy, Debug, Eq, PartialEq)]
pub struct PlainFailure {
    /// Which part failed.
    pub part: FailedPart,
    /// What went wrong.
    pub cause: FailureCause,
    /// What it was doing, when the evidence says.
    pub activity: Option<FailureActivity>,
}
impl PlainFailure {
    /// The sentence in the reader's language.
    pub fn sentence(&self, words: &ReportMessages) -> String {
        self.fill(words.sentence, words)
    }
    /// The sentence for a failure of an earlier run, saying `when` it happened, as
    /// [`occurred_phrase`](crate::localization::incident::occurred_phrase) words it.
    pub fn past_sentence(&self, words: &ReportMessages, when: &str) -> String {
        self.fill(words.past_sentence, words).replace("{when}", when)
    }
    fn fill(&self, template: &str, words: &ReportMessages) -> String {
        let part = words.parts[self.part as usize];
        let why = words.whys[self.cause as usize];
        // A start that did not finish was starting: saying so again adds nothing.
        let doing = match (self.cause, self.activity) {
            (FailureCause::FailedStart, Some(FailureActivity::Starting)) | (_, None) => "",
            (_, Some(activity)) => words.doings[activity as usize],
        };
        template.replace("{part}", part).replace("{why}", why).replace("{doing}", doing)
    }
}

#[cfg(test)]
mod tests {
    use super::*;
    use crate::localization::{LOCALES, messages};

    /// The sentence names the part, what went wrong and what it was doing, in every language,
    /// and reads whole without an activity.
    #[test]
    fn the_sentence_says_which_part_what_went_wrong_and_what_it_was_doing() {
        let failure = PlainFailure {
            part: FailedPart::Window,
            cause: FailureCause::StackOverflow,
            activity: Some(FailureActivity::DrawingCanvas),
        };
        assert_eq!(
            failure.sentence(messages("en").report),
            "The SugarSubstitute window ran out of stack space while drawing the canvas."
        );
        let bare = PlainFailure { activity: None, ..failure };
        assert_eq!(
            bare.sentence(messages("en").report),
            "The SugarSubstitute window ran out of stack space."
        );
        // A start that did not finish is not said to have been starting as well.
        let start = PlainFailure {
            part: FailedPart::Window,
            cause: FailureCause::FailedStart,
            activity: Some(FailureActivity::Starting),
        };
        assert_eq!(
            start.sentence(messages("en").report),
            PlainFailure { activity: None, ..start }.sentence(messages("en").report)
        );
        for locale in LOCALES {
            let sentence = failure.sentence(locale.report);
            assert!(!sentence.contains('{'), "{}: {sentence}", locale.id);
            assert!(sentence.contains(locale.report.whys[1]), "{}", locale.id);
        }
    }

    /// A failure of an earlier run is told in the past with when it happened, in every language.
    #[test]
    fn an_earlier_runs_failure_says_when_it_happened() {
        let failure = PlainFailure {
            part: FailedPart::Window,
            cause: FailureCause::AccessViolation,
            activity: Some(FailureActivity::DrawingCanvas),
        };
        assert_eq!(
            failure.past_sentence(messages("en").report, "today at 3:12 PM"),
            "The SugarSubstitute window crashed reading or writing memory it does not own while drawing the canvas today at 3:12 PM."
        );
        for locale in LOCALES {
            let sentence = failure.past_sentence(locale.report, "WHEN");
            assert!(!sentence.contains('{'), "{}: {sentence}", locale.id);
            assert!(sentence.contains("WHEN"), "{}: {sentence}", locale.id);
            assert!(sentence.contains(locale.report.whys[0]), "{}", locale.id);
        }
    }

    /// Exception codes, failing operations and faulting modules map to their plain words.
    /// A coordinator that closed because its watchdog helper ended says so.
    #[test]
    fn a_lost_watchdog_is_named() {
        let failure = PlainFailure {
            part: FailedPart::Background,
            cause: FailureCause::WatchdogLost,
            activity: None,
        };
        assert_eq!(
            failure.sentence(messages("en").report),
            "SugarSubstitute's background process closed because its watchdog helper ended unexpectedly."
        );
    }

    #[test]
    fn evidence_maps_to_its_plain_words() {
        assert_eq!(FailureCause::from_exception(0xC000_0005), Some(FailureCause::AccessViolation));
        assert_eq!(FailureCause::from_exception(0xC000_0409), Some(FailureCause::FailFast));
        assert_eq!(
            FailureCause::from_exception(0xE06D_7363),
            Some(FailureCause::UnhandledException)
        );
        assert_eq!(FailureCause::from_exception(0xFFFF_FFFF), None);
        assert_eq!(FailureCause::from_exception(1), None);
        assert_eq!(exception_name(0xC000_00FD), Some("stack overflow"));
        assert_eq!(exception_name(0xFFFF_FFFF), Some("ended from outside, as Task Manager does"));
        assert_eq!(
            FailureActivity::from_operation("poll_frame"),
            Some(FailureActivity::DrawingWindow)
        );
        assert_eq!(
            FailureActivity::from_operation("canvas_surface_commit"),
            Some(FailureActivity::DrawingCanvas)
        );
        assert_eq!(
            FailureActivity::from_operation("main_frontend_effect"),
            Some(FailureActivity::LoadingPage)
        );
        assert_eq!(FailureActivity::from_operation("x"), None);
        assert_eq!(
            FailureActivity::from_module("nvoglv64.dll"),
            Some(FailureActivity::GraphicsDriver)
        );
        assert_eq!(
            FailureActivity::from_module("msedge_elf.dll"),
            Some(FailureActivity::EmbeddedBrowser)
        );
        assert_eq!(FailureActivity::from_module("sugarsubstitute.exe"), None);
    }
}

/// Only a host status with a known meaning establishes a cause without more evidence.
#[test]
fn raw_host_causes_agree_with_the_witness_verdict() {
    use crate::installation::{HostExit, UNRESPONSIVE_EXIT_STATUS};
    for (status, cause) in [
        (101, Some(FailureCause::InternalError)),
        (0xc000_0005, Some(FailureCause::AccessViolation)),
        (0xc000_ffff, Some(FailureCause::UnhandledException)),
        (UNRESPONSIVE_EXIT_STATUS, Some(FailureCause::StoppedResponding)),
        (1, None),
        (0, None),
        (u32::MAX, None),
    ] {
        assert_eq!(FailureCause::from_host_status(status), cause);
        assert_eq!(HostExit::Ended(status).abnormal_end().is_some(), cause.is_some());
    }
    assert!(HostExit::Finished.abnormal_end().is_none());
}
