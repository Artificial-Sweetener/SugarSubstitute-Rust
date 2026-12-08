// SPDX-License-Identifier: AGPL-3.0-or-later
// Copyright (C) 2026 Artificial Sweetener and contributors

//! Return an admitted peak-byte reservation only after its final retained guard.

use crate::{
    admission::{Core, State},
    scope::lock,
};
use std::sync::Arc;
use sugarsubstitute_contracts::execution::{
    CancelControl, JobId, JobSpec, MemoryRelease, Operation, ScopeId,
};

/// One admitted reservation still charged to the budget: its job may have finished, but a
/// retained guard (a claim or result it handed on) has not yet returned the bytes.
#[derive(Clone, Copy, Debug, Eq, PartialEq)]
pub struct HeldMemory {
    /// The job whose reservation this is.
    pub job: JobId,
    /// The scope the job was admitted into.
    pub scope: ScopeId,
    /// The use case that submitted the job.
    pub operation: Operation,
    /// Reserved bytes, returned all at once when the final guard drops.
    pub bytes: u64,
}

/// The budget and every reservation charged to it at one moment, for diagnostics.
#[derive(Clone, Debug, Eq, PartialEq)]
pub struct MemoryHoldings {
    /// The owner's whole reservation budget in bytes.
    pub limit_bytes: u64,
    /// Bytes currently charged; the sum of `held`.
    pub charged_bytes: u64,
    /// Charged reservations, in no particular order.
    pub held: Vec<HeldMemory>,
}

impl State {
    /// Charge an admitted job's reservation to the budget, its scope and the holdings ledger.
    pub(crate) fn charge(&mut self, scope_id: ScopeId, spec: &JobSpec) {
        self.bytes += spec.reservation_bytes;
        if let Some(stored) = self.scopes.get_mut(&scope_id) {
            stored.bytes += spec.reservation_bytes;
        }
        self.held.insert(
            spec.id,
            HeldMemory {
                job: spec.id,
                scope: scope_id,
                operation: spec.operation,
                bytes: spec.reservation_bytes,
            },
        );
    }
}

impl crate::ExecutionClient {
    /// Report which admitted reservations hold the budget now. Diagnostics only: the answer is
    /// stale as soon as the owner admits or releases work.
    pub fn memory_holdings(&self) -> MemoryHoldings {
        let state = lock(&self.core.state);
        MemoryHoldings {
            limit_bytes: state.byte_limit,
            charged_bytes: state.bytes,
            held: state.held.values().copied().collect(),
        }
    }
}

pub(crate) struct Release {
    pub(crate) core: Arc<Core>,
    pub(crate) scope_id: ScopeId,
    pub(crate) job_id: JobId,
}

impl MemoryRelease for Release {
    fn release(&self, bytes: u64) {
        let (observation, detached) = {
            let mut state = lock(&self.core.state);
            let observation =
                state.jobs.get_mut(&self.job_id).and_then(|record| record.memory.take());
            #[cfg(any(windows, test))]
            let permanent =
                state.jobs.get(&self.job_id).is_some_and(|record| record.process_capture.is_some());
            #[cfg(not(any(windows, test)))]
            let permanent = false;
            let detached = if permanent { state.jobs.remove(&self.job_id) } else { None };
            (observation, detached)
        };
        // The weak record cannot prolong its control storage beyond byte reclaim.
        // Dropping it outside Core invokes no provider or final admitted lease.
        drop(observation);
        drop(detached);
        {
            let core = &self.core;
            let mut state = lock(&core.state);
            state.bytes -= bytes;
            state.held.remove(&self.job_id);
            let scope_released = if let Some(scope) = state.scopes.get_mut(&self.scope_id) {
                scope.bytes -= bytes;
                scope.bytes == 0 && scope.cancel.is_requested()
            } else {
                false
            };
            Core::retire_scopes(&mut state);
            let wake = core.capacity_ready(&mut state);
            // A canceled owner may be waiting for its final retained result guard, even
            // when no later admission requested memory. Reuse the same coalesced mailbox.
            let wake = wake
                || (scope_released && !state.stopping && core.select_capacity_wake(&mut state));
            drop(state);
            core.deliver_capacity_wake(wake);
            core.changed();
        }
    }
}

#[cfg(test)]
#[path = "memory_tests.rs"]
mod tests;
