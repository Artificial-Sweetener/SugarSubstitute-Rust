// SPDX-License-Identifier: AGPL-3.0-or-later
// Copyright (C) 2026 Artificial Sweetener and contributors
//! Protect actual native subscription admission independently of frontend script diagnostics.

use super::*;
use std::error::Error;
use sugarsubstitute_contracts::execution::MemoryRelease;
use windows::Win32::System::Com::CoTaskMemAlloc;

struct Release;
impl MemoryRelease for Release {
    fn release(&self, _: u64) {}
}

/// A text as a native getter returns it: NUL-terminated and owned by its receiver.
fn native(text: &str) -> NativeString {
    let units: Vec<u16> = text.encode_utf16().chain([0]).collect();
    // SAFETY: The allocation holds every copied unit and is freed by the returned owner.
    unsafe {
        let memory = CoTaskMemAlloc(units.len() * size_of::<u16>()).cast::<u16>();
        assert!(!memory.is_null(), "native text allocation");
        memory.copy_from_nonoverlapping(units.as_ptr(), units.len());
        NativeString(PWSTR(memory))
    }
}

/// Everything the browser reports about a page with embedded frames whose addresses, names and
/// console lines are longer than the queue's storage.
#[test]
fn no_text_of_the_page_can_close_the_application() -> Result<(), Box<dyn Error>> {
    let lease = MemoryLease::new(4 * 1024 * 1024, Box::new(Release));
    let events = Events::new(&lease, || {})?;
    let long = "\u{4e16}".repeat(crate::main_events::PAYLOAD_BYTES);
    for (method, report) in [
        (
            "Page.frameNavigated",
            serde_json::json!({"frame":{"id":"child","parentId":"root",
            "loaderId":"loader","name":long,"url":format!("data:text/html,{long}")}}),
        ),
        ("Page.frameDetached", serde_json::json!({"frameId":"child","reason":long})),
        (
            "Runtime.executionContextCreated",
            serde_json::json!({"context":{"id":8,"origin":"://",
            "name":long,"auxData":{"frameId":"child","isDefault":true}}}),
        ),
        (
            "Runtime.executionContextDestroyed",
            serde_json::json!({"executionContextId":8,"executionContextUniqueId":long}),
        ),
        (
            "Runtime.consoleAPICalled",
            serde_json::json!({"type":"log","executionContextId":7,
            "args":[{"type":"string","value":long}]}),
        ),
        (
            "Runtime.bindingCalled",
            serde_json::json!({"name":"other","payload":long,"executionContextId":7}),
        ),
    ] {
        let (_, source) =
            SOURCES.into_iter().find(|(name, _)| *name == method).ok_or("Unknown report")?;
        source.record(&events, &native(&report.to_string()));
        assert!(events.take_failure().is_none(), "{method}");
        assert!(events.accepting(), "{method}");
        while events.consume(|observation| {
            serde_json::from_str::<serde_json::Value>(observation.payload)
                .map(|_| ())
                .map_err(|cause| DesktopError::new("read_page_report", cause))
        })? {}
    }
    Ok(())
}

#[test]
fn native_subscription_inventory_cannot_route_unowned_runtime_exceptions_into_readiness()
-> Result<(), Box<dyn Error>> {
    let lease = MemoryLease::new(4 * 1024 * 1024, Box::new(Release));
    let events = Events::new(&lease, || {})?;
    let unowned = "Runtime.exceptionThrown";
    for payload in [
        r#"{"timestamp":1,"exceptionDetails":{"exceptionId":1,"text":"unhandled frontend diagnostic","lineNumber":0,"columnNumber":0,"executionContextId":7}}"#,
        r#"{"timestamp":1,"exceptionDetails":{"exceptionId":2,"text":"another extension diagnostic","lineNumber":0,"columnNumber":0,"executionContextId":99}}"#,
    ] {
        for (method, source) in SOURCES {
            if method == unowned {
                source.record(&events, &native(payload));
            }
        }
        assert_eq!(events.remaining(), 0);
        assert!(!events.consume(|_| Err(DesktopError::message(
            "test_subscription",
            "Unexpected unowned exception admission"
        )))?);
    }
    assert_eq!(SOURCES.len(), 7);
    for (index, (method, _)) in SOURCES.into_iter().enumerate() {
        assert!(!SOURCES[..index].iter().any(|(prior, _)| *prior == method));
    }
    assert_eq!(events.remaining(), 0);
    assert!(SOURCES.iter().any(
        |(method, source)| *method == "Runtime.consoleAPICalled" && *source == Source::Console
    ));
    assert!(SOURCES.iter().any(|(method, source)| *method == "Runtime.executionContextDestroyed"
        && *source == Source::Report(Kind::ContextDestroyed)));
    assert!(SOURCES.iter().any(|(method, source)| *method == "Runtime.executionContextsCleared"
        && *source == Source::Report(Kind::ContextsCleared)));
    Ok(())
}
