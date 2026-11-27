// SPDX-License-Identifier: AGPL-3.0-or-later
// Copyright (C) 2026 Artificial Sweetener and contributors
//! Keep the most recent log lines for the report of a failure.
//!
//! Every process keeps its own recent lines, so a failure it reports about itself carries the
//! lines leading up to it; the coordinator also keeps each window process's lines. The lines are
//! routed log output, already scrubbed of the person by the formatter. Telemetry records are not
//! kept: they arrive many times a second and would push out the lines that explain a failure.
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

/// This process's own recent log.
static RECENT: Mutex<Tail> = Mutex::new(Tail::new());

/// Keep one routed event of this process, unless it is telemetry.
pub(super) fn remember(frame: &str) {
    let line = frame.strip_suffix('\n').unwrap_or(frame);
    if !is_telemetry(line.as_bytes()) {
        RECENT.lock().unwrap_or_else(std::sync::PoisonError::into_inner).push(line.as_bytes());
    }
}

/// This process's recent log lines, oldest first, and how many older lines were let go.
#[cfg_attr(not(all(windows, feature = "windows-native-host")), allow(dead_code))]
pub(crate) fn recent() -> (String, u64) {
    RECENT.lock().unwrap_or_else(std::sync::PoisonError::into_inner).text()
}

/// Whether a line is one of the high-volume telemetry records rather than the process's log.
pub(crate) fn is_telemetry(line: &[u8]) -> bool {
    let Ok(line) = std::str::from_utf8(line) else { return false };
    line.split_once("operation=\"")
        .and_then(|(_, rest)| rest.split_once('"'))
        .is_some_and(|(operation, _)| TELEMETRY.contains(&operation))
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

    /// A process keeps its own log lines for its report, and leaves its telemetry out.
    #[test]
    fn a_process_keeps_its_own_log_lines_without_telemetry() {
        remember("INFO x: operation=\"tail_test_kept\" kept=1\n");
        remember("INFO x: operation=\"canvas_zoom\" tail_test_telemetry=1\n");
        let (text, _) = recent();
        assert!(text.contains("operation=\"tail_test_kept\" kept=1\n"), "{text}");
        assert!(!text.contains("tail_test_telemetry"), "{text}");
    }
}
