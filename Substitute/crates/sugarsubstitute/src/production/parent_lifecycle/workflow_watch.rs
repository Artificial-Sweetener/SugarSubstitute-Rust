// SPDX-License-Identifier: AGPL-3.0-or-later
// Copyright (C) 2026 Artificial Sweetener and contributors
//! Follow the granted backend's ComfyUI queue so the desktop knows whether a workflow runs.
//!
//! One async job at a time holds ComfyUI's WebSocket for a bounded window and ends on the first
//! queue change; the next job starts with what the last one learned. A connection that fails or
//! closes is retried after a backoff that doubles up to [`MAX_BACKOFF`] and resets once a status
//! arrives. ComfyUI states its queue to every new socket, so a reconnect learns the current queue
//! at once and a short outage loses no state change: the last observed queue stands while
//! reconnecting, and only [`LOST_AFTER`] consecutive failed connections make the queue
//! unobserved, the backend counting as lost. A new origin, or none (the backend stopped or its
//! lease ended), drops the old job and reads as unobserved at once. A status ComfyUI states in a
//! form this host cannot read ends the last reading too. The desktop is told which of these
//! happened ([`QueueLoss`]). Nothing here can fail the parent: a watch that cannot run reads as
//! unobserved, and the desktop decides what that means for a restart.
use std::time::Duration;
use sugarsubstitute_comfy::queue_watch::{self, QueueActivity, QueueObservation};
use sugarsubstitute_contracts::lifecycle::{QueueLoss, WorkflowQueue};
use sugarsubstitute_contracts::{
    configuration::LoopbackOrigin,
    execution::{
        ExecutionPort, JobClass, JobOutcome, JobSpec, Moment, Operation, OwnedJob, Scope, ScopeSpec,
    },
};

use crate::production::coordinator_backend::BackendResources;

/// How long one connection is held before it is renewed.
const WINDOW: Duration = Duration::from_secs(300);
/// Allowance past the window for the opening handshake and the close.
const MARGIN: Duration = Duration::from_secs(15);
/// First wait before reconnecting after a failure.
const FIRST_BACKOFF: Duration = Duration::from_secs(1);
/// Longest wait before reconnecting.
const MAX_BACKOFF: Duration = Duration::from_secs(30);
/// Consecutive failed or closed connections after which the backend counts as lost. With the
/// backoff above the last attempt starts about fifteen seconds after the first failure.
const LOST_AFTER: u32 = 4;

/// The queue as last observed, and the job observing it.
#[derive(Default)]
pub(super) struct WorkflowWatch {
    queue: Option<QueueActivity>,
    /// Why the queue is unobserved while no reading is held.
    loss: QueueLoss,
    origin: Option<LoopbackOrigin>,
    job: Option<OwnedJob<QueueObservation, std::io::Error>>,
    /// The ordinary scope the watch's task runs in, a child of the backend's native scope: a
    /// native scope admits native observations only, never a task.
    scope: Option<Scope>,
    retry_at: Option<Moment>,
    backoff: Option<Duration>,
    /// Consecutive connections that ended without a healthy window or a status.
    failures: u32,
}
impl WorkflowWatch {
    /// What the desktop is told.
    pub(super) fn queue(&self) -> WorkflowQueue {
        match self.queue {
            None => WorkflowQueue::Unobserved(self.loss),
            Some(QueueActivity::Idle) => WorkflowQueue::Idle,
            Some(QueueActivity::Busy) => WorkflowQueue::Busy,
            Some(QueueActivity::Unreadable) => {
                WorkflowQueue::Unobserved(QueueLoss::UnreadableStatus)
            }
        }
    }

    /// When a reconnect is due, so the composing wait wakes for it.
    pub(super) fn deadline(&self) -> Option<Moment> {
        self.retry_at
    }

    /// Drop the job; the queue reads as unobserved until a later [`Self::advance`] with an
    /// origin.
    pub(super) fn stop(&mut self) {
        *self = Self::default();
    }

    /// A watch that has learned nothing yet about `next`, taking over from one following
    /// `previous`. A backend that replaces another reads as changed until it states its queue.
    fn following(previous: Option<LoopbackOrigin>, next: Option<LoopbackOrigin>) -> Self {
        let loss = match (previous, next) {
            (Some(_), Some(_)) => QueueLoss::BackendChanged,
            _ => QueueLoss::NotFollowed,
        };
        Self { origin: next, loss, ..Self::default() }
    }

    /// Follow `origin`, the granted backend's ready origin, or stop following when `None`.
    /// Consumes the job's completion and starts the next job when one is due.
    pub(super) fn advance(
        &mut self,
        origin: Option<LoopbackOrigin>,
        resources: &BackendResources<'_>,
    ) {
        if origin != self.origin {
            *self = Self::following(self.origin, origin);
        }
        let Some(origin) = self.origin else { return };
        let now = resources.client.now().ok();
        if let Some(job) = &mut self.job {
            let Some(completion) = job.try_take_completion() else { return };
            self.job = None;
            self.settle(completion.outcome, now);
        }
        let Some(now) = now else { return self.lost(None, "The execution clock failed") };
        if self.retry_at.is_some_and(|retry_at| now < retry_at) {
            return;
        }
        self.retry_at = None;
        if let Err(cause) = self.submit(origin, now, resources) {
            self.lost(Some(now), &cause.to_string());
        }
    }

    /// Adopt one finished watch.
    fn settle(
        &mut self,
        outcome: JobOutcome<QueueObservation, std::io::Error>,
        now: Option<Moment>,
    ) {
        match outcome {
            JobOutcome::Success(QueueObservation::Changed(activity)) => {
                self.queue = Some(activity);
                self.backoff = None;
                self.failures = 0;
            }
            JobOutcome::Success(QueueObservation::Quiet) => {
                self.backoff = None;
                self.failures = 0;
            }
            JobOutcome::Success(QueueObservation::Closed) => {
                self.lost(now, "ComfyUI closed its queue connection");
            }
            JobOutcome::Failure(cause) => self.lost(now, &cause.to_string()),
            other => self.lost(now, &format!("{:?}", other.kind())),
        }
    }

    fn submit(
        &mut self,
        origin: LoopbackOrigin,
        now: Moment,
        resources: &BackendResources<'_>,
    ) -> Result<(), Box<dyn std::error::Error>> {
        let target = queue_watch::target(origin)?;
        let until = now.checked_add(WINDOW)?;
        let known = self.queue;
        let scope = match &self.scope {
            Some(scope) => scope,
            None => self.scope.insert(resources.client.create_scope(
                ScopeSpec { id: resources.scopes.allocate()?, deadline: None },
                Some(resources.native),
            )?),
        };
        let spec = JobSpec {
            id: resources.jobs.allocate()?,
            operation: Operation::Readiness,
            class: JobClass::IoLifecycle,
            deadline: Some(until.checked_add(MARGIN)?),
            reservation_bytes: queue_watch::RESERVATION_BYTES,
            replacement: None,
        };
        self.job = Some(resources.client.submit_async(scope, spec, move |context| async move {
            queue_watch::next_change(&target, &context, until, known).await
        })?);
        Ok(())
    }

    /// Reconnect after the next backoff. The last observed queue stands until [`LOST_AFTER`]
    /// consecutive connections failed; then the queue is unknown until a reconnect learns it.
    /// Without a clock reading the reconnect waits for the next turn that has one.
    fn lost(&mut self, now: Option<Moment>, cause: &str) {
        let backoff = self.backoff.map_or(FIRST_BACKOFF, |last| (last * 2).min(MAX_BACKOFF));
        self.failures = self.failures.saturating_add(1);
        let lost = self.failures >= LOST_AFTER;
        tracing::warn!(
            operation = "workflow_queue_reconnect",
            cause,
            failures = self.failures,
            lost,
            retry_seconds = backoff.as_secs(),
            "The backend's workflow queue connection ended; reconnecting"
        );
        if lost {
            self.queue = None;
            self.loss = QueueLoss::ConnectionLost;
        }
        self.backoff = Some(backoff);
        self.retry_at = now.and_then(|now| now.checked_add(backoff).ok());
    }
}

#[cfg(test)]
#[path = "workflow_watch_tests.rs"]
mod tests;
