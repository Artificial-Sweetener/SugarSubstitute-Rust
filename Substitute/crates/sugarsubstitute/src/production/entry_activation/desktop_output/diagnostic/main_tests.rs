// SPDX-License-Identifier: AGPL-3.0-or-later
// Copyright (C) 2026 Artificial Sweetener and contributors
//! Qualify compact closed producer facts and actual bounded receiving scratch behavior.
use super::super::{Diagnostic, Observation};
use super::*;
use sugarsubstitute_contracts::transcript::OutputStream;

const LINE: &str = "operation=\"main_failure_transition\" failed_operation=\"decode_main_observation\" launch=1 navigation=1 observation=Frame code=JsonData";

#[test]
fn authenticated_main_failure_becomes_bounded_incident_evidence()
-> Result<(), Box<dyn std::error::Error>> {
    let line = LINE
        .replace("decode_main_observation", "main_frontend_effect")
        .replace("JsonData", "Io(Io)");
    let failure = parse(line.as_bytes()).ok_or("Closed failure missing")?;
    let fact = failure.incident_fact()?;
    let text = fact.to_string();
    assert!(text.contains("operation=main_frontend_effect"));
    assert!(text.contains("category=Io detail=Io"));
    assert_eq!(sugarsubstitute_crash::incident::HostFailureFact::decode(text.as_bytes())?, fact);
    Ok(())
}

/// A desktop process that panics writes one record; the coordinator observes it once, however
/// often the line arrives, and keeps nothing of its text.
#[test]
fn a_desktop_panic_record_is_observed_once() {
    let line = "ERROR sugarsubstitute::panic_record: A thread of this process panicked \
                operation=\"process_panicked\" thread=\"main\" file=\"a.rs\" line=3 \
                message=index out of bounds\r\n";
    let mut owner = Diagnostic::new();
    let mut seen = Vec::new();
    for sequence in 1..=2 {
        owner.feed(OutputStream::Stderr, sequence, false, false, line.as_bytes(), |value| {
            seen.push(value)
        });
    }
    assert_eq!(seen, vec![Observation::Panicked]);
}

#[test]
fn native_canvas_and_composition_failures_accept_only_exact_operations_and_closed_codes() {
    for (operation, code, expected) in [
        ("commit_canvas_frame", "Hresult(-2147467259)", Code::Hresult(-2147467259)),
        ("canvas_upload", "Io(Other)", Code::Io("Other")),
        ("canvas_reply_queue", "Opaque", Code::Opaque),
        ("commit_browser_visual", "Hresult(-2147023170)", Code::Hresult(-2147023170)),
        // The window's own surface failing while the application runs.
        ("poll_frame", "Opaque", Code::Opaque),
        ("request_frame", "Io(Other)", Code::Io("Other")),
        ("set_content_visibility", "Opaque", Code::Opaque),
    ] {
        let line = LINE.replace("decode_main_observation", operation).replace("JsonData", code);
        let parsed = parse(line.as_bytes());
        assert_eq!(parsed.map(|failure| failure.operation), Some(operation));
        assert_eq!(parsed.map(|failure| failure.code), Some(expected));

        let transcript =
            format!("WARN sugarsubstitute_desktop::contract::failure_diagnostic: {line}\r\n");
        let mut owner = Diagnostic::new();
        let mut seen = Vec::new();
        owner.feed(OutputStream::Stderr, 1, false, false, transcript.as_bytes(), |value| {
            seen.push(value)
        });
        assert_eq!(
            seen,
            vec![Observation::MainFailure(MainFailure {
                launch: 1,
                navigation: 1,
                operation,
                observation: "Frame",
                code: expected,
                timeout: None,
            })]
        );
    }

    for bad in [
        LINE.replace("decode_main_observation", "commit_canvas_frame_retry"),
        LINE.replace("decode_main_observation", "canvas_upload/private"),
        LINE.replace("decode_main_observation", "canvas_reply_queue_retry"),
        LINE.replace("decode_main_observation", "create_composition"),
        LINE.replace("decode_main_observation", "commit_browser_visualized"),
        format!(
            "{} native_message=PRIVATE",
            LINE.replace("decode_main_observation", "commit_canvas_frame")
        ),
        LINE.replace("decode_main_observation", "canvas_upload")
            .replace("JsonData", "Io(Other(PRIVATE))"),
    ] {
        assert!(parse(bad.as_bytes()).is_none());
    }
}

#[test]
fn main_grammar_rejects_unknown_extensions_noncanonical_identities_and_native_codes() {
    for operation in OPERATIONS.iter().filter(|operation| **operation != "frontend_budget_expired")
    {
        for observation in OBSERVATIONS {
            let line = LINE
                .replace("decode_main_observation", operation)
                .replace("observation=Frame", &format!("observation={observation}"));
            let actual = parse(line.as_bytes());
            assert_eq!(actual.map(|value| value.operation), Some(*operation));
            assert_eq!(actual.map(|value| value.observation), Some(*observation));
        }
    }
    for token in [
        "Hresult(-2147483648)",
        "Hresult(2147483647)",
        "Os(233)",
        "Io(TimedOut)",
        "Readiness(ContextLost)",
        "JsonIo",
        "JsonSyntax",
        "JsonData",
        "JsonEof",
        "Opaque",
    ] {
        assert!(parse(LINE.replace("JsonData", token).as_bytes()).is_some());
    }
    for bad in [
        LINE.replace("decode_main_observation", "PRIVATE"),
        LINE.replace("observation=Frame", "observation=Unknown"),
        LINE.replace("observation=Frame", "observation=Exception"),
        LINE.replace("launch=1", "launch=0"),
        LINE.replace("launch=1", "launch=01"),
        LINE.replace("launch=1", "launch=18446744073709551616"),
        LINE.replace("navigation=1", "navigation=-1"),
        LINE.replace("JsonData", "Hresult(2147483648)"),
        LINE.replace("JsonData", "Os(-0)"),
        LINE.replace("JsonData", "Os(+1)"),
        LINE.replace("JsonData", "Readiness(PRIVATE)"),
        LINE.replace("JsonData", "Io(PRIVATE)"),
        LINE.replace("JsonData", "JsonData(PRIVATE)"),
        format!("{LINE} launch=2"),
        format!("{LINE} cause=PRIVATE"),
        format!("operation=\"other\" {LINE}"),
    ] {
        assert!(parse(bad.as_bytes()).is_none(), "Unexpected accepted malformed closed grammar");
    }
    assert!(parse(format!("{}{LINE}", "x".repeat(513)).as_bytes()).is_none());
}

#[test]
fn main_oversize_gap_eof_and_stdout_cannot_stitch_or_publish_private_suffixes() {
    let mut owner = Diagnostic::new();
    let mut seen = Vec::new();
    owner.feed(OutputStream::Stdout, 1, false, false, format!("{LINE}\n").as_bytes(), |value| {
        seen.push(value)
    });
    let bad = format!("{}{LINE}\n", "x".repeat(513));
    owner.feed(OutputStream::Stderr, 1, false, false, bad.as_bytes(), |value| seen.push(value));
    let split = LINE.len() / 2;
    owner.feed(OutputStream::Stderr, 2, false, false, &LINE.as_bytes()[..split], |value| {
        seen.push(value)
    });
    owner.feed(
        OutputStream::Stderr,
        4,
        true,
        false,
        format!("{}\n", &LINE[split..]).as_bytes(),
        |value| seen.push(value),
    );
    owner.feed(OutputStream::Stderr, 5, false, true, LINE.as_bytes(), |value| seen.push(value));
    assert!(seen.is_empty());
    owner.feed(OutputStream::Stderr, 6, false, false, &LINE.as_bytes()[..split], |value| {
        seen.push(value)
    });
    owner.feed(
        OutputStream::Stderr,
        7,
        false,
        false,
        format!("{}\r\n", &LINE[split..]).as_bytes(),
        |value| seen.push(value),
    );
    owner.feed(OutputStream::Stderr, 8, false, false, format!("{LINE}\n").as_bytes(), |value| {
        seen.push(value)
    });
    assert_eq!(
        seen,
        vec![Observation::MainFailure(MainFailure {
            launch: 1,
            navigation: 1,
            operation: "decode_main_observation",
            observation: "Frame",
            code: Code::JsonData,
            timeout: None,
        })]
    );
}

#[test]
fn main_and_generic_failures_both_survive_saturated_progress_in_either_order() {
    for main_first in [false, true] {
        let mut owner = Diagnostic::new();
        let mut seen = Vec::new();
        for sequence in 1..=80 {
            let line = format!(
                "operation=\"child_preparation_transition\" channel_phase=Authenticated channel_terminal=None capture_input=Transferred capture_admitted=true capture=false registered=false configuration=false original_failure=None capture_failure=None failure_retained={}\n",
                sequence % 2 == 0
            );
            owner.feed(OutputStream::Stderr, sequence, false, false, line.as_bytes(), |value| {
                seen.push(value)
            });
        }
        assert_eq!(seen.len(), 30);
        let generic = "operation=\"desktop_failure_transition\" boundary=PollFrame kind=Other";
        for (index, line) in
            if main_first { [LINE, generic] } else { [generic, LINE] }.into_iter().enumerate()
        {
            owner.feed(
                OutputStream::Stderr,
                81 + index as u64,
                false,
                false,
                format!("{line}\n").as_bytes(),
                |value| seen.push(value),
            );
        }
        assert_eq!(seen.len(), 32);
        assert!(seen.iter().any(|value| matches!(value, Observation::MainFailure(_))));
        assert!(seen.iter().any(|value| matches!(value, Observation::Failure(_))));
        assert_eq!(
            owner.bytes.len(),
            sugarsubstitute_contracts::diagnostics::DIAGNOSTIC_EVENT_BYTES
        );
    }
}

#[test]
fn frontend_timeout_exact_bounded_grammar_rejects_foreign_wait_operation_and_duplicate_fields() {
    let line = "operation=\"main_failure_transition\" failed_operation=\"frontend_budget_expired\" launch=18446744073709551615 navigation=18446744073709551615 observation=None code=Io(TimedOut) wait=Barrier probe_operation=18446744073709551615";
    assert!(line.len() < 512);
    let parsed = parse(line.as_bytes()).and_then(|failure| failure.timeout);
    assert_eq!(parsed, Some(Timeout { wait: "Barrier", operation: Some(u64::MAX) }));
    for wait in WAITS {
        let operation = if matches!(*wait, "Probe" | "Barrier") { "1" } else { "None" };
        let current = line.replace("wait=Barrier", &format!("wait={wait}")).replace(
            "probe_operation=18446744073709551615",
            &format!("probe_operation={operation}"),
        );
        assert!(parse(current.as_bytes()).is_some());
    }
    for bad in [
        line.replace("wait=Barrier", "wait=PRIVATE"),
        line.replace("probe_operation=18446744073709551615", "probe_operation=0"),
        line.replace("probe_operation=18446744073709551615", "probe_operation=None"),
        line.replace("wait=Barrier", "wait=Ready"),
        line.replace("code=Io(TimedOut)", "code=Opaque"),
        line.replace("observation=None", "observation=Probe"),
        format!("{line} wait=Barrier"),
        format!("{line} private=payload"),
    ] {
        assert!(parse(bad.as_bytes()).is_none());
    }
    let mut owner = Diagnostic::new();
    let mut seen = Vec::new();
    let duplicate = format!(
        "{line}
{line}
"
    );
    owner.feed(OutputStream::Stderr, 1, false, false, duplicate.as_bytes(), |value| {
        seen.push(value)
    });
    assert_eq!(seen.len(), 1);
}
