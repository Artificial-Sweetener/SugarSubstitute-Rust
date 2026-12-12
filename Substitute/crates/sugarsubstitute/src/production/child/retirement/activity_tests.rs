// SPDX-License-Identifier: AGPL-3.0-or-later
// Copyright (C) 2026 Artificial Sweetener and contributors
//! Check unsent activity coalescing and finite control admission.
use super::*;

/// A busy pipe can leave multiple foreground changes waiting behind one admitted request.
#[test]
fn alternating_native_activity_keeps_the_latest_revision_and_finite_controls() -> Result<()> {
    let mut state = ChildShutdown::new();
    for value in 1..=10_000 {
        let activity = if value % 2 == 0 {
            UiWatchdogActivity::VisibleActive
        } else {
            UiWatchdogActivity::Inactive
        };
        let revision = NonZeroU64::new(value).ok_or("Revision absent")?;
        state.queue(Control::Activity { revision, activity }).map_err(|cause| {
            format!("NativeActivity {activity:?} revision {value} rejected: {cause}")
        })?;
        if value == 100 {
            state.queue(Control::CheckForUpdates)?;
        }
    }
    state.queue(Control::ExitIntent)?;
    state.queue(Control::ExitCompleted)?;
    assert!(matches!(take_first(&mut state.queued), Some(Control::CheckForUpdates)));
    assert!(
        matches!(take_first(&mut state.queued),Some(Control::Activity {revision,activity:UiWatchdogActivity::VisibleActive}) if revision.get()==10_000)
    );
    assert!(matches!(take_first(&mut state.queued), Some(Control::ExitIntent)));
    assert!(matches!(take_first(&mut state.queued), Some(Control::ExitCompleted)));
    assert!(take_first(&mut state.queued).is_none());
    Ok(())
}

#[test]
fn activity_does_not_take_a_finite_slot_or_regress_an_unsent_revision() -> Result<()> {
    let mut state = ChildShutdown::new();
    for _ in 0..4 {
        state.queue(Control::CheckForUpdates)?;
    }
    let newer = NonZeroU64::new(2).ok_or("Revision absent")?;
    state.queue(Control::Activity {
        revision: newer,
        activity: UiWatchdogActivity::VisibleActive,
    })?;
    state.queue(Control::ExitIntent)?;
    assert!(
        state
            .queue(Control::Activity {
                revision: NonZeroU64::MIN,
                activity: UiWatchdogActivity::Inactive
            })
            .is_err()
    );
    for _ in 0..4 {
        assert!(matches!(take_first(&mut state.queued), Some(Control::CheckForUpdates)));
    }
    assert!(
        matches!(take_first(&mut state.queued),Some(Control::Activity{revision,..}) if revision==newer)
    );
    assert!(matches!(take_first(&mut state.queued), Some(Control::ExitIntent)));
    Ok(())
}
