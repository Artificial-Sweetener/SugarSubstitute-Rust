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
    installation::{BadTrial, HostExit},
    localization::{Messages, messages},
};

/// Exit status of a Rust process that panicked.
const PANIC_STATUS: u32 = 101;

/// Show the report for a coordinator that died, on the main thread once the helper's own pump has
/// ended. A failure to show it is logged: nothing is left to report it to.
pub(super) fn present<E: fmt::Display>(
    exit: Option<HostExit>,
    show: impl FnOnce(&'static Messages, &str, &str, fmt::Arguments<'_>) -> Result<(), E>,
) {
    let Some(exit @ HostExit::Ended(status)) = exit else { return };
    let Some(ending) = exit.abnormal_end() else { return };
    // The helper carries no language selection; it uses the canonical copy, as the launcher's
    // own failure report does.
    let copy = messages("en");
    let why = match ending {
        BadTrial::Unresponsive => copy.report.why_unresponsive,
        _ if status == PANIC_STATUS => copy.report.why_internal,
        _ => copy.report.why_crashed,
    };
    tracing::error!(
        operation = "coordinator_died",
        status = %format_args!("0x{status:08X}"),
        "The coordinator this helper watched died; the user is told"
    );
    if let Err(cause) = show(
        copy,
        crate::APPLICATION_NAME,
        copy.report.title,
        format_args!("{why}\n{}: 0x{status:08X}", copy.report.exit_code),
    ) {
        tracing::error!(
            operation = "coordinator_death_presentation",
            cause = %cause,
            "The report of the coordinator's death could not be shown"
        );
    }
}

#[cfg(test)]
mod tests {
    use super::*;
    use sugarsubstitute_contracts::installation::UNRESPONSIVE_EXIT_STATUS;

    fn shown(exit: Option<HostExit>) -> Option<(String, String)> {
        let mut seen = None;
        present(exit, |_, _, summary, details| {
            seen = Some((summary.to_owned(), details.to_string()));
            Ok::<(), fmt::Error>(())
        });
        seen
    }

    /// Each way the coordinator can die is reported with its plain sentence and its status.
    #[test]
    fn a_coordinator_that_died_is_reported_with_what_happened() {
        let copy = messages("en").report;
        for (status, why) in [
            (0xC000_00FD, copy.why_crashed),
            (0xC000_0409, copy.why_crashed),
            (PANIC_STATUS, copy.why_internal),
            (UNRESPONSIVE_EXIT_STATUS, copy.why_unresponsive),
        ] {
            let (summary, details) = shown(Some(HostExit::Ended(status))).unwrap_or_default();
            assert_eq!(summary, copy.title);
            assert!(details.starts_with(why), "{details}");
            assert!(details.contains(&format!("0x{status:08X}")), "{details}");
        }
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
