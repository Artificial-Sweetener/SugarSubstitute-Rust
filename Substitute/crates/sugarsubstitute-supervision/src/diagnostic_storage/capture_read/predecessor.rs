// SPDX-License-Identifier: AGPL-3.0-or-later
// Copyright (C) 2026 Artificial Sweetener and contributors
//! Open the capture generation an earlier coordinator of this installation left behind.
use super::*;
impl DiagnosticStorage {
    /// Prepare existing-only pins for the capture generation `predecessor` created at its start,
    /// so a crash dump it left can be reported at a later launch. Only an earlier coordinator of
    /// the current operation's namespace qualifies; the current Root supplies all authority.
    /// Output and all seven native slots are retained before any directory effect.
    /// # Errors
    /// A foreign or current coordinator, a missing or changed generation directory, capacity
    /// and original control failures reject; partial outputs stay owned.
    pub fn prepare_predecessor_capture_read(
        &mut self,
        source: &mut crate::ProtectedStorageRoot,
        predecessor: sugarsubstitute_contracts::lifecycle::CoordinatorKey,
        output: &mut Option<ProtectedCaptureReadLease>,
        operation: &DiagnosticStorageOperation,
        context: &JobContext,
    ) -> Result<(), DiagnosticStorageError> {
        let current = operation.key.owner();
        if output.is_some() || predecessor == current || predecessor.namespace != current.namespace
        {
            return Err(error(operation.key, Code::InvalidIdentity));
        }
        let mut state = self.check(operation, context)?;
        if state.data_mut()?.reads.len() + state.data_mut()?.capture_reads >= DIAGNOSTIC_READ_BOUND
            || state
                .data_mut()?
                .live_handles()
                .checked_add(7)
                .is_none_or(|count| count > DIAGNOSTIC_HANDLE_BOUND)
        {
            return Err(error(operation.key, Code::Capacity));
        }
        let original = state.data_mut()?.allocation.native_grant();
        drop(state);
        let origin =
            sugarsubstitute_contracts::crash::CaptureGenerationOrigin::Coordinator(predecessor);
        let owner = source
            .admit_recorded_capture_read(original, origin, context)
            .map_err(|cause| native(operation.key, Code::Admission, cause))?;
        let mut state = self.check(operation, context)?;
        if state.data_mut()?.reads.len() + state.data_mut()?.capture_reads >= DIAGNOSTIC_READ_BOUND
            || state
                .data_mut()?
                .live_handles()
                .checked_add(7)
                .is_none_or(|count| count > DIAGNOSTIC_HANDLE_BOUND)
        {
            return Err(error(operation.key, Code::Capacity));
        }
        state.data_mut()?.capture_reads += 1;
        state.data_mut()?.capture_handles += 7;
        *output = Some(ProtectedCaptureReadLease {
            owner,
            shared: Some(self.shared.clone()),
            operation: operation.key,
            reserved_handles: 7,
        });
        drop(state);
        source
            .prepare_recorded_capture_read_handles(
                &mut output.as_mut().ok_or_else(|| error(operation.key, Code::Closed))?.owner,
                origin,
                context,
            )
            .map_err(|cause| native(operation.key, Code::Read, cause))
    }
}
