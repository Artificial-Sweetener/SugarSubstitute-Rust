// SPDX-License-Identifier: AGPL-3.0-or-later
// Copyright (C) 2026 Artificial Sweetener and contributors
//! A restart that waits for the workflow, followed to the window's own close: the fake child
//! states the queue the coordinator reported, and the host's close is the port observed.
use super::*;
use sugarsubstitute_application::workspace_session::close_save::CloseReason;
use sugarsubstitute_desktop::StartupWindowContent;

/// A host whose restart waits for a workflow the fake child reports as running.
fn waiting_host() -> BackendResult<StartupHost<Platform>> {
    let mut host = host()?;
    host.child.update_status = Some(Default::default());
    host.child.workflow_queue = Some(WorkflowQueue::Busy);
    assert!(!host.workflow_restart.request_after_workflow(WorkflowQueue::Busy));
    host.advance_workflow_restart()?;
    assert!(!host.closing, "a running workflow keeps the window open");
    Ok(host)
}

#[test]
fn a_waiting_restart_closes_the_window_once_the_queue_is_confirmed_idle() -> BackendResult<()> {
    let mut host = waiting_host()?;
    host.child.workflow_queue = Some(WorkflowQueue::Idle);
    host.advance_workflow_restart()?;
    assert!(host.closing, "the window's close started");
    assert_eq!(host.close_reason, CloseReason::RestartToApply);
    assert!(host.update_status().is_some_and(|status| status.failure().is_none()));
    Ok(())
}

#[test]
fn a_waiting_restart_never_closes_the_window_once_the_queue_is_unobserved() -> BackendResult<()> {
    for loss in [
        QueueLoss::UnreadableStatus,
        QueueLoss::ConnectionLost,
        QueueLoss::BackendChanged,
        QueueLoss::NotFollowed,
    ] {
        let mut host = waiting_host()?;
        host.child.workflow_queue = Some(WorkflowQueue::Unobserved(loss));
        host.advance_workflow_restart()?;
        assert!(!host.closing, "{loss:?}: the window closed without knowing the queue");
        assert_eq!(
            host.workflow_restart.dropped(),
            Some(loss),
            "the decision names what it lacked"
        );
        assert!(
            host.update_status().is_some_and(|status| status.failure().is_some()),
            "{loss:?}: the window shows that nothing was restarted"
        );
        host.child.workflow_queue = Some(WorkflowQueue::Idle);
        host.advance_workflow_restart()?;
        assert!(!host.closing, "{loss:?}: a later idle reading revived a dropped restart");
    }
    Ok(())
}
