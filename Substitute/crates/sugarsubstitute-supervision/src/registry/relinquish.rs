// SPDX-License-Identifier: AGPL-3.0-or-later
// Copyright (C) 2026 Artificial Sweetener and contributors
//! Hand a closing family to the custody helper that holds its Job, without waiting for it.
//!
//! A force-terminated process can take seconds to finish exiting while its disk I/O drains.
//! The backend custody helper holds its own duplicate of the family's Job and finishes the
//! family's retirement after the coordinator has closed, so the coordinator stops waiting:
//! its next cleanup step closes this registry's handles whatever still runs (the helper's
//! duplicate keeps the Job, and its kill-on-close, alive), and its outstanding exit watches
//! end as cancelled, which settles the record.
use super::*;

impl WindowsProcessRegistry {
    /// Stop waiting for the stopping family `key`: a desktop family whose force-termination
    /// succeeded, or the custody helper's own family once it answered Finished.
    /// # Errors
    /// A foreign, stale, unstopped or already settled record, or any other family, is refused.
    pub fn relinquish(&mut self, key: ProcessKey) -> Result<(), RegistryAdmissionError> {
        let index = self.index(key)?;
        let record = self.records[index].as_mut().ok_or(RegistryAdmissionError::Stale)?;
        if record.stop.is_none() || record.settled {
            return Err(RegistryAdmissionError::Closed);
        }
        let eligible = match record.ticket.binding {
            FamilyBinding::Desktop(_) => record.forced,
            FamilyBinding::BackendCustody(_) => true,
            _ => false,
        };
        if !eligible {
            return Err(RegistryAdmissionError::Closed);
        }
        {
            let mut native = lock(&record.shared.native);
            if native.relinquished {
                return Ok(());
            }
            native.relinquished = true;
            if let Some(family) = native.family.as_mut() {
                family.closure_committed = true;
            }
        }
        for watch in [&record.root_watch, &record.member_watch].into_iter().flatten() {
            watch.cancel();
        }
        // The committed closure is a new fact for the next cleanup step to act on.
        record.cleanup_progress = CleanupProgress::Unobserved;
        tracing::info!(operation = "registry_family_relinquished", process = ?key,
            "The custody helper finishes this closing family; the coordinator stops waiting");
        Ok(())
    }
}
