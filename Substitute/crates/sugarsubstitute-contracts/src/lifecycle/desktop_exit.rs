// SPDX-License-Identifier: AGPL-3.0-or-later
// Copyright (C) 2026 Artificial Sweetener and contributors
//! Separate authenticated completion, actual native exit and resource settlement.
use super::{LifecycleFailure, LifecycleRejection, ProcessKey, RunKey, ShutdownId};
use crate::execution::Moment;
use std::time::Duration;
/// One injected monotonic transaction budget, never serialized as a global clock.
///
/// Owners close gracefully until [`Self::GRACE`], are then forced, and must have settled by
/// [`Self::TOTAL`]. The total is a hang watchdog, not a target: a close on a slow disk simply
/// takes longer, and only one that is truly stuck reaches it.
#[derive(Clone, Copy, Debug, Eq, PartialEq)]
pub struct ShutdownBudget {
    /// Original transaction start in the composing owner's clock epoch.
    pub started: Moment,
    /// Absolute end of the owner's graceful interval, within the fixed total.
    pub graceful_until: Moment,
    /// Absolute end of the force/reap/join interval: the hang watchdog.
    pub settle_until: Moment,
}
impl ShutdownBudget {
    /// The graceful interval before an owner is forced.
    pub const GRACE: Duration = Duration::from_secs(10);
    /// The whole transaction's hang watchdog, measured from its start.
    pub const TOTAL: Duration = Duration::from_secs(30);
    /// Freeze deadlines once; overflowing monotonic arithmetic rejects admission.
    pub fn new(started: Moment) -> Result<Self, LifecycleRejection> {
        let graceful_until =
            started.checked_add(Self::GRACE).map_err(|_| LifecycleRejection::InvalidClock)?;
        let settle_until =
            started.checked_add(Self::TOTAL).map_err(|_| LifecycleRejection::InvalidClock)?;
        Ok(Self { started, graceful_until, settle_until })
    }
    /// Freeze the budget of a cleanup that goes on beside a running application, such as the one
    /// after ComfyUI ended. Owners are still forced after [`Self::GRACE`], but no total turns a
    /// slow disk into a failed cleanup: it ends when every owner settled or one reports a failure.
    /// # Errors
    /// Overflowing monotonic arithmetic rejects admission.
    pub fn open_ended(started: Moment) -> Result<Self, LifecycleRejection> {
        Ok(Self { settle_until: Moment::OPEN_ENDED, ..Self::new(started)? })
    }
    /// Freeze a budget of the same kind that starts at `started`.
    /// # Errors
    /// Overflowing monotonic arithmetic rejects admission.
    pub fn restarted(self, started: Moment) -> Result<Self, LifecycleRejection> {
        if self.settle_until == Moment::OPEN_ENDED {
            Self::open_ended(started)
        } else {
            Self::new(started)
        }
    }
    /// Validate a composed phase split without extending the total it began with.
    /// Dependent owners can reserve time after an earlier owner's force boundary.
    /// # Errors
    /// Rejects reversed phases, renewed totals and overflowing original clocks.
    pub fn validate(self) -> Result<(), LifecycleRejection> {
        let canonical = self.restarted(self.started)?;
        if self.graceful_until < self.started
            || self.graceful_until > self.settle_until
            || self.settle_until != canonical.settle_until
        {
            return Err(LifecycleRejection::InvalidClock);
        }
        Ok(())
    }
}
/// Attribute desktop exit without equating it to supervisor resource settlement.
#[derive(Clone, Copy, Debug, Eq, PartialEq)]
pub enum DesktopExitKind {
    /// Matching current authenticated completion and expected native status.
    Normal,
    /// Matching explicitly cancelled startup completion and expected native status.
    StartupCancelled,
    /// Matching readiness failure completion and expected native status.
    StartupFailed,
    /// No matching completion proof, or unexpected native exit status.
    Unexpected,
}
/// Describe an authenticated intent's expected application completion.
#[derive(Clone, Copy, Debug, Eq, PartialEq)]
pub enum CompletionIntent {
    /// Deliberate normal application shutdown.
    Normal,
    /// Explicit startup cancellation.
    StartupCancelled,
    /// A known startup readiness failure.
    StartupFailed,
    /// The running application retained a failure and is closing because of it. Never a
    /// deliberate close: its exit is reported as an unexpected one, whatever its exit code.
    Failed,
}
/// Distinct trusted facts admitted by the desktop exit owner.
#[derive(Debug)]
pub enum DesktopObservation {
    /// Current run's authenticated completed teardown evidence.
    Completed {
        /// Exact run.
        run: RunKey,
        /// Matching shutdown transaction.
        shutdown: ShutdownId,
    },
    /// Native process registry observed actual exit, independently of UI callbacks.
    Exited {
        /// Exact retained native identity.
        process: ProcessKey,
        /// Actual native exit code; zero alone proves nothing.
        code: i64,
    },
    /// Supervisor observed all released claims/families/pipes/jobs actually settled.
    ResourcesSettled {
        /// Exact run.
        run: RunKey,
        /// Matching shutdown transaction.
        shutdown: ShutdownId,
    },
    /// Cleanup failed or remains uncertain; original cause stays owned.
    Failed {
        /// Exact run.
        run: RunKey,
        /// Matching shutdown transaction.
        shutdown: ShutdownId,
        /// Original typed cleanup cause.
        failure: LifecycleFailure,
    },
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn an_open_ended_budget_forces_after_the_grace_and_never_runs_out()
    -> Result<(), LifecycleRejection> {
        let started = Moment::from_nanos(7_000_000_000);
        let budget = ShutdownBudget::open_ended(started)?;
        assert_eq!(budget.graceful_until, ShutdownBudget::new(started)?.graceful_until);
        assert_eq!(budget.settle_until, Moment::OPEN_ENDED);
        budget.validate()?;
        let later = Moment::from_nanos(9_000_000_000);
        assert_eq!(budget.restarted(later)?, ShutdownBudget::open_ended(later)?);
        assert_eq!(ShutdownBudget::new(started)?.restarted(later)?, ShutdownBudget::new(later)?);
        Ok(())
    }

    #[test]
    fn a_budget_with_any_other_total_is_rejected() -> Result<(), LifecycleRejection> {
        let budget = ShutdownBudget::new(Moment::from_nanos(0))?;
        budget.validate()?;
        let longer = Moment::from_nanos(budget.settle_until.as_nanos() + 1);
        assert_eq!(
            ShutdownBudget { settle_until: longer, ..budget }.validate(),
            Err(LifecycleRejection::InvalidClock)
        );
        Ok(())
    }
}
