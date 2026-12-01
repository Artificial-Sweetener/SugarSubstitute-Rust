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
    /// Validate a composed phase split without extending the fixed total.
    /// Dependent owners can reserve time after an earlier owner's force boundary.
    /// # Errors
    /// Rejects reversed phases, renewed totals and overflowing original clocks.
    pub fn validate(self) -> Result<(), LifecycleRejection> {
        let canonical = Self::new(self.started)?;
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
