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
        // Not message: tracing writes a field of that name as the event's text, without its key.
        panic = %message,
        "This process panicked"
    );
    // The call stack that led here, one record per frame so each survives on its own. The
    // release keeps line tables and ships its symbols, so frames name their source lines.
    let backtrace = std::backtrace::Backtrace::force_capture().to_string();
    let frames: Vec<String> = frames(&backtrace).into_iter().take(FRAMES).collect();
    for (index, frame) in frames.iter().enumerate() {
        tracing::error!(operation = FRAME_OPERATION, index, at = %frame, "Panic call stack frame");
    }
    let failure = match location {
        Some(at) => format!("Rust panic at {}:{}: {message}", at.file(), at.line()),
        None => format!("Rust panic: {message}"),
    };
    if let Ok(mut last) = LAST.lock() {
        *last = Some(Recorded { failure, frames });
    }
}

/// What the last panic of this process recorded, for its own failure report.
#[derive(Clone, Debug, Eq, PartialEq)]
pub(crate) struct Recorded {
    /// `Rust panic at file:line: message`.
    pub(crate) failure: String,
    /// The call stack from the panicking code, one `function at file:line` per frame.
    pub(crate) frames: Vec<String>,
}

static LAST: std::sync::Mutex<Option<Recorded>> = std::sync::Mutex::new(None);

/// The last panic this process recorded, when it recorded one.
#[cfg_attr(not(all(windows, feature = "windows-native-host")), allow(dead_code))]
pub(crate) fn last() -> Option<Recorded> {
    LAST.lock().ok().and_then(|last| last.clone())
}

/// Operation name of one call stack frame of a panic.
pub(crate) const FRAME_OPERATION: &str = "process_panicked_frame";
/// Most frames recorded.
const FRAMES: usize = 48;

/// One line per frame, `function at file:line`, without the frames of the panic machinery.
fn frames(backtrace: &str) -> Vec<String> {
    let mut frames: Vec<String> = Vec::new();
    for line in backtrace.lines() {
        let line = line.trim();
        if let Some(at) = line.strip_prefix("at ") {
            if let Some(last) = frames.last_mut() {
                last.push_str(" at ");
                last.push_str(at);
            }
        } else if let Some((number, function)) = line.split_once(": ")
            && number.chars().all(|ch| ch.is_ascii_digit())
        {
            frames.push(function.to_owned());
        }
    }
    // The panic enters through these frames, and nothing outside the panic does: the code that
    // panicked is the frame after the last of them. `std::panicking::try`, which every thread's
    // start runs through, is not one of them.
    let entry = |frame: &String| {
        [
            "core::panicking::",
            "std::panicking::begin_panic",
            "std::panicking::rust_panic_with_hook",
            "rust_begin_unwind",
            "panic_record::",
            "std::backtrace",
        ]
        .iter()
        .any(|name| frame.contains(name))
    };
    let start = frames.iter().rposition(entry).map_or(0, |at| at + 1);
    frames.split_off(start.min(frames.len()))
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
                    line=3 panic=index out of bounds";
        assert!(names_panic(line.as_bytes()));
        // Another record that merely quotes the name is not a panic.
        let quoted = "WARN x: operation=\"other\" detail=operation=\"process_panicked\" y";
        assert!(!names_panic(quoted.as_bytes()));
        assert!(!names_panic(b"operation=\"process_panicked\""));
        assert!(!names_panic(&[0xff, 0xfe]));
    }

    /// A backtrace becomes one line per frame with its source location, starting at the code
    /// that panicked rather than inside the panic machinery, and keeping the frames that called it
    /// even where a thread's start runs through the panic runtime.
    #[test]
    fn a_backtrace_becomes_one_line_per_frame_from_the_panicking_code() {
        let backtrace = "   0: std::backtrace::Backtrace::create\n             at /rustc/x/library/std/src/backtrace.rs:331\n   1: sugarsubstitute::panic_record::record\n   2: std::panicking::rust_panic_with_hook\n   3: std::panicking::begin_panic_handler::closure$0\n   4: core::panicking::panic_fmt\n   5: sugarsubstitute::startup::poll_frame\n             at .\\crates\\sugarsubstitute\\src\\startup.rs:412\n   6: std::panicking::try::do_call\n   7: std::panic::catch_unwind\n   8: main\n";
        assert_eq!(
            super::frames(backtrace),
            vec![
                r"sugarsubstitute::startup::poll_frame at .\crates\sugarsubstitute\src\startup.rs:412"
                    .to_owned(),
                "std::panicking::try::do_call".to_owned(),
                "std::panic::catch_unwind".to_owned(),
                "main".to_owned()
            ]
        );
    }
}
