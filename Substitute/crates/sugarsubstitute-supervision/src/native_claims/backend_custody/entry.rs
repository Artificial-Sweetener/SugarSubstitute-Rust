// SPDX-License-Identifier: AGPL-3.0-or-later
// Copyright (C) 2026 Artificial Sweetener and contributors
//! Share the original64 native witness slots across explicit backend/profile purposes.
use super::{profile_registration::ProfileRegistration, registration::Registration};
use crate::ClaimError;
use sugarsubstitute_contracts::{
    backend_custody::ProfileCustodyKey,
    execution::{JobContext, Moment},
    lifecycle::ResourceKey,
};
use sugarsubstitute_execution::backend_custody::{BackendCustodyCutoff, BackendCustodyWake};
pub(super) enum Entry {
    Backend(Box<Registration>),
    Profile(Box<ProfileRegistration>),
}
impl Entry {
    pub(super) fn resource(&self) -> Option<ResourceKey> {
        match self {
            Self::Backend(value) => Some(value.resource()),
            Self::Profile(_) => None,
        }
    }
    pub(super) fn profile(&self) -> Option<ProfileCustodyKey> {
        match self {
            Self::Profile(value) => Some(value.key()),
            Self::Backend(_) => None,
        }
    }
    pub(super) fn stop(&mut self, cutoff: BackendCustodyCutoff) -> Result<(), ClaimError> {
        match self {
            Self::Backend(value) => value.stop(cutoff),
            Self::Profile(value) => value.stop(cutoff),
        }
    }
    pub(super) fn owner_lost(&mut self, cutoff: BackendCustodyCutoff) -> Result<(), ClaimError> {
        match self {
            Self::Backend(value) => value.stop(cutoff),
            Self::Profile(value) => value.owner_lost(cutoff),
        }
    }
    pub(super) fn advance_owner_loss(&mut self) -> Result<(), ClaimError> {
        match self {
            Self::Backend(_) => Ok(()),
            Self::Profile(value) => value.advance_owner_loss(),
        }
    }
    pub(super) fn capture_pending(&self) -> bool {
        matches!(self, Self::Profile(value) if value.capture_pending())
    }
    pub(super) fn recovery_settle_until(&self) -> Option<Moment> {
        match self {
            Self::Backend(_) => None,
            Self::Profile(value) => value.recovery_settle_until(),
        }
    }
    pub(super) fn root_signaled(&self) -> bool {
        match self {
            Self::Backend(value) => value.root_signaled(),
            Self::Profile(value) => value.root_signaled(),
        }
    }
    pub(super) fn cleaning(&self) -> bool {
        match self {
            Self::Backend(value) => value.cleaning(),
            Self::Profile(value) => value.cleaning(),
        }
    }
    /// A profile family the coordinator handed over; the helper finishes it alone.
    pub(super) fn relinquished(&self) -> bool {
        self.relinquished_until().is_some()
    }
    /// The coordinator's cutoff for a family it handed over.
    pub(super) fn relinquished_until(
        &self,
    ) -> Option<sugarsubstitute_contracts::execution::Moment> {
        match self {
            Self::Profile(value) => value.relinquished_until(),
            Self::Backend(_) => None,
        }
    }
    pub(super) fn settled(&self) -> bool {
        match self {
            Self::Backend(value) => value.settled(),
            Self::Profile(value) => value.settled(),
        }
    }
    pub(super) fn retire(
        &mut self,
        context: &JobContext,
        wake: &BackendCustodyWake,
    ) -> Result<bool, ClaimError> {
        match self {
            Self::Backend(value) => value.retire(context, wake),
            Self::Profile(value) => value.retire(context, wake),
        }
    }
}
