// SPDX-License-Identifier: AGPL-3.0-or-later
// Copyright (C) 2026 Artificial Sweetener and contributors
//! Hold a restart to apply an update until the backend's running workflow finishes.
//!
//! The coordinator reports the backend's workflow queue with every update status. A restart
//! asked for after the workflow waits while the queue is busy and starts the normal close once
//! the queue reads idle. The page offers that choice only while it sees a workflow running, so
//! such a request that meets an unobserved queue was decided on a reading the host no longer
//! has. It is dropped, exactly as a waiting restart is when the coordinator loses track of the
//! queue, rather than risk ending a workflow, and the window says so. The decision keeps why
//! the queue was unobserved. Only a restart asked for now closes whatever the queue holds.
use sugarsubstitute_contracts::lifecycle::{QueueLoss, WorkflowQueue};
use sugarsubstitute_contracts::update::{
    attempt::{AttemptOutcome, AttemptPhase, UpdateReport},
    status::UpdateStatus,
};

use super::{StartupBackend, StartupHost};

impl<B: StartupBackend> StartupHost<B> {
    /// Start the close that restarts to apply the prepared update.
    pub(super) fn restart_to_apply(&mut self) -> Result<(), Box<dyn std::error::Error>> {
        self.request_close(
            sugarsubstitute_application::workspace_session::close_save::CloseReason::RestartToApply,
        )
    }

    /// Start a waiting restart once the backend's workflow finished. Called every turn.
    pub(super) fn advance_workflow_restart(&mut self) -> Result<(), Box<dyn std::error::Error>> {
        if !self.closing && self.workflow_restart.advance(self.child.workflow_queue()) {
            self.restart_to_apply()?;
        }
        Ok(())
    }
}

/// Whether a restart waits for the workflow, or was dropped because the queue was unobserved.
#[derive(Debug, Default)]
pub(super) struct WorkflowRestart {
    waiting: bool,
    dropped: Option<QueueLoss>,
}
impl WorkflowRestart {
    /// The user asked to restart now, whatever the queue holds: the close starts.
    #[cfg(any(test, all(windows, feature = "windows-native-host")))]
    pub(super) fn request_now(&mut self) {
        self.waiting = false;
        self.dropped = None;
    }

    /// The user asked to restart once the running workflow finishes, with the queue reading
    /// `queue`. True when nothing runs and the close starts now. False when the restart waits
    /// for the workflow, or was dropped because the queue is unobserved.
    #[cfg(any(test, all(windows, feature = "windows-native-host")))]
    pub(super) fn request_after_workflow(&mut self, queue: WorkflowQueue) -> bool {
        self.request_now();
        match queue {
            WorkflowQueue::Idle => true,
            WorkflowQueue::Busy => {
                self.waiting = true;
                false
            }
            WorkflowQueue::Unobserved(loss) => {
                self.drop_for(loss);
                false
            }
        }
    }

    /// Why the last restart was dropped, until the user asks again.
    #[cfg(test)]
    pub(super) fn dropped(&self) -> Option<QueueLoss> {
        self.dropped
    }

    /// Whether a restart waits for the running workflow to finish, as the page's Updates entry
    /// shows it.
    #[cfg(all(windows, any(feature = "windows-native-host", test)))]
    pub(super) fn waiting(&self) -> bool {
        self.waiting
    }

    /// Adopt the newest queue. True once when a waiting restart may start the close.
    pub(super) fn advance(&mut self, queue: WorkflowQueue) -> bool {
        if !self.waiting {
            return false;
        }
        match queue {
            WorkflowQueue::Busy => false,
            WorkflowQueue::Idle => {
                self.waiting = false;
                true
            }
            WorkflowQueue::Unobserved(loss) => {
                self.drop_for(loss);
                false
            }
        }
    }

    /// Give up the restart because the queue is unobserved for `loss`.
    fn drop_for(&mut self, loss: QueueLoss) {
        tracing::warn!(
            operation = "restart_after_workflow_dropped",
            queue = ?loss,
            "The workflow queue is unobserved for a restart after the workflow; nothing was restarted"
        );
        self.waiting = false;
        self.dropped = Some(loss);
    }

    /// `status` as the window shows it: a dropped restart reads as a failed attempt to start
    /// the prepared version, with `reason` as its cause, until the user asks again.
    pub(super) fn presented(&self, mut status: UpdateStatus, reason: &str) -> UpdateStatus {
        if self.dropped.is_some() {
            let version = status.ready().map(str::to_owned);
            status.finish(
                Some(AttemptOutcome::Failed(UpdateReport {
                    version,
                    phase: AttemptPhase::Applying,
                    causes: vec![reason.to_owned()],
                })),
                0,
            );
        }
        status
    }
}

#[cfg(test)]
mod tests {
    use super::*;

    const LOSSES: [QueueLoss; 4] = [
        QueueLoss::NotFollowed,
        QueueLoss::ConnectionLost,
        QueueLoss::BackendChanged,
        QueueLoss::UnreadableStatus,
    ];

    fn failure(restart: &WorkflowRestart) -> Option<(AttemptPhase, Vec<String>)> {
        let shown = restart.presented(UpdateStatus::default(), "Nothing was restarted.");
        shown.failure().map(|report| (report.phase, report.causes.clone()))
    }

    #[test]
    fn a_restart_waits_for_a_busy_queue_and_closes_once_it_is_idle() {
        let mut restart = WorkflowRestart::default();
        assert!(
            restart.request_after_workflow(WorkflowQueue::Idle),
            "an idle queue closes at once"
        );
        assert!(!restart.advance(WorkflowQueue::Idle), "nothing waits after an immediate close");
        assert!(!restart.request_after_workflow(WorkflowQueue::Busy));
        assert!(!restart.advance(WorkflowQueue::Busy));
        assert!(restart.advance(WorkflowQueue::Idle));
        assert!(!restart.advance(WorkflowQueue::Idle), "the close starts once");
    }

    #[test]
    fn losing_the_queue_while_waiting_drops_the_restart_visibly_until_asked_again() {
        for loss in LOSSES {
            let mut restart = WorkflowRestart::default();
            assert!(!restart.request_after_workflow(WorkflowQueue::Busy));
            assert!(!restart.advance(WorkflowQueue::Unobserved(loss)));
            assert_eq!(restart.dropped(), Some(loss), "the decision keeps why it gave up");
            assert!(!restart.advance(WorkflowQueue::Idle), "a dropped restart never closes later");
            assert_eq!(
                failure(&restart),
                Some((AttemptPhase::Applying, vec!["Nothing was restarted.".into()]))
            );
            restart.request_now();
            assert_eq!(restart.dropped(), None, "asking again now closes and clears the failure");
            assert_eq!(failure(&restart), None);
        }
    }

    #[test]
    fn a_restart_after_the_workflow_never_starts_on_an_unobserved_queue() {
        for loss in LOSSES {
            let mut restart = WorkflowRestart::default();
            assert!(
                !restart.request_after_workflow(WorkflowQueue::Unobserved(loss)),
                "{loss:?}: the host cannot tell whether a workflow runs"
            );
            assert_eq!(restart.dropped(), Some(loss));
            assert!(failure(&restart).is_some(), "the window says nothing was restarted");
            assert!(
                !restart.advance(WorkflowQueue::Idle),
                "nothing waits on a queue nobody observed, so a later idle reading starts nothing"
            );
            assert!(
                restart.request_after_workflow(WorkflowQueue::Idle),
                "asking again once the queue is known idle closes"
            );
            assert_eq!(restart.dropped(), None);
        }
    }
}
