// SPDX-License-Identifier: AGPL-3.0-or-later
// Copyright (C) 2026 Artificial Sweetener and contributors
//! Report a failed application entry after its original cleanup lifetime.
use super::entry_runner::EntryActivation;
use std::error::Error;
use sugarsubstitute_contracts::{
    incident::{FailedPart, FailureActivity, FailureCause, PlainFailure},
    localization::incident::ReportMessages,
};

/// Present only this user-facing Root's failed lifetime, retaining its exact original error.
/// A lifetime whose window had opened is reported through `show_running`, as the application
/// closing unexpectedly; every earlier failure is a startup failure through `show`.
pub(super) fn report_failure<C: EntryActivation + 'static, E: Error + 'static>(
    cause: Box<dyn Error>,
    show: impl FnOnce(
        &'static sugarsubstitute_contracts::localization::Messages,
        &str,
        &str,
        std::fmt::Arguments<'_>,
    ) -> Result<(), E>,
    show_running: impl FnOnce(
        &'static sugarsubstitute_contracts::localization::Messages,
        &str,
        &str,
        std::fmt::Arguments<'_>,
    ) -> Result<(), E>,
) -> Box<dyn Error> {
    if let Some((installation, owner)) =
        super::entry_runner::find_panic(cause.as_ref()).and_then(|panic| panic.witness())
    {
        // The witness shows this report once this process ends: it knows only the exit status.
        let copy = super::entry_runner::presentation::locale::<C>(cause.as_ref());
        let running = super::entry_runner::presentation::window_opened::<C>(cause.as_ref());
        let report = failure_report(cause.as_ref(), running, copy.report);
        match sugarsubstitute_supervision::coordinator_report::leave(installation, owner, &report) {
            Ok(()) => tracing::error!(operation="application_panic_witnessed",
                cause_chain=%crate::diagnostics::CauseChain(cause.as_ref()),
                "The coordinator panicked; its custody witness shows its report once this process ends"),
            Err(unwritten) => tracing::error!(operation="application_panic_report_unwritten",
                cause=%unwritten,
                cause_chain=%crate::diagnostics::CauseChain(cause.as_ref()),
                "The coordinator panicked; its report could not be left for its custody witness"),
        }
        return cause;
    }
    if super::entry_runner::is_normal_shutdown_failure::<C>(cause.as_ref()) {
        tracing::error!(operation="application_shutdown_failed",
            cause_chain=%crate::diagnostics::CauseChain(cause.as_ref()),
            "User-requested shutdown finished with retained cleanup errors");
        return cause;
    }
    let copy = super::entry_runner::presentation::locale::<C>(cause.as_ref());
    let in_use =
        sugarsubstitute_supervision::profiles::ProfileInUse::in_error_chain(cause.as_ref());
    let running = !in_use && super::entry_runner::presentation::window_opened::<C>(cause.as_ref());
    let details = super::entry_runner::FailureDisplay(cause.as_ref());
    let shown = if in_use {
        // Another window already holds this profile: the dialog says so, with nothing to report.
        show(
            copy,
            sugarsubstitute::APPLICATION_NAME,
            copy.profile_in_use,
            format_args!("{details:?}"),
        )
    } else {
        let report = failure_report(cause.as_ref(), running, copy.report);
        if running {
            show_running(
                copy,
                sugarsubstitute::APPLICATION_NAME,
                copy.report.title,
                format_args!("{report}"),
            )
        } else {
            show(
                copy,
                sugarsubstitute::APPLICATION_NAME,
                copy.report.startup_failed,
                format_args!("{report}"),
            )
        }
    };
    if let Err(secondary) = shown {
        tracing::error!(operation="application_failure_presentation",running,
            primary=%crate::diagnostics::CauseChain(cause.as_ref()),
            secondary=%crate::diagnostics::CauseChain(&secondary),
            "The application failed and the native failure report could not be shown");
        return crate::failure_details::retain_presentation(cause, secondary);
    }
    cause
}

/// The report of the coordinator's own failed lifetime: a panic, a failure after its window had
/// opened, or a start that did not finish, with its cause chain and the lines it logged leading
/// up to it.
fn failure_report(cause: &(dyn Error + 'static), running: bool, words: &ReportMessages) -> String {
    let why = if super::entry_runner::find_panic(cause).is_some() {
        FailureCause::InternalError
    } else if watchdog_lost(cause) {
        FailureCause::WatchdogLost
    } else if running {
        FailureCause::ReportedError
    } else {
        FailureCause::FailedStart
    };
    let chain = format!("{:#?}", super::entry_runner::FailureDisplay(cause));
    // A panic names where it happened and the call stack that led there.
    let panic = super::entry_runner::find_panic(cause).and_then(|_| crate::panic_record::last());
    crate::failure_report::SelfReport {
        plain: PlainFailure {
            part: FailedPart::Background,
            cause: why,
            activity: (!running).then_some(FailureActivity::Starting),
        },
        exit: None,
        // The root cause: where a panic happened, otherwise the deepest link of the chain.
        failure: panic.as_ref().map_or_else(|| root_cause(&chain), |panic| panic.failure.as_str()),
        cause: &chain,
        with_log: true,
        sections: panic
            .as_ref()
            .filter(|panic| !panic.frames.is_empty())
            .map(|panic| vec![("Panic call stack".to_owned(), panic.frames.join("\n"))])
            .unwrap_or_default(),
    }
    .markdown(words)
}

/// Whether the coordinator ended because its custody helper, the watchdog that outlives it,
/// exited: the coordinator cannot keep running unwatched, so it closes.
fn watchdog_lost(cause: &(dyn Error + 'static)) -> bool {
    let mut next = Some(cause);
    while let Some(current) = next {
        if current
            .downcast_ref::<sugarsubstitute_supervision::RegistryError>()
            .is_some_and(sugarsubstitute_supervision::RegistryError::custody_helper_exited)
        {
            return true;
        }
        next = current.source();
    }
    false
}

/// The deepest link of a cause chain written one link per line.
fn root_cause(chain: &str) -> &str {
    let last = chain.lines().last().unwrap_or_default();
    last.strip_prefix("caused by: ").unwrap_or(last)
}
