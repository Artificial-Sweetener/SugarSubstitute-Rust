// SPDX-License-Identifier: AGPL-3.0-or-later
// Copyright (C) 2026 Artificial Sweetener and contributors
//! Publish facts only after the exact finite job has actually returned.
use super::*;
use sugarsubstitute_contracts::execution::{JobOutcome, TerminalKind};

/// What one finished job left behind in the native owner it worked on.
struct JobEnd {
    achieved: Option<ClaimObservation>,
    failure: Option<ClaimError>,
}
impl WindowsResourceClaims {
    /// Consume at most32 notifications through owner-retained typed jobs.
    /// Draining metadata does not acknowledge jobs or prove that native work stopped.
    pub fn consume(&mut self, batch: &CompletionBatch) -> Result<usize, ClaimError> {
        if batch.notifications.len() > 32 {
            return Err(ClaimError::invalid("claim_completion_bound"));
        }
        let mut matched = 0;
        for notice in &batch.notifications {
            let identity = (notice.scope_id, notice.job_id);
            let Some(index) = self.pending.iter().position(|entry| {
                entry
                    .as_ref()
                    .is_some_and(|entry| (entry.job.scope_id(), entry.job.spec().id) == identity)
            }) else {
                continue;
            };
            let completion =
                self.pending[index].as_mut().and_then(|entry| entry.job.try_take_completion());
            let Some(completion) = completion else {
                continue;
            };
            let Some(pending) = self.pending[index].take() else {
                return Err(ClaimError::invalid("claim_pending_identity"));
            };
            let kind = completion.outcome.kind();
            let end = self.actual(pending.action, completion.outcome);
            if matches!(pending.action, Action::Initialize) {
                self.entry_initialized_held.store(
                    kind == TerminalKind::Success
                        && end.failure.is_none()
                        && self.initialized
                        && self.open.load(Ordering::Acquire),
                    Ordering::Release,
                );
            }
            self.report(pending.target, kind, end);
            matched += 1;
        }
        Ok(matched)
    }
    /// Tell the end of one finished job.
    ///
    /// Work for one resolution or backend ends once: failed, achieved, or stopped with nothing
    /// achieved. Its cleanup cancels it, so a job can fail or still achieve its fact and be
    /// cancelled too; the cancellation says nothing more about it. It leaves every other claim
    /// alone, because a ComfyUI whose start failed or was cancelled can be started again.
    ///
    /// The coordinator's own work carries every claim. Whatever goes wrong with it is told
    /// besides what it achieved, and ends the admission of further claims.
    fn report(&mut self, target: ClaimTarget, kind: TerminalKind, end: JobEnd) {
        let coordinator = matches!(target, ClaimTarget::Coordinator);
        let stopped = matches!(
            kind,
            TerminalKind::Cancelled
                | TerminalKind::TimedOut
                | TerminalKind::Panicked
                | TerminalKind::Coalesced
        );
        if coordinator && (stopped || end.failure.is_some()) {
            self.close_admission();
        }
        let ended = end.failure.is_some() || end.achieved.is_some();
        if let Some(achieved) = end.achieved
            && (coordinator || end.failure.is_none())
        {
            self.events.push(achieved);
        }
        if let Some(cause) = end.failure {
            self.events.push(ClaimObservation::Failed { target: target.clone(), cause });
        }
        if stopped && (coordinator || !ended) {
            self.events.push(ClaimObservation::Stopped { target, kind });
        }
    }

    /// Adopt what the job left in its retained native owner.
    fn actual(&mut self, action: Action, outcome: JobOutcome<(), ClaimError>) -> JobEnd {
        let (achieved, failure) = self.native_end(action);
        let failure = failure.or(match outcome {
            JobOutcome::Failure(cause) => Some(cause),
            JobOutcome::Panicked(cause) => Some(ClaimError::new(
                "claim_worker_panic",
                std::io::Error::other(cause.as_str().to_owned()),
            )),
            _ => None,
        });
        JobEnd { achieved, failure }
    }

    /// Read the job's own fact and its recorded failure from the native owner it worked on.
    fn native_end(&mut self, action: Action) -> (Option<ClaimObservation>, Option<ClaimError>) {
        let missing = |stage| (None, Some(ClaimError::invalid(stage)));
        match action {
            Action::Initialize => {
                self.initialization_pending = false;
                let root = lock(&self.root.value);
                let mut achieved = None;
                if root.claimed {
                    self.owner = root.key;
                    self.initialized = true;
                    achieved = root.key.map(ClaimObservation::CoordinatorClaimed);
                }
                (achieved, lock(&self.root.failure).take())
            }
            Action::Resolve(index) => {
                let Some(entry) = self.resolutions[index].as_mut() else {
                    return missing("resolution_completion_identity");
                };
                entry.pending = false;
                let proof = lock(&entry.shared.value).take().map(Arc::new);
                let failure = lock(&entry.shared.failure).take();
                entry.failed = failure.is_some() || proof.as_ref().is_none_or(|proof| !proof.ready);
                entry.proof = proof;
                let resolved =
                    (!entry.failed).then(|| ClaimObservation::LaunchResolved(entry.ticket.clone()));
                (resolved, failure)
            }
            Action::Claim(index) => {
                let Some(entry) = self.backends[index].as_mut() else {
                    return missing("backend_completion_identity");
                };
                entry.pending = false;
                entry.claimed = lock(&entry.shared.value).claimed;
                let failure = lock(&entry.shared.failure).take();
                entry.failed = failure.is_some() || !entry.claimed;
                let claimed =
                    entry.claimed.then_some(ClaimObservation::BackendClaimed(entry.resource));
                (claimed, failure)
            }
            Action::Retire(index) => {
                let Some(entry) = self.resolutions[index].as_mut() else {
                    return missing("retire_completion_identity");
                };
                entry.pending = false;
                let mut retired = None;
                if entry.proof.as_ref().is_some_and(|proof| lock(&proof.handles).is_empty()) {
                    retired = Some(ClaimObservation::ResolutionRetired(entry.ticket.clone()));
                    self.resolutions[index] = None;
                }
                (retired, None)
            }
            Action::Release(index) => {
                let Some(entry) = self.backends[index].as_mut() else {
                    return missing("release_completion_identity");
                };
                entry.pending = false;
                let failure = lock(&entry.shared.failure).take();
                let mut released = None;
                if lock(&entry.shared.value).released {
                    released = Some(ClaimObservation::BackendReleased(entry.resource));
                    self.backends[index] = None;
                }
                (released, failure)
            }
            Action::Close => {
                let root = lock(&self.root.value);
                let mut closed = None;
                if root.pool.is_none() && root.handles.is_empty() && root.coordinator.is_none() {
                    self.closed = true;
                    closed = Some(ClaimObservation::NativeClaimsClosed);
                }
                (closed, lock(&self.root.failure).take())
            }
        }
    }
}
