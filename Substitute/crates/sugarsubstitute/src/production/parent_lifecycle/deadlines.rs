// SPDX-License-Identifier: AGPL-3.0-or-later
// Copyright (C) 2026 Artificial Sweetener and contributors
//! Validate each lifecycle request against the budget owned by its actual phase.
use super::{ParentError, ParentLifecycle, ParentResources, Result};
use sugarsubstitute_application::startup::FrontendBudget;
use sugarsubstitute_contracts::execution::{CounterDeadline, Moment};
use sugarsubstitute_execution::windows_lifecycle_pipe::LifecyclePipeError;
use sugarsubstitute_supervision::lifecycle_protocol::WireHeader;

impl ParentLifecycle {
    /// Validate registration against the original authenticated handshake cutoff.
    /// Registration precedes backend acquisition, so the later connection budget
    /// must not shorten or replace this already admitted native deadline.
    pub(super) fn registration_deadline(
        &self,
        header: WireHeader,
        resources: &ParentResources<'_, '_>,
    ) -> Result<Moment> {
        registration_cutoff(
            header.deadline_qpc,
            self.original.ticks(),
            resources.session.control.original_deadline(),
            resources.execution.client.now()?,
        )
    }

    /// Take the cutoff an ordinary request states. A starting window states its connection budget;
    /// a running one waits for its answer and states none that time could reach.
    pub(super) fn deadline(
        &self,
        header: WireHeader,
        resources: &ParentResources<'_, '_>,
    ) -> Result<Moment> {
        let until = resources.execution.client.decode_counter_deadline(CounterDeadline::new(
            header.deadline_qpc,
            self.original.frequency(),
        )?)?;
        live_cutoff(until, resources.execution.client.now()?)
    }

    /// Admit frontend work against the retained frontend cutoff, independent of connection mode.
    pub(super) fn frontend_deadline(
        &self,
        header: WireHeader,
        resources: &ParentResources<'_, '_>,
    ) -> Result<Moment> {
        let until = resources.execution.client.decode_counter_deadline(CounterDeadline::new(
            header.deadline_qpc,
            self.original.frequency(),
        )?)?;
        frontend_cutoff(
            until,
            resources.execution.client.now()?,
            self.main.snapshot().frontend_until.ok_or(ParentError::WrongPhase)?,
        )
    }
}

/// Accept a stated cutoff while it remains live.
pub(super) fn live_cutoff(until: Moment, now: Moment) -> Result<Moment> {
    if now >= until {
        return Err(LifecyclePipeError::DeadlineExpired.into());
    }
    Ok(until)
}

/// Accept only the exact admitted handshake deadline while it remains live.
fn registration_cutoff(
    supplied_ticks: i64,
    original_ticks: i64,
    original: Moment,
    now: Moment,
) -> Result<Moment> {
    if supplied_ticks != original_ticks {
        return Err(ParentError::WrongPhase.into());
    }
    if now >= original {
        return Err(LifecyclePipeError::DeadlineExpired.into());
    }
    Ok(original)
}

/// Preserve the earlier original cutoff; validation never restarts frontend preparation.
fn frontend_cutoff(supplied: Moment, now: Moment, issued: Moment) -> Result<Moment> {
    let maximum = FrontendBudget::new(now)?.until();
    let until = supplied.min(issued);
    if supplied > maximum || now >= until {
        return Err(LifecyclePipeError::DeadlineExpired.into());
    }
    Ok(until)
}

#[cfg(test)]
mod tests {
    use super::*;
    use std::time::Duration;
    use sugarsubstitute_application::startup::{ConnectionBudget, ConnectionBudgetKind};

    #[test]
    fn registration_preserves_the_live_handshake_before_attached_connection_admission() -> Result<()>
    {
        let now = Moment::from_nanos(1_000_000_000);
        let original = now.checked_add(Duration::from_secs(3600))?;
        let connection = ConnectionBudget::new(ConnectionBudgetKind::Attached, now)?;
        assert!(original > connection.until());
        assert_eq!(registration_cutoff(3601, 3601, original, now)?, original);
        assert!(registration_cutoff(3602, 3601, original, now).is_err());
        assert!(registration_cutoff(3601, 3601, original, original).is_err());
        assert!(
            registration_cutoff(
                3601,
                3601,
                original,
                original.checked_add(Duration::from_nanos(1))?,
            )
            .is_err()
        );
        Ok(())
    }

    /// The window waits for its coordinator as long as a slow PC needs, so neither the length of
    /// its wait nor the kind of its ComfyUI can refuse a request.
    #[test]
    fn a_running_window_may_ask_without_a_clock() -> Result<()> {
        let now = Moment::from_nanos(1_000_000_000);
        let open = Moment::OPEN_ENDED;
        assert_eq!(live_cutoff(open, now)?, open);
        assert!(live_cutoff(now, now).is_err());
        Ok(())
    }

    #[test]
    fn attached_connection_does_not_shorten_the_separate_frontend_phase() -> Result<()> {
        let began = Moment::from_nanos(1_000_000_000);
        let connection = ConnectionBudget::new(ConnectionBudgetKind::Attached, began)?;
        let frontend = FrontendBudget::new(began)?;
        let received = began.checked_add(Duration::from_secs(10))?;
        assert!(frontend.until() > connection.until());
        assert_eq!(
            frontend_cutoff(frontend.until(), received, frontend.until())?,
            frontend.until()
        );
        Ok(())
    }

    #[test]
    fn frontend_validation_cannot_renew_expired_or_excessive_requests() -> Result<()> {
        let began = Moment::from_nanos(1_000_000_000);
        let parent = FrontendBudget::new(began)?.until();
        let received = began.checked_add(Duration::from_secs(10))?;
        let later_child = FrontendBudget::new(received)?.until();
        assert_eq!(frontend_cutoff(later_child, received, parent)?, parent);
        assert!(frontend_cutoff(received, received, parent).is_err());
        assert!(frontend_cutoff(later_child, parent, parent).is_err());
        let excessive = later_child.checked_add(Duration::from_nanos(1))?;
        assert!(frontend_cutoff(excessive, received, parent).is_err());
        Ok(())
    }
}
