// SPDX-License-Identifier: AGPL-3.0-or-later
// Copyright (C) 2026 Artificial Sweetener and contributors
//! Record a Rust panic where it happens, in every process of the application.
//!
//! A panic unwinds its thread and, on the main thread, ends the process. Without a record the
//! end is indistinguishable from any other unexplained one. Each process installs one hook that
//! writes a single line naming the source location, then lets the previous hook run,
//! so unwinding and the exit status stay as they are. The coordinator recognizes that line in
//! its desktop's output and reports the end as a panic.
use std::panic::PanicHookInfo;

/// Operation name of the one line a panicking process writes.
pub(crate) const OPERATION: &str = "process_panicked";

/// Install the record before any application work. Call once per process.
pub(crate) fn install() {
    let previous = std::panic::take_hook();
    std::panic::set_hook(Box::new(move |info| {
        record(info);
        previous(info);
    }));
}

/// Write where the panic happened. The message is bounded: it is authored text of this
/// application or its dependencies, kept short so a report stays readable.
fn record(info: &PanicHookInfo<'_>) {
    let location = info.location();
    let message = info
        .payload()
        .downcast_ref::<&'static str>()
        .copied()
        .or_else(|| info.payload().downcast_ref::<String>().map(String::as_str))
        .unwrap_or("");
    let message: String = message.chars().take(240).collect();
    tracing::error!(
        operation = OPERATION,
        file = location.map_or("unknown", std::panic::Location::file),
        line = location.map_or(0, std::panic::Location::line),
        message = %message,
        "This process panicked"
    );
}

/// Whether one line of a process's diagnostic output is its panic record. Only the marker is
/// read; nothing of the line is retained.
#[cfg_attr(not(all(windows, feature = "windows-native-host")), allow(dead_code))]
pub(crate) fn names_panic(bytes: &[u8]) -> bool {
    let Ok(line) = std::str::from_utf8(bytes) else {
        return false;
    };
    line.split_once("operation=\"process_panicked\" ")
        .is_some_and(|(prefix, _)| !prefix.contains("operation="))
}

#[cfg(test)]
mod tests {
    use super::names_panic;

    #[test]
    fn only_a_line_whose_own_operation_is_the_panic_record_names_a_panic() {
        let line = "2026-11-27T00:00:00Z ERROR sugarsubstitute::panic_record: This process \
                    panicked operation=\"process_panicked\" file=\"a.rs\" \
                    line=3 message=index out of bounds";
        assert!(names_panic(line.as_bytes()));
        // Another record that merely quotes the name is not a panic.
        let quoted = "WARN x: operation=\"other\" detail=operation=\"process_panicked\" y";
        assert!(!names_panic(quoted.as_bytes()));
        assert!(!names_panic(b"operation=\"process_panicked\""));
        assert!(!names_panic(&[0xff, 0xfe]));
    }
}
