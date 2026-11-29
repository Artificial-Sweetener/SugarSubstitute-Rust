// SPDX-License-Identifier: AGPL-3.0-or-later
// Copyright (C) 2026 Artificial Sweetener and contributors
//! Lay out one failure's report as GitHub-flavored Markdown.
//!
//! The heading and the plain sentence are in the reader's language. The facts, the cause and
//! the log below them are for whoever fixes the failure: English labels, exact values, and every
//! long part collapsed behind its own `<details>` so an issue stays short until opened.
use super::{
    PreviousRunTime, ReportEvidence, Writer,
    document::{FailureDocument, exit_status_text, log_section},
};
use crate::incident::HostFailureCategory;
use sugarsubstitute_contracts::{
    incident::*,
    installation::{UNRESPONSIVE_EXIT_STATUS, is_fault_status},
    lifecycle::DesktopExitKind,
    localization::incident::{ReportMessages, occurred_phrase},
    startup::StartupFailureCode,
};

/// Exit status of a Rust process that panicked.
const PANIC_STATUS: u32 = 101;
/// Most lines the cause section shows.
const CAUSE_LINES: usize = 40;

pub(super) fn write(
    w: &mut Writer,
    summary: &IncidentSummary,
    evidence: ReportEvidence<'_>,
    labels: &ReportMessages,
    root_capture_degraded: bool,
    previous_run: Option<PreviousRunTime>,
) {
    let document = FailureDocument {
        previous_run: previous_run.map(|time| occurred_phrase(labels, time.occurred, time.now)),
        ..document(summary, evidence, labels, root_capture_degraded)
    };
    w.bytes(document.markdown(labels).as_bytes());
}

/// The report of one committed incident, from its summary and the evidence kept with it.
fn document(
    summary: &IncidentSummary,
    evidence: ReportEvidence<'_>,
    labels: &ReportMessages,
    root_capture_degraded: bool,
) -> FailureDocument {
    let facts = summary.facts();
    let runtime = evidence.log.map(crate::incident::FailureLog::runtime).or(evidence.runtime);
    let mut sections = vec![
        ("Cause".to_owned(), cause_lines(evidence, summary.seed().key().subject())),
        ("Panic call stack".to_owned(), panic_stack(evidence)),
        (
            super::document::STACKS_SECTION.to_owned(),
            evidence.stacks.unwrap_or_default().to_owned(),
        ),
    ];
    sections.extend(evidence.log.and_then(|log| log_section(log.text(), log.dropped())));
    FailureDocument {
        plain: plain(summary, evidence),
        previous_run: None,
        note: root_capture_degraded.then(|| labels.recovery_capture_degraded.to_owned()),
        occurred_unix: Some(facts.retention().occurred().unix_seconds()),
        version: runtime.map_or_else(|| "unknown".to_owned(), |runtime| runtime.version.clone()),
        build: Some(summary.seed().build().as_str().to_owned()),
        windows: runtime.map(|runtime| runtime.windows.clone()).unwrap_or_default(),
        exit: Some(exit_status(facts.exit())),
        failure: failure(facts.failure(), facts.exit(), evidence),
        failing_frame: Some(failing_frame(facts.symbols(), native_crash(facts))),
        dump: Some(dump(facts.capture())),
        sections,
    }
}

/// Decide which part failed, what went wrong and what it was doing from every fact kept.
pub(super) fn plain(summary: &IncidentSummary, evidence: ReportEvidence<'_>) -> PlainFailure {
    let facts = summary.facts();
    let part = match summary.seed().key().subject() {
        IncidentSubject::Supervisor(_) => FailedPart::Background,
        IncidentSubject::Desktop(_) => FailedPart::Window,
    };
    let status = match facts.exit() {
        ExitAttribution::Desktop { status, .. } | ExitAttribution::Supervisor { status } => {
            u32::try_from(status).ok()
        }
        ExitAttribution::CaptureOnly => None,
    };
    let failed_start = matches!(
        facts.exit(),
        ExitAttribution::Desktop { kind: DesktopExitKind::StartupFailed, .. }
    );
    let panicked = evidence.log.is_some_and(|log| panic_line(log.text()).is_some());
    let cause = match facts.failure() {
        FailureEvidence::NativeFault { code, .. } => {
            FailureCause::from_exception(code).unwrap_or(FailureCause::UnhandledException)
        }
        FailureEvidence::RustPanic => FailureCause::InternalError,
        FailureEvidence::Abort => FailureCause::FailFast,
        FailureEvidence::Startup(_) => FailureCause::FailedStart,
        FailureEvidence::Unexplained => match status {
            Some(UNRESPONSIVE_EXIT_STATUS) => FailureCause::StoppedResponding,
            Some(code) if is_fault_status(code) => {
                FailureCause::from_exception(code).unwrap_or(FailureCause::UnhandledException)
            }
            Some(PANIC_STATUS) => FailureCause::InternalError,
            _ if panicked => FailureCause::InternalError,
            _ if failed_start => FailureCause::FailedStart,
            _ if evidence.host_failure.is_some() => FailureCause::ReportedError,
            _ => FailureCause::NoReason,
        },
    };
    let module = match facts.symbols() {
        SymbolOutcome::Resolved(frame) => Some(frame.release().module().as_str()),
        SymbolOutcome::Unresolved(outcome) => {
            outcome.raw_frame().map(|frame| frame.module().as_str())
        }
        SymbolOutcome::NotRequested => None,
    };
    let activity = module
        .and_then(FailureActivity::from_module)
        .or_else(|| {
            evidence
                .log
                .is_some_and(|log| closing_before_failure(log.text()))
                .then_some(FailureActivity::Closing)
        })
        .or_else(|| {
            evidence.host_failure.and_then(|fact| FailureActivity::from_operation(fact.operation()))
        })
        .or_else(|| {
            let line = evidence.log.and_then(|log| panic_line(log.text()))?;
            line.contains("canvas").then_some(FailureActivity::DrawingCanvas)
        });
    PlainFailure { part, cause, activity }
}

fn exit_status(exit: ExitAttribution) -> String {
    match exit {
        ExitAttribution::Desktop { status, .. } | ExitAttribution::Supervisor { status } => {
            u32::try_from(status).map_or_else(|_| status.to_string(), exit_status_text)
        }
        ExitAttribution::CaptureOnly => "not observed".to_owned(),
    }
}

fn failure(
    evidence_kind: FailureEvidence,
    exit: ExitAttribution,
    evidence: ReportEvidence<'_>,
) -> String {
    match evidence_kind {
        FailureEvidence::NativeFault { code, address } => {
            let name = exception_name(code).map_or(String::new(), |name| format!(", {name}"));
            format!("native exception 0x{code:08X} at 0x{address:x}{name}")
        }
        FailureEvidence::RustPanic => panic_summary(evidence),
        FailureEvidence::Abort => "abort".to_owned(),
        FailureEvidence::Startup(code) => format!("startup failed: {}", startup_reason(code)),
        FailureEvidence::Unexplained => match evidence.host_failure {
            Some(fact) => {
                // Only what the record knows: an unknown observation or an uncategorized error
                // says nothing.
                let mut known = Vec::new();
                if fact.observation() != "None" {
                    known.push(format!("observed `{}`", fact.observation()));
                }
                if fact.category() != HostFailureCategory::Opaque {
                    let category = format!("{:?}", fact.category());
                    // A detail that only repeats its category adds nothing.
                    match fact.detail().filter(|detail| *detail != category) {
                        Some(detail) => known.push(format!("{category} {detail}")),
                        None => known.push(category),
                    }
                }
                if let Some(code) = fact.native_code() {
                    known.push(format!("code 0x{:08X}", code.cast_unsigned()));
                }
                let mut text = format!("error reported in `{}`", fact.operation());
                if !known.is_empty() {
                    text.push_str(&format!(" ({})", known.join(", ")));
                }
                text
            }
            None if evidence.log.is_some_and(|log| panic_line(log.text()).is_some()) => {
                panic_summary(evidence)
            }
            None => match (evidence.log.and_then(|log| last_error(log.text())), exit) {
                (Some(error), _) => format!("error: {error}"),
                // The exception the process ended with; the memory dump row says whether it was
                // captured (a fail-fast ends the process before any handler runs).
                (
                    None,
                    ExitAttribution::Desktop { status, .. }
                    | ExitAttribution::Supervisor { status },
                ) if u32::try_from(status).is_ok_and(is_fault_status) => format!(
                    "ended with exception {}",
                    exit_status_text(u32::try_from(status).unwrap_or_default())
                ),
                _ => "no recorded cause".to_owned(),
            },
        },
    }
}

/// The panic's message and source location, from its record in the log.
fn panic_summary(evidence: ReportEvidence<'_>) -> String {
    let Some(line) = evidence.log.and_then(|log| panic_line(log.text())) else {
        return "Rust panic".to_owned();
    };
    let field = |name: &str| {
        line.split_once(name).map(|(_, rest)| {
            rest.split(' ').next().unwrap_or("").trim_matches('"').replace("\\\\", "\\")
        })
    };
    let message = line.split_once(" panic=").map_or("", |(_, rest)| rest.trim());
    match (field("file="), field("line=")) {
        (Some(file), Some(at)) => format!("Rust panic at {file}:{at}: {message}"),
        _ => format!("Rust panic: {message}"),
    }
}

/// The panic's call stack, one frame per line, from the frame records its hook wrote.
fn panic_stack(evidence: ReportEvidence<'_>) -> String {
    let Some(log) = evidence.log else { return String::new() };
    log.text()
        .lines()
        .filter(|line| line.contains("operation=\"process_panicked_frame\""))
        .filter_map(|line| line.split_once(" at=").map(|(_, frame)| frame.trim()))
        .collect::<Vec<_>>()
        .join("\n")
}

/// Whether the window had begun to close before anything failed: its close record comes before
/// the first failure record in the log.
fn closing_before_failure(log: &str) -> bool {
    let close = log.lines().position(|line| line.contains("operation=\"startup_close_begins\""));
    let failure = log.lines().position(|line| {
        ["process_panicked", "desktop_failure_transition", "main_failure_transition"]
            .iter()
            .any(|operation| line.contains(&format!("operation=\"{operation}\"")))
            || line.contains(" cause_chain=")
    });
    matches!((close, failure), (Some(close), Some(failure)) if close < failure)
}

/// The root cause of the newest error the log records with a cause chain: its deepest link.
fn last_error(log: &str) -> Option<&str> {
    let (_, chain) = log.lines().rev().find_map(|line| line.split_once(" cause_chain="))?;
    chain.split("; caused by: ").last().map(str::trim).filter(|error| !error.is_empty())
}

fn panic_line(log: &str) -> Option<&str> {
    log.lines().rev().find(|line| line.contains("operation=\"process_panicked\""))
}

/// Whether the process ended in a native crash: its exception was recorded, a dump was taken or
/// it exited with a fault status.
fn native_crash(facts: &SummaryFacts) -> bool {
    let status = match facts.exit() {
        ExitAttribution::Desktop { status, .. } | ExitAttribution::Supervisor { status } => {
            u32::try_from(status).ok()
        }
        ExitAttribution::CaptureOnly => None,
    };
    matches!(facts.failure(), FailureEvidence::NativeFault { .. })
        || matches!(facts.capture(), CaptureEvidence::Finished(_))
        || status.is_some_and(is_fault_status)
}

fn failing_frame(symbols: &SymbolOutcome, native: bool) -> String {
    match symbols {
        SymbolOutcome::Resolved(frame) => {
            let mut text = format!(
                "`{}+0x{:x}` `{}`",
                frame.release().module().as_str(),
                frame.module_offset(),
                frame.symbol().as_str()
            );
            if let Some(source) = frame.source() {
                text.push_str(&format!(" ({}:{})", source.file().as_str(), source.line()));
            }
            text
        }
        SymbolOutcome::Unresolved(outcome) => {
            let reason = symbol_reason(outcome.failure());
            match outcome.raw_frame() {
                Some(frame) => format!(
                    "`{}+0x{:x}` at 0x{:x} (not resolved: {reason})",
                    frame.module().as_str(),
                    frame.module_offset(),
                    frame.address()
                ),
                None => format!("not resolved: {reason}"),
            }
        }
        // No result was recorded: for a native crash its symbols could not be read.
        SymbolOutcome::NotRequested if native => "not resolved".to_owned(),
        SymbolOutcome::NotRequested => "not resolved (no native crash)".to_owned(),
    }
}

fn dump(capture: CaptureEvidence) -> String {
    match capture {
        CaptureEvidence::Finished(_) => "captured".to_owned(),
        CaptureEvidence::Awaiting => "pending".to_owned(),
        CaptureEvidence::Unavailable(reason) => format!(
            "not captured: {}",
            match reason {
                CaptureAbsence::HandlerUnavailable => "the capture handler was not running",
                CaptureAbsence::HandlerLost => "the capture handler was lost",
                CaptureAbsence::Missing => "no crash was captured (the process ended without one)",
                CaptureAbsence::Busy => "the capture handler was busy",
                CaptureAbsence::DeadlineElapsed => "the capture did not finish in time",
                CaptureAbsence::WrongIdentity => "the capture belonged to another process",
                CaptureAbsence::Corrupt => "the capture was corrupt",
                CaptureAbsence::Oversized => "the capture was too large",
            }
        ),
    }
}

/// The lines that say why: the panic record and every error the failed process logged, newest
/// last, each cause chain written one link per line beneath its record. What the other process
/// logged in reply, such as the coordinator seeing its window go, is a consequence and stays in
/// the log section.
fn cause_lines(evidence: ReportEvidence<'_>, subject: IncidentSubject) -> String {
    let Some(log) = evidence.log else { return String::new() };
    let failed = match subject {
        IncidentSubject::Desktop(_) => crate::incident::FailureLog::WINDOW,
        IncidentSubject::Supervisor(_) => crate::incident::FailureLog::COORDINATOR,
    };
    let mut found: Vec<&str> = log
        .text()
        .lines()
        .filter(|line| {
            // The panic's frames have their own section.
            crate::incident::FailureLog::written_by(line, failed)
                && !line.contains("operation=\"process_panicked_frame\"")
                && (line.contains(" ERROR ")
                    || line.contains("cause_chain=")
                    || line.contains("operation=\"process_panicked\""))
        })
        .collect();
    let skip = found.len().saturating_sub(CAUSE_LINES);
    let mut lines = Vec::new();
    for line in found.drain(skip..) {
        match line.split_once(" cause_chain=") {
            Some((record, chain)) => {
                lines.push(record.to_owned());
                let mut links = chain.trim().split("; caused by: ");
                if let Some(first) = links.next() {
                    lines.push(format!("    {first}"));
                }
                lines.extend(links.map(|link| format!("    caused by: {link}")));
            }
            None => lines.push(line.to_owned()),
        }
    }
    lines.join("\n")
}

fn startup_reason(code: StartupFailureCode) -> &'static str {
    match code {
        StartupFailureCode::ConnectionPreparation => "the connection could not be prepared",
        StartupFailureCode::ConnectionUnavailable => "the connection was unavailable",
        StartupFailureCode::BackendUnreachable => "ComfyUI could not be reached",
        StartupFailureCode::FrontendMismatch => "the ComfyUI frontend did not match",
        StartupFailureCode::SugarCubesMissing => "SugarCubes is not installed in ComfyUI",
        StartupFailureCode::ProcessExited => "a process exited during startup",
        StartupFailureCode::TimedOut => "startup did not finish in time",
        StartupFailureCode::Presentation => "the window could not be shown",
    }
}

fn symbol_reason(reason: SymbolFailure) -> &'static str {
    match reason {
        SymbolFailure::MissingDump => "no dump",
        SymbolFailure::CorruptDump => "the dump is corrupt",
        SymbolFailure::MissingSymbols => "release symbols are missing",
        SymbolFailure::WrongRelease => "the symbols belong to another release",
        SymbolFailure::UnknownModule => "the faulting module is unknown",
        SymbolFailure::UnresolvedAddress => "the address did not resolve",
        SymbolFailure::DeadlineElapsed => "resolution did not finish in time",
        SymbolFailure::HelperFailed => "the symbol helper failed",
    }
}

#[cfg(test)]
pub(super) fn utc_for_tests(seconds: u64) -> String {
    super::document::utc(seconds)
}
