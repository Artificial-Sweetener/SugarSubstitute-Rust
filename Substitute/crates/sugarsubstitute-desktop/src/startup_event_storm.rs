// SPDX-License-Identifier: AGPL-3.0-or-later
// Copyright (C) 2026 Artificial Sweetener and contributors
//! Name why the splash never finishes retiring, leaving the window hidden with nothing shown.
//!
//! Splash retirement advances only when the queue empties (`MainEventsCleared`). A stream of
//! events that never lets it empty keeps the thread busy dispatching; this counts events by kind
//! while the splash retires and says once, by count and never by time, which kinds they were.
//! A retirement whose steps run but never finish is named too: once, after as many events, with
//! how often the queue emptied, how many teardown steps ran and the phase still waited on.

/// Events without an emptied queue before the storm is named.
const STORM_EVENTS: u64 = 20_000;
/// Events while the splash retires before an unfinished retirement is named. A retirement takes
/// a handful of loop turns.
const STALL_EVENTS: u64 = 20_000;
/// Distinct kinds counted; a further kind is counted as "other".
const KINDS: usize = 24;

/// Events seen since the queue last emptied, by kind, and the course of the retirement.
#[derive(Default)]
pub(super) struct EventStorm {
    since_cleared: u64,
    kinds: Vec<(String, u64)>,
    reported: bool,
    retiring_events: u64,
    cleared_turns: u64,
    steps: u64,
    stall_reported: bool,
}
impl EventStorm {
    /// Count one event while the splash retires; name an unfinished retirement once, with the
    /// phase `phase` reports.
    pub(super) fn retiring(&mut self, cleared: bool, phase: impl FnOnce() -> &'static str) {
        self.retiring_events += 1;
        if cleared {
            self.cleared_turns += 1;
        }
        if self.retiring_events == STALL_EVENTS && !self.stall_reported {
            self.stall_reported = true;
            tracing::error!(
                operation = "startup_retirement_stalled",
                events = self.retiring_events,
                emptied = self.cleared_turns,
                steps = self.steps,
                phase = phase(),
                "The splash has not finished retiring"
            );
        }
    }

    /// One teardown step of the retiring splash ran.
    pub(super) fn stepped(&mut self) {
        self.steps += 1;
    }

    /// Whether an unfinished retirement was named.
    #[cfg(test)]
    pub(super) const fn stall_reported(&self) -> bool {
        self.stall_reported
    }

    /// The queue emptied: whatever came before was no storm.
    pub(super) fn cleared(&mut self) {
        self.since_cleared = 0;
        self.kinds.clear();
    }

    /// Count one event of `kind` dispatched while the splash retires; name the storm once.
    pub(super) fn observe(&mut self, kind: impl FnOnce() -> String) {
        self.since_cleared += 1;
        let kind = kind();
        let kind = if self.kinds.len() < KINDS || self.kinds.iter().any(|(name, _)| *name == kind) {
            kind
        } else {
            "other".to_owned()
        };
        match self.kinds.iter().position(|(name, _)| *name == kind) {
            Some(at) => self.kinds[at].1 += 1,
            None => self.kinds.push((kind, 1)),
        }
        if self.since_cleared == STORM_EVENTS && !self.reported {
            self.reported = true;
            let mut kinds = self.kinds.clone();
            kinds.sort_by(|left, right| right.1.cmp(&left.1));
            let kinds: Vec<String> =
                kinds.iter().map(|(name, count)| format!("{name}x{count}")).collect();
            tracing::error!(
                operation = "startup_event_storm",
                events = self.since_cleared,
                kinds = %kinds.join(","),
                "The splash cannot finish retiring: events keep arriving and the queue never empties"
            );
        }
    }

    /// Whether the storm was named.
    #[cfg(test)]
    pub(super) const fn reported(&self) -> bool {
        self.reported
    }
}

/// The kind of one event, without its payload: the variant name of the event and of what it
/// carries.
pub(super) fn kind<T: std::fmt::Debug>(event: &tao::event::Event<'_, T>) -> String {
    let name = |debug: String| debug.split(['(', ' ', '{']).next().unwrap_or_default().to_owned();
    match event {
        tao::event::Event::UserEvent(action) => format!("user:{}", name(format!("{action:?}"))),
        tao::event::Event::WindowEvent { event, .. } => {
            format!("window:{}", name(format!("{event:?}")))
        }
        other => name(format!("{other:?}")),
    }
}

#[cfg(test)]
mod tests {
    use super::*;

    /// A stream that never lets the queue empty is named once, with its kinds by count; an
    /// emptied queue starts the count again.
    #[test]
    fn a_storm_is_named_once_by_count_and_an_emptied_queue_resets_it() {
        let mut storm = EventStorm::default();
        for _ in 0..STORM_EVENTS - 1 {
            storm.observe(|| "user:Completions".to_owned());
        }
        storm.cleared();
        for _ in 0..STORM_EVENTS - 1 {
            storm.observe(|| "user:Completions".to_owned());
        }
        assert!(!storm.reported());
        storm.observe(|| "RedrawRequested".to_owned());
        assert!(storm.reported());
    }

    /// A retirement that keeps getting its turns but never finishes is named once, after a
    /// count of events and never a time.
    #[test]
    fn an_unfinished_retirement_is_named_once_by_count() {
        let mut storm = EventStorm::default();
        for turn in 0..STALL_EVENTS - 1 {
            storm.retiring(turn % 3 == 0, || "controls: peers");
            storm.stepped();
        }
        assert!(!storm.stall_reported());
        storm.retiring(true, || "controls: peers");
        assert!(storm.stall_reported());
    }

    /// An event's kind names its variant and what it carries, never its payload.
    #[test]
    fn an_events_kind_names_variants_without_payload() {
        let event: tao::event::Event<'_, Option<u8>> = tao::event::Event::UserEvent(Some(7));
        assert_eq!(kind(&event), "user:Some");
        let event: tao::event::Event<'_, Option<u8>> = tao::event::Event::MainEventsCleared;
        assert_eq!(kind(&event), "MainEventsCleared");
    }
}
