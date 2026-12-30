// SPDX-License-Identifier: AGPL-3.0-or-later
// Copyright (C) 2026 Artificial Sweetener and contributors
//! Tell ComfyUI's two lines about the required extension from everything else a page logs.

use super::*;
use serde_json::{Value, json};
use std::error::Error;

fn metadata() -> Value {
    let frames: Vec<_> = (0..48)
        .map(|index| {
            json!({"functionName":"frontend callback", "scriptId":"9",
                "url":"http://127.0.0.1:8188/assets/ui.js", "lineNumber":index, "columnNumber":0})
        })
        .collect();
    let mut stack = json!({"callFrames": frames});
    for _ in 0..18 {
        stack = json!({"description":"async continuation", "callFrames":[], "parent":stack});
    }
    stack
}

/// One call as the browser reports it, written by script context 7.
fn call(level: &str, arguments: Value) -> Result<Option<ConsoleReport>, serde_json::Error> {
    let call = json!({"type":level, "executionContextId":7, "timestamp":12.0, "args":arguments,
        "stackTrace":metadata()});
    read(call.to_string().encode_utf16())
}

const LINES: [(&str, &str, StartFailure); 2] = [
    ("error", SETUP_FAILED, StartFailure::SetupFailed),
    ("warning", DISABLED, StartFailure::Disabled),
];

/// Node packs log whole workflows, pictures and lists; none of it may count or be too long.
#[test]
fn a_page_may_log_anything_of_any_length() -> Result<(), Box<dyn Error>> {
    let long = "x".repeat(1024 * 1024);
    let deep = (0..100).fold(json!(1), |inner, _| json!([inner]));
    for (level, arguments) in [
        ("log", json!([])),
        ("log", json!([{"type":"string","value":long}])),
        ("info", json!([{"type":"string","value":"\u{4e16}\u{754c}\u{1f642}".repeat(20_000)}])),
        ("debug", json!([{"type":"string","value":"custom node\0with embedded NUL"}])),
        ("table", json!(vec![json!({"type":"number","value":1,"description":"1"}); 20_000])),
        ("dir", json!([{"type":"object","value":{"nested":deep,"x":[1,true,null]}}])),
        (
            "log",
            json!([{"type":"undefined"}, {"type":"bigint","unserializableValue":"1n"},
            {"type":"symbol","description":"Symbol(x)"}, {"type":"function","objectId":"f.1"}]),
        ),
        ("somethingNew", json!([{"type":"somethingNew"}])),
        ("error", json!([{"type":"string","value":format!("{SETUP_FAILED}\0other")}])),
        ("error", json!([{"type":"string","value":format!("{SETUP_FAILED}{long}")}])),
        ("warning", json!([{"type":"string","value":format!("{DISABLED} more")}])),
    ] {
        assert_eq!(call(level, arguments)?, None, "{level}");
    }
    let half =
        r#"{"type":"log","executionContextId":7,"args":[{"type":"string","value":"\ud800"}]}"#;
    assert_eq!(read(half.encode_utf16())?, None);
    Ok(())
}

#[test]
fn comfyuis_own_lines_are_found_beside_anything_else() -> Result<(), Box<dyn Error>> {
    for (level, line, failure) in LINES {
        let found = Some(ConsoleReport { context: 7, failure });
        assert_eq!(call(level, json!([{"type":"string","value":line}]))?, found);
        let crowded = json!([
            {"type":"string","value":"x".repeat(1024 * 1024)},
            {"type":"object","value":{"error":{"stack":"x".repeat(100_000)}}},
            {"value":line,"type":"string"},
            {"type":"number","value":1},
        ]);
        assert_eq!(call(level, crowded)?, found);
    }
    let escaped = r#"{"args":[{"type":"string","value":"Extension SugarCubes\u002eUI is disabled."}],"executionContextId":9,"type":"warning"}"#;
    assert_eq!(
        read(escaped.encode_utf16())?,
        Some(ConsoleReport { context: 9, failure: StartFailure::Disabled })
    );
    Ok(())
}

#[test]
fn the_same_words_count_only_as_comfyuis_own_line() -> Result<(), Box<dyn Error>> {
    for (level, line, _) in LINES {
        for other in ["log", "debug", if level == "error" { "warning" } else { "error" }] {
            assert_eq!(call(other, json!([{"type":"string","value":line}]))?, None);
        }
        let described = json!([{"type":"object","description":line,"value":{"message":line}}]);
        assert_eq!(call(level, described)?, None);
        assert_eq!(call(level, json!([{"type":"number","value":line}]))?, None);
    }
    Ok(())
}

#[test]
fn a_call_that_is_not_the_browsers_json_is_reported_and_never_a_failure_of_the_page() {
    for call in [
        "",
        "not json",
        r#"{"type":"log","args":[]}"#,
        r#"{"type":"log","executionContextId":"7","args":[]}"#,
        r#"{"type":"log","executionContextId":7,"args":{}}"#,
        r#"{"type":"log","executionContextId":7,"args":[],"stackTrace":{"callFrames":[invalid]}}"#,
        r#"{"type":"log","executionContextId":7,"args":[]} trailing"#,
        r#"{"type":"log","executionContextId":7,"executionContextId":8,"args":[]}"#,
    ] {
        assert!(read(call.encode_utf16()).is_err(), "{call}");
    }
}
