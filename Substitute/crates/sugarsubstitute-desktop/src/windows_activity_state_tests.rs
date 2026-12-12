// SPDX-License-Identifier: AGPL-3.0-or-later
// Copyright (C) 2026 Artificial Sweetener and contributors
//! Characterize exact two-surface eligibility and acknowledged overlapping suspension.
use super::*;
#[test]
fn visible_nonminimized_active_owned_surface_is_required() {
    let mut signals = Signals::new();
    for facts in [
        SurfaceFacts::observed(false, false, true),
        SurfaceFacts::observed(true, true, true),
        SurfaceFacts::observed(true, false, false),
    ] {
        signals.surface(0, facts);
        assert!(signals.take().is_none_or(|value| value == UiWatchdogActivity::Inactive));
    }
    signals.surface(1, SurfaceFacts::observed(true, false, true));
    assert_eq!(signals.take(), Some(UiWatchdogActivity::VisibleActive));
    signals.remove(1);
    assert_eq!(signals.take(), Some(UiWatchdogActivity::Inactive));
}
#[test]
fn overlapping_system_menu_and_move_facts_cannot_clear_each_other() {
    let mut signals = Signals::new();
    signals.surface(0, SurfaceFacts::observed(true, false, true));
    assert_eq!(signals.take(), Some(UiWatchdogActivity::VisibleActive));
    signals.suspend(0, Suspension::Menu(true));
    signals.suspend(0, Suspension::Move(true));
    signals.suspend(1, Suspension::Menu(true));
    signals.suspend(0, Suspension::System(true));
    assert_eq!(signals.take(), Some(UiWatchdogActivity::Suspended));
    for (slot, fact) in
        [(0, Suspension::Menu(false)), (0, Suspension::System(false)), (0, Suspension::Move(false))]
    {
        signals.suspend(slot, fact);
        assert!(signals.take().is_none());
    }
    signals.suspend(1, Suspension::Menu(false));
    assert_eq!(signals.take(), Some(UiWatchdogActivity::VisibleActive));
}
#[test]
fn pending_move_ends_before_ui_drain_publish_the_latest_state() {
    let mut signals = Signals::new();
    signals.surface(0, SurfaceFacts::observed(true, false, true));
    signals.suspend(0, Suspension::Move(true));
    signals.suspend(0, Suspension::Move(false));
    assert_eq!(signals.take(), Some(UiWatchdogActivity::VisibleActive));
    assert!(signals.take().is_none());
}
#[test]
fn closing_discards_queued_activity_and_blocks_further_native_renewals() {
    let mut signals = Signals::new();
    signals.surface(0, SurfaceFacts::observed(true, false, true));
    signals.close();
    signals.suspend(0, Suspension::System(true));
    signals.surface(0, SurfaceFacts::observed(false, false, false));
    assert!(signals.take().is_none());
}
#[test]
fn a_sustained_move_burst_still_reports_an_open_move_and_its_end() {
    let mut signals = Signals::new();
    signals.surface(0, SurfaceFacts::observed(true, false, true));
    for index in 0..10_001 {
        signals.suspend(0, Suspension::Move(index % 2 == 0));
    }
    assert_eq!(signals.take(), Some(UiWatchdogActivity::Suspended));
    signals.suspend(0, Suspension::Move(false));
    assert_eq!(signals.take(), Some(UiWatchdogActivity::VisibleActive));
    assert!(signals.take().is_none());
}
