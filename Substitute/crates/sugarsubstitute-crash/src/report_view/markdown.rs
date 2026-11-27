// SPDX-License-Identifier: AGPL-3.0-or-later
// Copyright (C) 2026 Artificial Sweetener and contributors
//! Lay out one failure's report as GitHub-flavored Markdown.
//!
//! The heading and the plain sentence are in the reader's language. The facts, the cause and
//! the log below them are for whoever fixes the failure: English labels, exact values, and every
//! long part collapsed behind its own `<details>` so an issue stays short until opened.
use super::{
    ReportEvidence, Writer,
    document::{FailureDocument, exit_status_text, log_section},
};
use sugarsubstitute_contracts::{
    incident::*,
    installation::{UNRESPONSIVE_EXIT_STATUS, is_fault_status},
    lifecycle::DesktopExitKind,
    localization::incident::ReportMessages,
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
) {
    w.bytes(document(summary, evidence, labels, root_capture_degraded).markdown(labels).as_bytes());
}

/// The report of one committed incident, from its summary and the evidence kept with it.
fn document(
    summary: &IncidentSummary,
    evidence: ReportEvidence<'_>,
    labels: &ReportMessages,
    root_capture_degraded: bool,
) -> FailureDocument {
    let facts = summary.facts();
    let runtime = evidence.log.map(crate::incident::FailureLog::runtime);
    let mut sections = vec![
        ("Cause".to_owned(), cause_lines(evidence)),
        ("Panic call stack".to_owned(), panic_stack(evidence)),
    ];
    sections.extend(evidence.log.and_then(|log| log_section(log.text(), log.dropped())));
    FailureDocument {
        plain: plain(summary, evidence),
        note: root_capture_degraded.then(|| labels.recovery_capture_degraded.to_owned()),
        occurred_unix: Some(facts.retention().occurred().unix_seconds()),
        version: runtime.map_or_else(|| "unknown".to_owned(), |runtime| runtime.version.clone()),
        build: Some(summary.seed().build().as_str().to_owned()),
        windows: runtime.map(|runtime| runtime.windows.clone()).unwrap_or_default(),
        exit: Some(exit_status(facts.exit())),
        failure: failure(facts.failure(), evidence),
        failing_frame: Some(failing_frame(facts.symbols())),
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
            evidence.host_failure.and_then(|fact| FailureActivity::from_operation(fact.operation()))
        })
        .or_else(|| {
            let line = evidence.log.and_then(|log| panic_line(log.text()))?;
            line.contains("canvas").then_some(FailureActivity::DrawingCanvas)
        })
        .or((cause == FailureCause::FailedStart).then_some(FailureActivity::Starting));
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

fn failure(evidence_kind: FailureEvidence, evidence: ReportEvidence<'_>) -> String {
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
                let mut text = format!(
                    "reported error in `{}` (observed `{}`, {:?}",
                    fact.operation(),
                    fact.observation(),
                    fact.category()
                );
                if let Some(detail) = fact.detail() {
                    text.push_str(&format!(" {detail}"));
                }
                if let Some(code) = fact.native_code() {
                    text.push_str(&format!(", code 0x{:08X}", code.cast_unsigned()));
                }
                text.push(')');
                text
            }
            None if evidence.log.is_some_and(|log| panic_line(log.text()).is_some()) => {
                panic_summary(evidence)
            }
            None => "no recorded cause".to_owned(),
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
    let message = line.split_once("message=").map_or("", |(_, rest)| rest.trim());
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

fn panic_line(log: &str) -> Option<&str> {
    log.lines().rev().find(|line| line.contains("operation=\"process_panicked\""))
}

fn failing_frame(symbols: &SymbolOutcome) -> String {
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

/// The lines that say why: the reported error, the panic record and every error and cause
/// chain the log holds, newest last.
fn cause_lines(evidence: ReportEvidence<'_>) -> String {
    let mut lines: Vec<String> = Vec::new();
    if let Some(fact) = evidence.host_failure {
        lines.push(fact.to_string().trim_end().to_owned());
    }
    if let Some(log) = evidence.log {
        let mut found: Vec<&str> = log
            .text()
            .lines()
            .filter(|line| {
                line.contains(" ERROR ")
                    || line.contains("cause_chain=")
                    || line.contains("operation=\"process_panicked\"")
            })
            .collect();
        let skip = found.len().saturating_sub(CAUSE_LINES);
        lines.extend(found.drain(skip..).map(str::to_owned));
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
