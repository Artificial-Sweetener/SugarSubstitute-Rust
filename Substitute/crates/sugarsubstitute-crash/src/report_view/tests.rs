// SPDX-License-Identifier: AGPL-3.0-or-later
// Copyright (C) 2026 Artificial Sweetener and contributors
//! Prove the report says what happened plainly and carries what a developer needs.
use super::*;
use crate::incident::{FailureLog, FailureRuntime, HostFailureCategory};
use std::sync::{
    Arc,
    atomic::{AtomicU64, Ordering},
};
use sugarsubstitute_contracts::{
    diagnostics::Scrubber, execution::MemoryRelease, lifecycle::*, localization::LOCALES,
};
struct Release(Arc<AtomicU64>);
impl MemoryRelease for Release {
    fn release(&self, bytes: u64) {
        self.0.fetch_add(bytes, Ordering::SeqCst);
    }
}
fn lease(bytes: u64) -> (MemoryLease, Arc<AtomicU64>) {
    let released = Arc::new(AtomicU64::new(0));
    (MemoryLease::new(bytes, Box::new(Release(released.clone()))), released)
}
fn summary() -> Result<IncidentSummary, Box<dyn Error>> {
    summary_with(
        ExitAttribution::Desktop { kind: DesktopExitKind::Unexpected, status: 0 },
        FailureEvidence::Unexplained,
    )
}
fn summary_with(
    exit: ExitAttribution,
    failure: FailureEvidence,
) -> Result<IncidentSummary, Box<dyn Error>> {
    let owner = CoordinatorKey {
        namespace: NamespaceId::new([1; 32]),
        epoch: CoordinatorEpoch::new([2; 16])?,
    };
    // A coordinator's exit belongs to its own incident; a window's to the window's.
    let key = IncidentKey::new(match exit {
        ExitAttribution::Supervisor { .. } => IncidentSubject::Supervisor(owner),
        _ => IncidentSubject::Desktop(RunKey {
            owner,
            instance: InstanceId::new(1)?,
            generation: RunGeneration::new(1)?,
        }),
    });
    let seed = IncidentSeed::new(
        key,
        IncidentRevision::new(1)?,
        BuildIdentity::new("release_1")?,
        IncidentUtc::from_unix_seconds(100)?,
        IncidentStage::Startup,
    )?;
    Ok(IncidentSummary::new(
        seed,
        IncidentRevision::new(2)?,
        SummaryFacts::new(
            RetentionFacts::new(IncidentUtc::from_unix_seconds(1_795_812_761)?, None)?,
            exit,
            failure,
            CaptureEvidence::Unavailable(CaptureAbsence::Missing),
            PayloadDisposition::Unavailable,
            ReportDisposition::new(0, None)?,
            SymbolOutcome::NotRequested,
        ),
    )?)
}
fn binding(summary: &IncidentSummary) -> Result<ReportBinding, IncidentError> {
    Ok(ReportBinding::new(summary.seed().key(), summary.revision(), ReportSessionId::new(1)?))
}
fn ledger(summary: &IncidentSummary) -> Result<SummaryEvictions, IncidentError> {
    SummaryEvictions::new(summary.seed().key().subject().coordinator().namespace, 0, 0, 0, None)
}
fn view(
    summary: &IncidentSummary,
    evidence: ReportEvidence<'_>,
    locale: &str,
) -> Result<ReportView, Box<dyn Error>> {
    let (lease, _) = lease(1_000_000);
    Ok(ReportView::format(
        summary,
        binding(summary)?,
        ledger(summary)?,
        evidence,
        locale,
        &lease,
        false,
        None,
    )?)
}
fn log(text: &str) -> FailureLog {
    FailureLog::new(
        text,
        3,
        FailureRuntime { version: "0.11.1".into(), windows: "10.0.26200".into() },
        &Scrubber::new(None),
    )
}

/// The report opens with the heading and the plain sentence in the reader's language, then a
/// table of facts; it carries no internal bookkeeping and never claims a report it is itself.
#[test]
fn the_report_opens_with_a_plain_sentence_then_the_facts() -> Result<(), Box<dyn Error>> {
    for locale in LOCALES {
        let words = locale.report;
        let report = view(&summary()?, ReportEvidence::default(), locale.id)?;
        let lines: Vec<&str> = report.text().lines().collect();
        assert_eq!(lines[0], format!("## {}", words.title));
        assert_eq!(
            lines[2],
            format!(
                "**{}**",
                PlainFailure {
                    part: FailedPart::Window,
                    cause: FailureCause::NoReason,
                    activity: None
                }
                .sentence(words)
            )
        );
        for row in
            ["| What failed | The window process |", "| When | 2026-11-27 ", "| Exit status | 0 |"]
        {
            assert!(report.text().contains(row), "{}: {row}\n{}", locale.id, report.text());
        }
        for gone in ["Revision", "Evicted", "Redacted diagnostics", "report was saved"] {
            assert!(!report.text().contains(gone), "{gone}");
        }
        assert!(!report.text().contains(['\0', '\r']));
        assert!(report.text().ends_with('\n'));
    }
    Ok(())
}

/// A failure an earlier run left behind is headed as having happened the last time the
/// application ran, and its sentence says when, in every language; the facts are unchanged.
#[test]
fn an_earlier_runs_report_says_it_happened_the_last_time_it_ran() -> Result<(), Box<dyn Error>> {
    use sugarsubstitute_contracts::localization::incident::{LocalDateTime, occurred_phrase};
    let time = PreviousRunTime {
        occurred: LocalDateTime { year: 2026, month: 11, day: 28, hour: 15, minute: 12 },
        now: LocalDateTime { year: 2026, month: 11, day: 28, hour: 16, minute: 0 },
    };
    let summary = summary()?;
    for locale in LOCALES {
        let words = locale.report;
        let (lease, _) = lease(1_000_000);
        let report = ReportView::format(
            &summary,
            binding(&summary)?,
            ledger(&summary)?,
            ReportEvidence::default(),
            locale.id,
            &lease,
            false,
            Some(time),
        )?;
        let current = view(&summary, ReportEvidence::default(), locale.id)?;
        let lines: Vec<&str> = report.text().lines().collect();
        assert_eq!(lines[0], format!("## {}", words.previous_title));
        let when = occurred_phrase(words, time.occurred, time.now);
        let plain = PlainFailure {
            part: FailedPart::Window,
            cause: FailureCause::NoReason,
            activity: None,
        };
        assert_eq!(lines[2], format!("**{}**", plain.past_sentence(words, &when)));
        let facts = |text: &str| text.lines().skip(3).collect::<Vec<_>>().join("\n");
        assert_eq!(facts(report.text()), facts(current.text()), "{}", locale.id);
    }
    let (english_lease, _) = lease(1_000_000);
    let english = ReportView::format(
        &summary,
        binding(&summary)?,
        ledger(&summary)?,
        ReportEvidence::default(),
        "en",
        &english_lease,
        false,
        Some(time),
    )?;
    assert!(english.text().starts_with(
        "## SugarSubstitute closed unexpectedly the last time it ran\n\n**The SugarSubstitute window stopped without leaving a reason today at 3:12 PM.**\n"
    ));
    Ok(())
}

/// A native crash is named for its exception, with the code a developer searches for.
#[test]
fn a_native_crash_is_named_for_its_exception() -> Result<(), Box<dyn Error>> {
    let crashed = summary_with(
        ExitAttribution::Desktop { kind: DesktopExitKind::Unexpected, status: 0xC000_00FD },
        FailureEvidence::Unexplained,
    )?;
    let report = view(&crashed, ReportEvidence::default(), "en")?;
    assert!(
        report.text().contains("**The SugarSubstitute window ran out of stack space.**"),
        "{}",
        report.text()
    );
    assert!(report.text().contains("| Exit status | 0xC00000FD (stack overflow) |"));
    // A native crash whose symbols were never read never claims there was no native crash.
    assert!(report.text().contains("| Failing frame | not resolved |"), "{}", report.text());
    let plain = view(&summary()?, ReportEvidence::default(), "en")?;
    assert!(plain.text().contains("| Failing frame | not resolved (no native crash) |"));
    // An exception no record explains is still named in the failure row.
    let aborted = summary_with(
        ExitAttribution::Desktop { kind: DesktopExitKind::Unexpected, status: 0xC000_0409 },
        FailureEvidence::Unexplained,
    )?;
    let report = view(&aborted, ReportEvidence::default(), "en")?;
    assert!(
        report.text().contains(
            "| Failure | ended with exception 0xC0000409 (fail-fast: stack buffer overrun or abort) |"
        ),
        "{}",
        report.text()
    );
    let watchdog = summary_with(
        ExitAttribution::Supervisor { status: 0x5353_5744 },
        FailureEvidence::Unexplained,
    )?;
    let report = view(&watchdog, ReportEvidence::default(), "en")?;
    assert!(report.text().contains("stopped responding and was closed"), "{}", report.text());
    Ok(())
}

/// What the failing process reported and logged becomes the sentence's activity, the failure
/// row, a collapsed cause section with its chain one link per line and a collapsed log, with the
/// run's versions.
#[test]
fn the_reported_error_and_the_log_explain_the_failure() -> Result<(), Box<dyn Error>> {
    let fact =
        HostFailureFact::new("poll_frame", "None", HostFailureCategory::Opaque, None, None, 1, 1)?;
    let log = log(
        "INFO start\nERROR sugarsubstitute::startup: The running application failed and closes operation=\"application_frame_failed\" cause_chain=Workspace checkpoint rejected: Stale; caused by: checkpoint 7 is older than 9\n",
    );
    let report = view(
        &summary()?,
        ReportEvidence { host_failure: Some(&fact), log: Some(&log), stacks: None, runtime: None },
        "en",
    )?;
    let text = report.text();
    assert!(text.contains(
        "**The SugarSubstitute window ran into an error it could not recover from while drawing the window.**"
    ), "{text}");
    // An unknown observation and an uncategorized error add nothing to the row.
    assert!(text.contains("| Failure | error reported in `poll_frame` |"), "{text}");
    assert!(text.contains("| Version | 0.11.1 (build release_1) |"));
    assert!(text.contains("| Windows | 10.0.26200 |"));
    assert!(text.contains("<details><summary>Cause</summary>"));
    // The cause chain reads one link per line beneath its record.
    assert!(text.contains(
        "operation=\"application_frame_failed\"\n    Workspace checkpoint rejected: Stale\n    caused by: checkpoint 7 is older than 9\n"
    ), "{text}");
    assert!(!text.contains("host_failure_v1"), "{text}");
    assert!(
        text.contains("<details><summary>Log: the last 2 lines (3 older lines not kept)</summary>")
    );
    assert!(text.contains("```text\nINFO start\n"), "{text}");
    Ok(())
}

/// The cause section holds what the failed window logged; the coordinator noticing it go is a
/// consequence, kept in the log section only.
#[test]
fn the_cause_is_what_the_failed_process_logged() -> Result<(), Box<dyn Error>> {
    let log = log(
        "2026-11-28T14:05:08.1Z [window] ERROR w: lifetime ended operation=\"application_startup\" cause_chain=poll_frame failed\n\
         2026-11-28T14:05:08.8Z [coordinator] ERROR c: Actual parent transition rejected operation=\"parent_lifecycle_transition_failed\"\n",
    );
    let report = view(
        &summary()?,
        ReportEvidence { host_failure: None, log: Some(&log), stacks: None, runtime: None },
        "en",
    )?;
    let text = report.text();
    let cause = text
        .split("<details><summary>Cause</summary>")
        .nth(1)
        .and_then(|rest| rest.split("</details>").next())
        .ok_or("cause section absent")?;
    assert!(cause.contains("poll_frame failed"), "{text}");
    assert!(!cause.contains("parent_lifecycle_transition_failed"), "{text}");
    assert!(text.contains("parent_lifecycle_transition_failed"), "the log keeps it: {text}");
    let window = crate::incident::FailureLog::WINDOW;
    assert!(crate::incident::FailureLog::written_by(
        "2026-11-28T00:00:00Z [window] INFO x",
        window
    ));
    assert!(!crate::incident::FailureLog::written_by("[coordinator] INFO x", window));
    assert!(crate::incident::FailureLog::written_by("INFO untagged", window));
    Ok(())
}

/// Every thread's call stack is a collapsed section; when the report must shrink, it keeps the
/// crashing thread at its top and gives up its last lines.
#[test]
fn every_threads_stack_is_shown_crashing_thread_first() -> Result<(), Box<dyn Error>> {
    let mut stacks = String::from("thread 9 (crashed)\n   0  sugarsubstitute.exe!app::poll+0x2f\n");
    for id in 0..2000 {
        stacks.push_str(&format!("thread {id}\n   0  ntdll.dll!NtWaitForSingleObject+0x14\n"));
    }
    let line = format!("INFO w: {}\n", "x".repeat(300));
    let log = log(&line.repeat(20));
    let report = view(
        &summary()?,
        ReportEvidence {
            host_failure: None,
            log: Some(&log),
            stacks: Some(&stacks),
            runtime: None,
        },
        "en",
    )?;
    let text = report.text();
    assert!(text.len() <= super::document::BODY_BYTES, "{}", text.len());
    let section = text
        .split("<details><summary>Call stacks of every thread</summary>")
        .nth(1)
        .ok_or("stacks section absent")?;
    assert!(section.trim_start().starts_with("```text\nthread 9 (crashed)\n"), "{section}");
    assert!(section.contains("later lines left out so the report fits a GitHub issue]"));
    let none = view(&summary()?, ReportEvidence::default(), "en")?;
    assert!(!none.text().contains("Call stacks of every thread"));
    Ok(())
}

/// Without a recorded fact, the failure row names the root cause of the newest error the log
/// records, never "no recorded cause" while the log holds one.
#[test]
fn a_logged_error_names_the_failure_when_nothing_else_does() -> Result<(), Box<dyn Error>> {
    let log = log(
        "ERROR sugarsubstitute: lifetime ended operation=\"application_startup\" cause_chain=Lifetime failed; caused by: poll_frame: Workspace checkpoint rejected\n",
    );
    let report = view(
        &summary()?,
        ReportEvidence { host_failure: None, log: Some(&log), stacks: None, runtime: None },
        "en",
    )?;
    assert!(
        report.text().contains("| Failure | error: poll_frame: Workspace checkpoint rejected |"),
        "{}",
        report.text()
    );
    Ok(())
}

/// However long the log, the report fits a GitHub issue body: the longest section gives up its
/// oldest lines and says how many.
#[test]
fn a_report_always_fits_a_github_issue() -> Result<(), Box<dyn Error>> {
    let line = format!("INFO w: {}\n", "x".repeat(300));
    let log = log(&line.repeat(400));
    let report = view(
        &summary()?,
        ReportEvidence { host_failure: None, log: Some(&log), stacks: None, runtime: None },
        "en",
    )?;
    assert!(report.text().len() <= super::document::BODY_BYTES, "{}", report.text().len());
    assert!(report.text().contains("earlier lines left out so the report fits a GitHub issue]"));
    assert!(report.text().contains("| What failed |"));
    Ok(())
}

/// A window that had begun to close before it failed is said to have failed while closing; one
/// that failed and then closed is not.
#[test]
fn a_failure_after_the_close_began_happened_while_closing() -> Result<(), Box<dyn Error>> {
    let panicked = summary_with(
        ExitAttribution::Desktop { kind: DesktopExitKind::Unexpected, status: 101 },
        FailureEvidence::RustPanic,
    )?;
    let begun =
        "INFO w: The window begins its close operation=\"startup_close_begins\" reason=Close\n";
    let failed = "ERROR w: This process panicked operation=\"process_panicked\" file=\"a.rs\" line=1 panic=x\n";
    let closing = log(&format!("{begun}{failed}"));
    let report = view(
        &panicked,
        ReportEvidence { host_failure: None, log: Some(&closing), stacks: None, runtime: None },
        "en",
    )?;
    assert!(report.text().contains("hit an internal error while closing."), "{}", report.text());
    let after = log(&format!("{failed}{begun}"));
    let report = view(
        &panicked,
        ReportEvidence { host_failure: None, log: Some(&after), stacks: None, runtime: None },
        "en",
    )?;
    assert!(!report.text().contains("while closing"), "{}", report.text());
    Ok(())
}

/// A panic's message and source location reach the failure row from its record in the log.
#[test]
fn a_panic_reports_its_message_and_location() -> Result<(), Box<dyn Error>> {
    let log = log(
        "ERROR sugarsubstitute::panic_record: This process panicked operation=\"process_panicked\" file=\"crates\\\\x\\\\canvas.rs\" line=42 panic=index out of bounds\nERROR sugarsubstitute::panic_record: Panic call stack frame operation=\"process_panicked_frame\" index=0 at=sugarsubstitute::canvas::draw at .\\crates\\x\\canvas.rs:42\n",
    );
    let panicked = summary_with(
        ExitAttribution::Desktop { kind: DesktopExitKind::Unexpected, status: 101 },
        FailureEvidence::RustPanic,
    )?;
    let report = view(
        &panicked,
        ReportEvidence { host_failure: None, log: Some(&log), stacks: None, runtime: None },
        "en",
    )?;
    assert!(
        report
            .text()
            .contains("| Failure | Rust panic at crates\\x\\canvas.rs:42: index out of bounds |"),
        "{}",
        report.text()
    );
    assert!(
        report.text().contains("hit an internal error while drawing the canvas."),
        "{}",
        report.text()
    );
    assert!(
        report.text().contains(
            "<details><summary>Panic call stack</summary>\n\n```text\nsugarsubstitute::canvas::draw at .\\crates\\x\\canvas.rs:42\n```"
        ),
        "{}",
        report.text()
    );
    Ok(())
}

/// A log that holds a code fence cannot close the section that shows it.
#[test]
fn a_log_holding_a_fence_cannot_close_its_section() -> Result<(), Box<dyn Error>> {
    let log = log("before\n```\nafter\n");
    let report = view(
        &summary()?,
        ReportEvidence { host_failure: None, log: Some(&log), stacks: None, runtime: None },
        "en",
    )?;
    assert!(report.text().contains("````text\nbefore\n```\nafter\n````"), "{}", report.text());
    Ok(())
}

#[test]
fn utc_dates_are_civil_dates() {
    assert_eq!(markdown::utc_for_tests(0), "1970-01-01 00:00:00 UTC");
    assert_eq!(markdown::utc_for_tests(1_795_812_761), "2026-11-27 20:52:41 UTC");
    assert_eq!(markdown::utc_for_tests(951_782_400), "2000-02-29 00:00:00 UTC");
}

#[test]
fn exact_namespace_and_revision_reject_before_credit() -> Result<(), Box<dyn Error>> {
    let s = summary()?;
    let (lease, _) = lease(ReportView::MAX_BYTES as u64 + ReportView::TRANSFER_HEADER_BYTES);
    let wrong =
        ReportBinding::new(s.seed().key(), IncidentRevision::new(3)?, ReportSessionId::new(1)?);
    assert!(matches!(
        ReportView::format(
            &s,
            wrong,
            ledger(&s)?,
            ReportEvidence::default(),
            "en",
            &lease,
            false,
            None
        ),
        Err(ReportViewError::Identity)
    ));
    let wrong_ledger = SummaryEvictions::new(NamespaceId::new([2; 32]), 0, 0, 0, None)?;
    assert!(matches!(
        ReportView::format(
            &s,
            binding(&s)?,
            wrong_ledger,
            ReportEvidence::default(),
            "en",
            &lease,
            false,
            None
        ),
        Err(ReportViewError::Identity)
    ));
    let claim = lease.claim(lease.bytes())?;
    drop(claim);
    Ok(())
}
#[test]
fn transferred_text_keeps_one_credit_until_actual_allocation_drop() -> Result<(), Box<dyn Error>> {
    let s = summary()?;
    let bytes = ReportView::MAX_BYTES as u64 + ReportView::TRANSFER_HEADER_BYTES;
    let (lease, released) = lease(bytes);
    let view = ReportView::format(
        &s,
        binding(&s)?,
        ledger(&s)?,
        ReportEvidence::default(),
        "en",
        &lease,
        false,
        None,
    )?;
    assert!(lease.claim(1).is_err());
    let (_, text, claim) = view.into_parts();
    drop(lease);
    assert_eq!(released.load(Ordering::SeqCst), 0);
    assert!(text.capacity() <= ReportView::MAX_BYTES);
    drop(text);
    drop(claim);
    assert_eq!(released.load(Ordering::SeqCst), bytes);
    Ok(())
}
#[test]
fn bounded_writer_preserves_unicode_and_explicit_omission_inside_ceiling()
-> Result<(), Box<dyn Error>> {
    let mut writer = Writer::new(24, "[omitted]")?;
    writer.bytes("中文中文中文中文中文".as_bytes());
    writer.bytes(b"ignored after omission\n");
    let text = writer.finish();
    assert!(text.len() <= 24);
    assert!(text.capacity() <= 24);
    assert!(text.ends_with("[omitted]\n"));
    assert!(std::str::from_utf8(text.as_bytes()).is_ok());
    assert!(Writer::new(3, "marker").is_err());
    Ok(())
}

mod degraded;

mod capture_only;

mod runtime;
