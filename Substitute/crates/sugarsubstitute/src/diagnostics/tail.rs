// SPDX-License-Identifier: AGPL-3.0-or-later
// Copyright (C) 2026 Artificial Sweetener and contributors
//! Keep the most recent log lines for the report of a failure.
//!
//! Every process keeps its own recent lines, so a failure it reports about itself carries the
//! lines leading up to it; the coordinator also keeps each window process's lines. The lines are
//! routed log output, already scrubbed of the person by the formatter. Telemetry records and
//! internal bookkeeping are not kept: they would push out the lines that explain a failure.
//! The newest lines are kept whole; the oldest go first.
use std::sync::Mutex;

/// Bytes of recent log kept per process.
pub(crate) const TAIL_BYTES: usize = 32 * 1024;
/// Operations the window process writes many times a second while the canvas is in use.
const TELEMETRY: [&str; 9] = [
    "canvas_motion",
    "canvas_preparation_snapshot",
    "canvas_present",
    "canvas_preview_offered",
    "canvas_refinement",
    "canvas_selection_shown",
    "canvas_surface_request",
    "canvas_zoom",
    "image_gpu_timing",
];

/// Internal bookkeeping records: each step of a handshake, close or qualification trace. A
/// report reads the milestones and failures around them instead.
const BOOKKEEPING: [&str; 14] = [
    "child_close_control",
    "child_connection_transition",
    "child_native_qualification",
    "child_preparation_transition",
    "child_shutdown_budget",
    "entry_bootstrap_progress",
    "frontend_probe_diagnostic",
    "frontend_source_inspection",
    "main_command_dispatched",
    "parent_main_retirement_ack",
    "parent_startup_request_received",
    "readiness_attempt_terminal",
    "root_idle_gate",
    "startup_readiness_acknowledged",
];
/// The coordinator's relays of the window's own handshake, probe and close steps.
const RELAYED_BOOKKEEPING: [&str; 4] = ["close", "connection", "frontend_probe", "preparation"];
/// Fields whose value is a run's internal identity, long and the same on every line.
const IDENTITY_FIELDS: [&str; 6] = [
    " identity=MainIdentity {",
    " run=RunKey {",
    " owner=CoordinatorKey {",
    " resource=ResourceKey {",
    " key=BackendCustodyKey {",
    " profile=ProfileCustodyKey {",
];
/// Modules whose records only relay what the window process already logged itself.
const RELAY_MODULES: [&str; 1] =
    ["sugarsubstitute::production::entry_activation::desktop_output::qualification:"];

/// This process's own recent log.
static RECENT: Mutex<Tail> = Mutex::new(Tail::new());

/// Keep one routed event of this process, unless it is routine.
pub(super) fn remember(frame: &str) {
    let line = frame.strip_suffix('\n').unwrap_or(frame);
    if !is_routine(line.as_bytes()) {
        let line = compact(line);
        RECENT.lock().unwrap_or_else(std::sync::PoisonError::into_inner).push(line.as_bytes());
    }
}

/// A line without the internal run identities it carries.
pub(crate) fn compact(line: &str) -> String {
    let mut line = line.to_owned();
    for field in IDENTITY_FIELDS {
        while let Some(start) = line.find(field) {
            let mut depth = 0_usize;
            let mut end = line.len();
            for (offset, ch) in line[start + field.len() - 1..].char_indices() {
                match ch {
                    '{' => depth += 1,
                    '}' => {
                        depth -= 1;
                        if depth == 0 {
                            end = start + field.len() - 1 + offset + 1;
                            break;
                        }
                    }
                    _ => {}
                }
            }
            line.replace_range(start..end, "");
        }
    }
    line
}

/// The recent lines of several processes in the order they were written, each tagged with its
/// process. Lines start with their UTC timestamp; a line without one stays with the line before.
#[cfg_attr(not(all(windows, feature = "windows-native-host")), allow(dead_code))]
pub(crate) fn interleave(sources: &[(&str, &str)]) -> String {
    let mut entries: Vec<(&str, usize, String)> = Vec::new();
    for (order, (name, text)) in sources.iter().enumerate() {
        for line in text.lines() {
            match line.split_once(' ') {
                Some((stamp, rest)) if stamp.ends_with('Z') && stamp.contains('T') => {
                    entries.push((stamp, order, format!("{stamp} [{name}] {}", rest.trim_start())));
                }
                _ => match entries.last_mut() {
                    Some(last) if last.1 == order => {
                        last.2.push('\n');
                        last.2.push_str(line);
                    }
                    _ => entries.push(("", order, format!("[{name}] {line}"))),
                },
            }
        }
    }
    entries.sort_by(|left, right| left.0.cmp(right.0));
    let mut merged = String::new();
    for (_, _, line) in entries {
        merged.push_str(&line);
        merged.push('\n');
    }
    merged
}

/// This process's recent log lines, oldest first, and how many older lines were let go.
#[cfg_attr(not(all(windows, feature = "windows-native-host")), allow(dead_code))]
pub(crate) fn recent() -> (String, u64) {
    RECENT.lock().unwrap_or_else(std::sync::PoisonError::into_inner).text()
}

/// Whether a line is routine: a high-volume telemetry record or internal bookkeeping, rather
/// than the log that explains a failure.
pub(crate) fn is_routine(line: &[u8]) -> bool {
    let Ok(line) = std::str::from_utf8(line) else { return false };
    if RELAY_MODULES.iter().any(|module| line.contains(module)) {
        return true;
    }
    line.split_once("operation=\"").and_then(|(_, rest)| rest.split_once('"')).is_some_and(
        |(operation, _)| {
            // The coordinator relays the window's records under `desktop_child_` names.
            let relayed = operation.strip_prefix("desktop_child_").unwrap_or(operation);
            TELEMETRY.contains(&relayed)
                || BOOKKEEPING.contains(&operation)
                || relayed.starts_with("canvas_")
                || RELAYED_BOOKKEEPING.contains(&relayed)
        },
    )
}

/// A fixed ring of complete lines, each ending in a newline, oldest first.
pub(crate) struct Tail {
    bytes: [u8; TAIL_BYTES],
    start: usize,
    length: usize,
    dropped: u64,
}
impl Tail {
    pub(crate) const fn new() -> Self {
        Self { bytes: [0; TAIL_BYTES], start: 0, length: 0, dropped: 0 }
    }
    /// Keep one complete line, letting the oldest lines go when it does not fit.
    pub(crate) fn push(&mut self, line: &[u8]) {
        let line = line.strip_suffix(b"\r").unwrap_or(line);
        if line.is_empty() {
            return;
        }
        let line = &line[..line.len().min(TAIL_BYTES - 1)];
        while self.length + line.len() + 1 > TAIL_BYTES {
            self.drop_oldest();
        }
        for &byte in line.iter().chain(std::iter::once(&b'\n')) {
            let at = (self.start + self.length) % TAIL_BYTES;
            self.bytes[at] = byte;
            self.length += 1;
        }
    }
    fn drop_oldest(&mut self) {
        while self.length > 0 {
            let byte = self.bytes[self.start];
            self.start = (self.start + 1) % TAIL_BYTES;
            self.length -= 1;
            if byte == b'\n' {
                break;
            }
        }
        self.dropped += 1;
    }
    /// The kept lines, oldest first, and how many older lines were let go.
    pub(crate) fn text(&self) -> (String, u64) {
        let mut bytes = Vec::with_capacity(self.length);
        for offset in 0..self.length {
            bytes.push(self.bytes[(self.start + offset) % TAIL_BYTES]);
        }
        (String::from_utf8_lossy(&bytes).into_owned(), self.dropped)
    }
}

#[cfg(test)]
mod tests {
    use super::*;

    /// The newest lines are kept whole and in order; the oldest go first, counted.
    #[test]
    fn the_newest_lines_are_kept_whole_and_the_oldest_counted_when_they_go() {
        let mut tail = Tail::new();
        tail.push(b"first\r");
        tail.push(b"");
        tail.push(b"second");
        assert_eq!(tail.text(), ("first\nsecond\n".to_owned(), 0));
        let long = vec![b'x'; TAIL_BYTES / 2];
        tail.push(&long);
        tail.push(&long);
        let (text, dropped) = tail.text();
        assert_eq!(dropped, 3);
        assert_eq!(text.len(), TAIL_BYTES / 2 + 1);
        assert!(text.ends_with("x\n") && !text.contains("second"));
    }

    /// A process keeps its own log lines for its report, without telemetry, bookkeeping or the
    /// run identities its lines carry.
    #[test]
    fn a_process_keeps_its_own_log_lines_without_routine_records() {
        remember(
            "INFO x: operation=\"tail_test_kept\" identity=MainIdentity { run: RunKey { owner: CoordinatorKey { namespace: NamespaceId([1, 2]) } }, launch: LaunchId(1) } kept=1\n",
        );
        remember("INFO x: operation=\"canvas_zoom\" tail_test_telemetry=1\n");
        remember("INFO x: operation=\"child_close_control\" tail_test_bookkeeping=1\n");
        remember("INFO x: operation=\"desktop_child_canvas_surface\" tail_test_relayed=1\n");
        remember("INFO x: operation=\"desktop_child_image_gpu_timing\" tail_test_relayed=1\n");
        remember("WARN x: operation=\"desktop_child_failure\" tail_test_failure=1\n");
        remember(
            "INFO sugarsubstitute::production::entry_activation::desktop_output::qualification: Observed operation=\"main_revealed\" tail_test_relay=1\n",
        );
        remember("INFO x: operation=\"readiness_attempt_terminal\" tail_test_polling=1\n");
        let (text, _) = recent();
        assert!(text.contains("operation=\"tail_test_kept\" kept=1\n"), "{text}");
        assert!(!text.contains("tail_test_telemetry") && !text.contains("tail_test_bookkeeping"));
        assert!(
            !text.contains("tail_test_relayed") && text.contains("tail_test_failure=1"),
            "{text}"
        );
    }

    /// Two processes' lines read in the order they were written, each tagged with its process,
    /// a continuation line staying with its record.
    #[test]
    fn two_processes_lines_interleave_in_time_order() {
        let window = "2026-11-27T22:49:01.073Z  WARN w: first failure\n2026-11-27T22:49:01.402Z ERROR w: lifetime\n  continued\n";
        let coordinator = "2026-11-27T22:49:01.100Z  INFO c: saw it\n";
        assert_eq!(
            interleave(&[("window", window), ("coordinator", coordinator)]),
            "2026-11-27T22:49:01.073Z [window] WARN w: first failure\n\
             2026-11-27T22:49:01.100Z [coordinator] INFO c: saw it\n\
             2026-11-27T22:49:01.402Z [window] ERROR w: lifetime\n  continued\n"
        );
    }
}
