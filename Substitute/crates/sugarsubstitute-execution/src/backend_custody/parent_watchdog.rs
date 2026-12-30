// SPDX-License-Identifier: AGPL-3.0-or-later
// Copyright (C) 2026 Artificial Sweetener and contributors
//! Bound coordinator silence using active system time, independently of wall-clock sleep.
use std::time::Duration;

/// Twenty active seconds permit normal scheduling delays and bounded shutdown work.
const SILENCE_TICKS: u64 = 200_000_000;

/// Owned only by the authenticated coordinator process observation.
#[derive(Default)]
pub(super) struct ParentWatchdog {
    observed: Option<u64>,
    expired: bool,
}
impl ParentWatchdog {
    /// Fresh authenticated progress cannot revive an already expired owner.
    pub(super) fn observe(&mut self, active_ticks: u64) {
        if !self.expired {
            self.observed = Some(active_ticks);
        }
    }
    /// Return the next check interval in active time; zero irreversibly expires the lease.
    pub(super) fn remaining(&mut self, active_ticks: u64) -> Option<Duration> {
        let previous = self.observed?;
        let elapsed = active_ticks.saturating_sub(previous);
        self.expired |= elapsed >= SILENCE_TICKS;
        Some(if self.expired {
            Duration::ZERO
        } else {
            Duration::from_nanos((SILENCE_TICKS - elapsed) * 100)
        })
    }
    /// Sample active time from `clock` and end the coordinator through `terminate` once it has
    /// been silent for the whole lease; returns [`Self::remaining`]. Active time stands still
    /// while the system is suspended, so a sleep of any length neither shortens the lease nor
    /// ends a coordinator, and a clock that cannot be read ends nothing. While the coordinator
    /// is `owed_an_answer` it can send nothing, so that time is never its silence.
    pub(super) fn enforce<E>(
        &mut self,
        owed_an_answer: bool,
        clock: impl FnOnce() -> Result<u64, E>,
        terminate: impl FnOnce() -> Result<(), E>,
    ) -> Result<Option<Duration>, E> {
        let now = clock()?;
        if owed_an_answer && self.observed.is_some() {
            self.observe(now);
        }
        let remaining = self.remaining(now);
        if remaining == Some(Duration::ZERO) {
            terminate()?;
        }
        Ok(remaining)
    }
}

#[cfg(test)]
mod tests {
    use super::*;
    #[test]
    fn unarmed_observation_cannot_expire_or_authorize_termination() {
        assert_eq!(ParentWatchdog::default().remaining(u64::MAX), None);
    }
    #[test]
    fn fresh_progress_renews_only_before_expiration() {
        let mut owner = ParentWatchdog::default();
        owner.observe(10);
        assert_eq!(owner.remaining(10 + SILENCE_TICKS - 1), Some(Duration::from_nanos(100)));
        owner.observe(10 + SILENCE_TICKS - 1);
        assert_eq!(
            owner.remaining(10 + SILENCE_TICKS),
            Some(Duration::from_nanos((SILENCE_TICKS - 1) * 100))
        );
        assert_eq!(owner.remaining(10 + 2 * SILENCE_TICKS - 1), Some(Duration::ZERO));
        owner.observe(10 + 2 * SILENCE_TICKS);
        assert_eq!(owner.remaining(10 + 2 * SILENCE_TICKS), Some(Duration::ZERO));
    }
    #[test]
    fn sleep_does_not_advance_the_supplied_active_time() {
        let mut owner = ParentWatchdog::default();
        owner.observe(50);
        for _ in 0..3 {
            assert_eq!(owner.remaining(50), Some(Duration::from_secs(20)));
        }
        assert_eq!(owner.remaining(49), Some(Duration::from_secs(20)));
    }

    const SECOND: u64 = 10_000_000;

    fn enforce(
        owner: &mut ParentWatchdog,
        active_ticks: u64,
        ended: &std::cell::Cell<u32>,
    ) -> Result<Option<Duration>, &'static str> {
        owner.enforce(
            false,
            || Ok(active_ticks),
            || {
                ended.set(ended.get() + 1);
                Ok(())
            },
        )
    }

    /// A trial's coordinator that is silent because the system sleeps is not unresponsive: the
    /// lease is read on the clock that stands still during a suspend, so the coordinator is
    /// never ended for it, and the lease goes on from where it stood once the system resumes.
    #[test]
    fn a_suspend_of_any_length_never_ends_the_coordinator_and_the_lease_resumes_where_it_stood()
    -> Result<(), &'static str> {
        let ended = std::cell::Cell::new(0);
        let mut owner = ParentWatchdog::default();
        owner.observe(1_000);
        let before_sleep = 1_000 + 5 * SECOND;
        assert_eq!(enforce(&mut owner, before_sleep, &ended)?, Some(Duration::from_secs(15)));
        // Eight hours asleep pass on the wall clock; active time has not moved at any check
        // the resumed custodian makes.
        for _ in 0..3 {
            assert_eq!(enforce(&mut owner, before_sleep, &ended)?, Some(Duration::from_secs(15)));
        }
        assert_eq!(ended.get(), 0);
        // Progress after the resume renews the lease as it always does.
        owner.observe(before_sleep + SECOND);
        assert_eq!(
            enforce(&mut owner, before_sleep + 2 * SECOND, &ended)?,
            Some(Duration::from_secs(19))
        );
        // Twenty active seconds of silence still end a coordinator that really hangs, once.
        assert_eq!(enforce(&mut owner, before_sleep + 21 * SECOND, &ended)?, Some(Duration::ZERO));
        assert_eq!(ended.get(), 1);
        Ok(())
    }

    /// The coordinator can send nothing before its last command is answered. A helper that
    /// needed half a minute for that command had silenced its coordinator itself, and then
    /// ended it for the silence.
    #[test]
    fn a_coordinator_that_waits_for_an_answer_is_not_silent() -> Result<(), &'static str> {
        let ended = std::cell::Cell::new(0);
        let poll = |owner: &mut ParentWatchdog, owed_an_answer, at: u64| {
            owner.enforce(
                owed_an_answer,
                || Ok::<_, &'static str>(at * SECOND),
                || {
                    ended.set(ended.get() + 1);
                    Ok(())
                },
            )
        };
        let mut owner = ParentWatchdog::default();
        assert_eq!(poll(&mut owner, true, 5)?, None, "waiting never arms the watchdog");
        owner.observe(10 * SECOND);
        assert_eq!(poll(&mut owner, true, 45)?, Some(Duration::from_secs(20)));
        // Answered: from here on the coordinator speaks again, or is silent.
        assert_eq!(poll(&mut owner, false, 60)?, Some(Duration::from_secs(5)));
        assert_eq!(poll(&mut owner, false, 65)?, Some(Duration::ZERO));
        assert_eq!(poll(&mut owner, true, 66)?, Some(Duration::ZERO), "an end is final");
        assert_eq!(ended.get(), 2);
        Ok(())
    }

    #[test]
    fn a_clock_that_cannot_be_read_ends_nothing() {
        let ended = std::cell::Cell::new(0);
        let mut owner = ParentWatchdog::default();
        owner.observe(0);
        let unread = owner.enforce(
            false,
            || Err("clock"),
            || {
                ended.set(ended.get() + 1);
                Ok(())
            },
        );
        assert_eq!((unread, ended.get()), (Err("clock"), 0));
    }
}
