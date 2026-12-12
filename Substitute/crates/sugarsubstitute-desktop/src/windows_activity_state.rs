// SPDX-License-Identifier: AGPL-3.0-or-later
// Copyright (C) 2026 Artificial Sweetener and contributors
//! Retain the latest native eligibility and overlapping acknowledged suspension facts.

use sugarsubstitute_contracts::lifecycle::UiWatchdogActivity;

#[derive(Clone, Copy, Default)]
pub(super) struct SurfaceFacts {
    pub(super) visible: bool,
    pub(super) minimized: bool,
    pub(super) active: bool,
    menu: bool,
    moving: bool,
}
impl SurfaceFacts {
    pub(super) fn observed(visible: bool, minimized: bool, active: bool) -> Self {
        Self { visible, minimized, active, ..Self::default() }
    }
}
#[derive(Clone, Copy)]
pub(super) enum Suspension {
    System(bool),
    Menu(bool),
    Move(bool),
}
/// Two surfaces contribute to one current watchdog eligibility snapshot.
pub(super) struct Signals {
    surfaces: [SurfaceFacts; 2],
    sleeping: bool,
    last: Option<UiWatchdogActivity>,
    pending: Option<UiWatchdogActivity>,
    closing: bool,
}
impl Signals {
    pub(super) const fn new() -> Self {
        Self {
            surfaces: [SurfaceFacts {
                visible: false,
                minimized: false,
                active: false,
                menu: false,
                moving: false,
            }; 2],
            sleeping: false,
            last: None,
            pending: None,
            closing: false,
        }
    }
    pub(super) fn surface(&mut self, slot: usize, facts: SurfaceFacts) {
        let current = &mut self.surfaces[slot];
        current.visible = facts.visible;
        current.minimized = facts.minimized;
        current.active = facts.active;
        self.record();
    }
    pub(super) fn suspend(&mut self, slot: usize, reason: Suspension) {
        match reason {
            Suspension::System(value) => self.sleeping = value,
            Suspension::Menu(value) => self.surfaces[slot].menu = value,
            Suspension::Move(value) => self.surfaces[slot].moving = value,
        }
        self.record();
    }
    pub(super) fn remove(&mut self, slot: usize) {
        self.surfaces[slot] = SurfaceFacts::default();
        self.record();
    }
    fn record(&mut self) {
        if self.closing {
            return;
        }
        let activity =
            if self.sleeping || self.surfaces.iter().any(|facts| facts.menu || facts.moving) {
                UiWatchdogActivity::Suspended
            } else if self
                .surfaces
                .iter()
                .any(|facts| facts.visible && !facts.minimized && facts.active)
            {
                UiWatchdogActivity::VisibleActive
            } else {
                UiWatchdogActivity::Inactive
            };
        if self.last == Some(activity) {
            return;
        }
        self.last = Some(activity);
        self.pending = Some(activity);
    }
    pub(super) fn take(&mut self) -> Option<UiWatchdogActivity> {
        self.pending.take()
    }
    pub(super) fn has_pending(&self) -> bool {
        self.pending.is_some()
    }
    pub(super) fn close(&mut self) {
        self.closing = true;
        self.pending = None;
    }
}

#[cfg(test)]
#[path = "windows_activity_state_tests.rs"]
mod tests;
