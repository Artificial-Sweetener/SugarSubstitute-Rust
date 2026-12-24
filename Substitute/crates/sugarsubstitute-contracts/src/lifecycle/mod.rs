// SPDX-License-Identifier: AGPL-3.0-or-later
// Copyright (C) 2026 Artificial Sweetener and contributors
//! Define in-process supervision facts without native handles or authentication claims.
//! IPC, native containment and process registry adapters remain separate boundaries.
mod backend_binding;
mod desktop_exit;
mod error;
mod identity;
mod resource;
mod watchdog;
pub use backend_binding::BackendBindingDigest;
pub use desktop_exit::{CompletionIntent, DesktopExitKind, DesktopObservation, ShutdownBudget};
pub use error::{LifecycleFailure, LifecycleFailureCode, LifecycleRejection, RejectedObservation};
pub use identity::{
    ConnectionId, CoordinatorEpoch, CoordinatorKey, IdentityError, InstanceId, LeaseId, LeaseKey,
    NamespaceId, ProcessId, ProcessKey, RequestId, ResourceGeneration, ResourceId, ResourceKey,
    RunGeneration, RunKey, ShutdownId,
};
pub use resource::{
    BackendTarget, ClientBinding, ClientRegistration, GrantedResourceInvalidation,
    GrantedResourceReplacement, RequestOutcome, ResourceCommand, ResourceEffect,
    ResourceObservation, ResourceReply, ResourceRequest, ResourceTransition, RunEnrollment,
};
pub use watchdog::{
    UI_CHALLENGE_CADENCE, UI_SUSPICION_THRESHOLD, UiChallengeId, UiChallengeKey,
    UiWatchdogActivity, UiWatchdogEffect, UiWatchdogObservation,
};

/// What the coordinator observes of the backend's workflow queue.
#[derive(Clone, Copy, Debug, Eq, PartialEq)]
pub enum WorkflowQueue {
    /// No workflow is queued or running.
    Idle,
    /// A workflow is queued or running.
    Busy,
    /// The coordinator cannot say what the queue holds, for the reason given.
    Unobserved(QueueLoss),
}

/// Why the coordinator cannot say what the backend's workflow queue holds.
#[derive(Clone, Copy, Debug, Default, Eq, PartialEq)]
pub enum QueueLoss {
    /// No backend is being followed, or the followed backend has not stated its queue yet.
    #[default]
    NotFollowed,
    /// The connection to the backend's queue failed or closed too often to trust the last reading.
    ConnectionLost,
    /// The backend answers at another origin than the one last followed, and has not stated its
    /// queue there yet.
    BackendChanged,
    /// The backend stated its queue in a form this host cannot read.
    UnreadableStatus,
}
