// SPDX-License-Identifier: AGPL-3.0-or-later
// Copyright (C) 2026 Artificial Sweetener and contributors
//! Bound independent desktop invocation facts without manufacturing coordinator authority.
//!
//! These inert values describe requests and protocol observations. Actual native
//! peer verification and retained election/claim admission belong to adapters.

/// Complete coordinator entry envelope, including its versioned header.
pub const MAX_ENTRY_FRAME_BYTES: usize = 65_536;
/// Coordinator entry envelope version.
pub const ENTRY_VERSION: u16 = 4;
/// Fixed coordinator header before the launch body.
pub const ENTRY_HEADER_BYTES: usize = 120;
/// Launch body reused by startup recovery and captured bootstrap.
pub const MAX_LAUNCH_BODY_BYTES: usize = MAX_ENTRY_FRAME_BYTES - ENTRY_HEADER_BYTES;

mod deadline;
mod errors;
mod identity;
mod input;

pub use deadline::EntrySetupBudget;
pub use errors::{EntryBudgetError, EntryOwnerDegradation, EntryRejection, EntryShapeError};
pub use identity::{
    EntryConnectionId, EntryDiscoveryPhase, EntryNativeIdentityFacts, EntryOperationId,
    EntryOutcome, EntryRequestId,
};
pub use input::{
    EntryArgumentsIter, EntryArgumentsView, EntryCanvasRendererView, EntryConnectionView,
    EntryEnvironmentView, EntryFrontendView, EntryLaunchParts, EntryLaunchRequest,
    EntryLaunchRequestView, EntryOriginalsReference, EntryWindowsPathView,
    MAX_ENTRY_ENVIRONMENT_UNITS, MAX_ENTRY_PATH_UNITS, MAX_ENTRY_REQUEST_ALLOCATION_BYTES,
};

#[cfg(test)]
mod tests;
