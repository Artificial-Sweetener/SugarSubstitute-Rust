// SPDX-License-Identifier: AGPL-3.0-or-later
// Copyright (C) 2026 Artificial Sweetener and contributors
//! Tell the user that the coordinator this helper watched died.
//!
//! When the coordinator dies, every process it owned dies with it and nothing of the
//! application is left to say what happened except this helper, which outlives it and has read
//! the status it left. A crash, a panic or a coordinator ended for not responding is reported;
//! a finished coordinator, and one ended from outside (Task Manager, a forced shutdown), is not.
use std::fmt;
use sugarsubstitute_contracts::{
    incident::{FailedPart, FailureCause, PlainFailure},
    installation::{BadTrial, HostExit},
    localization::{Messages, incident::ReportMessages, messages},
};
use sugarsubstitute_crash::report_view::exit_status_text;

/// Exit status of a Rust process that panicked.
const PANIC_STATUS: u32 = 101;

/// Show the report for a coordinator that died, on the main thread once the helper's own pump has
/// ended. `remember` runs just before it is shown, so what the dead coordinator left is not
/// reported again at the next launch. A failure to show it is logged: nothing is left to report
/// it to.
pub(super) fn present<E: fmt::Display>(
    exit: Option<HostExit>,
    stacks: Option<String>,
    left: Option<String>,
    locale: &str,
    remember: impl FnOnce(),
    show: impl FnOnce(&'static Messages, &str, &str, fmt::Arguments<'_>) -> Result<(), E>,
) {
    let Some(exit @ HostExit::Ended(status)) = exit else { return };
    let Some(ending) = exit.abnormal_end() else { return };
    let copy = messages(locale);
    // A coordinator that caught its own panic left its whole report: what panicked, where, the
    // call stack and its log. Only its exit status reaches this helper otherwise.
    let report = left.unwrap_or_else(|| death_report(ending, status, stacks, copy.report));
    tracing::error!(
        operation = "coordinator_died",
        status = %format_args!("0x{status:08X}"),
        "The coordinator this helper watched died; the user is told"
    );
    remember();
    if let Err(cause) =
        show(copy, crate::APPLICATION_NAME, copy.report.title, format_args!("{report}"))
    {
        tracing::error!(
            operation = "coordinator_death_presentation",
            cause = %cause,
            "The report of the coordinator's death could not be shown"
        );
    }
}

/// Mark the death of coordinator `owner` as shown. A mark that cannot be written is logged; the
/// next launch then reports the crash dump that coordinator left as well.
pub(super) fn remember_presented(
    installation: Option<&std::path::Path>,
    owner: &sugarsubstitute_contracts::lifecycle::CoordinatorKey,
) {
    let Some(installation) = installation else { return };
    if let Err(cause) =
        sugarsubstitute_supervision::coordinator_report::mark_presented(installation, owner)
    {
        tracing::error!(
            operation = "coordinator_death_unmarked",
            cause = %cause,
            "The coordinator's death could not be marked as shown; the next launch may report it again"
        );
    }
}

/// The report a coordinator that panicked left for this helper, taken when it exited as a
/// panic. A report that cannot be taken is logged; the helper then reports from the exit status.
pub(super) fn left_report(
    exit: Option<HostExit>,
    installation: Option<&std::path::Path>,
    owner: &sugarsubstitute_contracts::lifecycle::CoordinatorKey,
) -> Option<String> {
    if exit != Some(HostExit::Ended(PANIC_STATUS)) {
        return None;
    }
    match sugarsubstitute_supervision::coordinator_report::take(installation?, owner) {
        Ok(left) => left,
        Err(cause) => {
            tracing::error!(
                operation = "coordinator_report_untaken",
                cause = %cause,
                "The report the coordinator left could not be taken; its exit status is reported"
            );
            None
        }
    }
}

/// The report of the coordinator's death: what it died of, read from its exit status.
fn death_report(
    ending: BadTrial,
    status: u32,
    stacks: Option<String>,
    words: &ReportMessages,
) -> String {
    let cause = match ending {
        BadTrial::Unresponsive => FailureCause::StoppedResponding,
        _ if status == PANIC_STATUS => FailureCause::InternalError,
        _ => FailureCause::from_exception(status).unwrap_or(FailureCause::NoReason),
    };
    // What the helper knows beyond the status. A native exception's dump is in the background
    // process's own crash database, which this helper does not read.
    let failure = match cause {
        FailureCause::StoppedResponding if stacks.is_some() => {
            "stopped answering its watchdog for 20 seconds of activity and was ended; its call stacks were read first"
        }
        FailureCause::StoppedResponding => {
            "stopped answering its watchdog for 20 seconds of activity and was ended"
        }
        FailureCause::InternalError => "Rust panic",
        FailureCause::NoReason => "ended abnormally without a recorded cause",
        _ => "native exception",
    };
    let exit = exit_status_text(status);
    crate::failure_report::SelfReport {
        plain: PlainFailure { part: FailedPart::Background, cause, activity: None },
        exit: Some(exit),
        failure,
        cause: "",
        // This helper's own log tells nothing of the coordinator.
        with_log: false,
        sections: stacks
            .map(|stacks| vec![("Call stacks when it was ended".to_owned(), stacks)])
            .unwrap_or_default(),
    }
    .markdown(words)
}

#[cfg(test)]
mod tests {
    use super::*;
    use sugarsubstitute_contracts::installation::UNRESPONSIVE_EXIT_STATUS;

    fn shown(exit: Option<HostExit>) -> Option<(String, String)> {
        shown_with(exit, None)
    }

    fn shown_with(exit: Option<HostExit>, stacks: Option<String>) -> Option<(String, String)> {
        shown_in(exit, stacks, "en")
    }

    fn shown_in(
        exit: Option<HostExit>,
        stacks: Option<String>,
        locale: &str,
    ) -> Option<(String, String)> {
        let mut seen = None;
        let mut remembered = false;
        present(
            exit,
            stacks,
            None,
            locale,
            || remembered = true,
            |_, _, summary, details| {
                seen = Some((summary.to_owned(), details.to_string()));
                Ok::<(), fmt::Error>(())
            },
        );
        // A death is marked as shown exactly when it is shown, so it is not reported again.
        assert_eq!(remembered, seen.is_some());
        seen
    }

    /// Each way the coordinator can die is reported with the plain sentence its exit status names,
    /// and the status with its meaning.
    #[test]
    fn a_coordinator_that_died_is_reported_with_what_happened() {
        let copy = messages("en").report;
        for (status, cause, exit) in [
            (0xC000_00FD, FailureCause::StackOverflow, "0xC00000FD (stack overflow)"),
            (0xC000_0409, FailureCause::FailFast, "0xC0000409 (fail-fast"),
            (PANIC_STATUS, FailureCause::InternalError, "101 (Rust panic)"),
            (UNRESPONSIVE_EXIT_STATUS, FailureCause::StoppedResponding, "0x53535744 (ended by"),
        ] {
            let (summary, details) = shown(Some(HostExit::Ended(status))).unwrap_or_default();
            assert_eq!(summary, copy.title);
            let plain = PlainFailure { part: FailedPart::Background, cause, activity: None };
            assert!(
                details.starts_with(&format!(
                    "## {}\n\n**{}**\n",
                    copy.title,
                    plain.sentence(copy)
                )),
                "{details}"
            );
            assert!(details.contains(&format!("| Exit status | {exit}")), "{details}");
        }
    }

    /// A coordinator the watchdog ended carries the call stacks read just before, collapsed in
    /// their own section, and says they were read.
    #[test]
    fn a_coordinator_ended_by_the_watchdog_carries_its_call_stacks() {
        let stacks =
            "thread 7\n  sugarsubstitute!sugarsubstitute::production::entry_runner::drive\n";
        let (_, details) =
            shown_with(Some(HostExit::Ended(UNRESPONSIVE_EXIT_STATUS)), Some(stacks.to_owned()))
                .unwrap_or_default();
        assert!(
            details.contains(
                "<details><summary>Call stacks when it was ended</summary>\n\n```text\nthread 7\n"
            ),
            "{details}"
        );
        assert!(details.contains("its call stacks were read first"), "{details}");
    }

    /// The report speaks the session's language: its title and plain sentence come from that
    /// locale's copy.
    #[test]
    fn a_coordinator_death_is_reported_in_the_sessions_language() {
        let copy = messages("ja").report;
        let (summary, details) =
            shown_in(Some(HostExit::Ended(0xC000_00FD)), None, "ja").unwrap_or_default();
        assert_eq!(summary, copy.title);
        assert_ne!(copy.title, messages("en").report.title);
        let plain = PlainFailure {
            part: FailedPart::Background,
            cause: FailureCause::StackOverflow,
            activity: None,
        };
        assert!(
            details.starts_with(&format!("## {}\n\n**{}**\n", copy.title, plain.sentence(copy))),
            "{details}"
        );
    }

    /// A coordinator that panicked and left its own report has that report shown as it left it.
    #[test]
    fn a_report_the_coordinator_left_is_shown_as_it_left_it() {
        let left = "## SugarSubstitute closed unexpectedly\n\n**…hit an internal error.**\n";
        let mut seen = None;
        present(
            Some(HostExit::Ended(PANIC_STATUS)),
            None,
            Some(left.to_owned()),
            "en",
            || {},
            |_, _, _, details| {
                seen = Some(details.to_string());
                Ok::<(), fmt::Error>(())
            },
        );
        assert_eq!(seen.as_deref(), Some(left));
    }

    /// A coordinator that finished, or that was ended from outside, did not die: nothing is shown.
    #[test]
    fn a_finished_or_outside_ended_coordinator_is_not_reported() {
        for exit in
            [None, Some(HostExit::Finished), Some(HostExit::Ended(1)), Some(HostExit::Ended(0))]
        {
            assert_eq!(shown(exit), None, "{exit:?}");
        }
    }
}
