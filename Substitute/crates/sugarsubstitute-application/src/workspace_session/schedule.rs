// SPDX-License-Identifier: AGPL-3.0-or-later
// Copyright (C) 2026 Artificial Sweetener and contributors
//! Deterministic checkpoint debounce, independent of runtime timers.
use std::time::Duration;
use sugarsubstitute_contracts::execution::{Moment, TimeError};

/// Desktop session autosave timings, in monotonic execution-clock units.
#[derive(Clone, Copy, Debug, Eq, PartialEq)]
pub struct AutosavePolicy {
    /// Quiet time after the latest observation.
    pub quiet: Duration,
    /// Maximum dirty time while observations keep arriving.
    pub longest: Duration,
}
impl Default for AutosavePolicy {
    fn default() -> Self {
        Self { quiet: Duration::from_millis(250), longest: Duration::from_secs(2) }
    }
}
impl AutosavePolicy {
    /// Choose the earlier of the quiet window and the maximum wait from the first edit.
    ///
    /// # Errors
    /// A deadline exceeds the monotonic clock's range.
    pub fn deadline(self, first: Moment, latest: Moment) -> Result<Moment, TimeError> {
        Ok(latest.checked_add(self.quiet)?.min(first.checked_add(self.longest)?))
    }
}
#[derive(Default)]
pub(super) struct Schedule {
    first: Option<Moment>,
    due: Option<Moment>,
}
impl Schedule {
    pub(super) fn changed(&mut self, now: Moment) -> Result<(), TimeError> {
        let policy = AutosavePolicy::default();
        let first = self.first.unwrap_or(now);
        let due = policy.deadline(first, now)?;
        self.first = Some(first);
        self.due = Some(due);
        Ok(())
    }
    pub(super) fn force(&mut self, now: Moment) {
        self.first.get_or_insert(now);
        self.due = Some(now);
    }
    pub(super) fn deadline(&self) -> Option<Moment> {
        self.due
    }
    /// When the oldest change not yet captured was observed.
    pub(super) fn since(&self) -> Option<Moment> {
        self.first
    }
    pub(super) fn dirty(&self) -> bool {
        self.due.is_some()
    }
    pub(super) fn take(&mut self) {
        self.first = None;
        self.due = None;
    }
}
