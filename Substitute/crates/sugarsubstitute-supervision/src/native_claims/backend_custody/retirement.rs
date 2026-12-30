// SPDX-License-Identifier: AGPL-3.0-or-later
// Copyright (C) 2026 Artificial Sweetener and contributors
//! Keep every unresolved native family while progressing independent owned cleanup.
use super::source::State;
use crate::ClaimError;
use sugarsubstitute_contracts::{
    backend_custody::{BackendCustodyCommand, BackendCustodyReceipt},
    execution::{JobContext, Moment},
};
use sugarsubstitute_execution::backend_custody::{
    BackendCustodyCutoff, BackendCustodyMemory, BackendCustodyWake,
};

impl State {
    /// Preserve one first and at most eight secondary real causes under the fixed metadata.
    pub(super) fn fail(&mut self, cause: ClaimError) {
        if self.first.is_none() {
            self.first = Some(cause);
        } else if let Some(slot) = self.secondary.iter_mut().find(|slot| slot.is_none()) {
            *slot = Some(cause);
        } else {
            self.omissions = self.omissions.saturating_add(1);
        }
        self.failed = true;
    }
    /// Close admission once and latch the same original helper/registration cutoffs.
    pub(super) fn stop(&mut self, cutoff: BackendCustodyCutoff) -> Result<(), ClaimError> {
        if self.stopping {
            return Ok(());
        }
        self.stopping = true;
        self.stop_cutoff = Some(cutoff);
        for entry in self.registrations.iter_mut().flatten() {
            entry.stop(cutoff)?;
        }
        self.begin_containment()
    }
    /// Involuntary transport/owner loss preserves recovery capture even before wait delivery.
    /// Explicit authenticated ProfileStop/Finish retain their ordinary cleanup semantics.
    pub(super) fn stop_lost(&mut self) -> Result<(), ClaimError> {
        if self.stopping {
            return Ok(());
        }
        self.stopping = true;
        self.stop_cutoff = Some(BackendCustodyCutoff::Alone);
        for entry in self.registrations.iter_mut().flatten() {
            entry.owner_lost(BackendCustodyCutoff::Alone)?;
        }
        self.begin_containment()
    }
    /// Retain global helper custody through every fresh generation's capture phase.
    fn begin_containment(&self) -> Result<(), ClaimError> {
        if !self.stopping
            || self.registrations.iter().flatten().any(super::entry::Entry::capture_pending)
        {
            return Ok(());
        }
        let captured = self
            .registrations
            .iter()
            .flatten()
            .filter_map(super::entry::Entry::recovery_settle_until)
            .min();
        let cutoff = match (self.stop_cutoff.unwrap_or(BackendCustodyCutoff::Alone), captured) {
            (BackendCustodyCutoff::Given(until), Some(captured)) => {
                BackendCustodyCutoff::Given(until.min(captured))
            }
            (BackendCustodyCutoff::Alone, Some(captured)) => BackendCustodyCutoff::Given(captured),
            (cutoff, None) => cutoff,
        };
        self.control.cleanup(cutoff)?;
        Ok(())
    }
    /// Parent death and actual root waits select cleanup; neither proves Released.
    pub(super) fn progress(
        &mut self,
        context: &JobContext,
        _memory: &BackendCustodyMemory,
        wake: &BackendCustodyWake,
    ) -> Result<bool, ClaimError> {
        if self.parent.as_ref().is_some_and(|parent| parent.signaled()) {
            self.stop_lost()?;
        }
        if !self.stopping && !self.established && self.parent.is_some() && self.trial.ready()? {
            self.established = true;
            self.reply = Some(BackendCustodyReceipt::Established);
        }
        let mut failures: [Option<ClaimError>; 8] = std::array::from_fn(|_| None);
        let mut failure = None;
        for entry in self.registrations.iter_mut().flatten() {
            if !entry.cleaning() && entry.root_signaled() {
                // This family ended while its coordinator runs. The coordinator holds the claim
                // until its own clean-up is over, however long a slow disk makes that, so only
                // the coordinator, or its end, gives this one an end.
                entry.owner_lost(BackendCustodyCutoff::Given(Moment::OPEN_ENDED))?;
            }
            entry.advance_owner_loss()?;
            if !entry.cleaning() || entry.settled() {
                continue;
            }
            if let Err(cause) = entry.retire(context, wake) {
                if failure.is_none() {
                    failure = Some(cause);
                } else if let Some(slot) = failures.iter_mut().find(|slot| slot.is_none()) {
                    *slot = Some(cause);
                } else {
                    self.omissions = self.omissions.saturating_add(1);
                }
            }
        }
        // A handed-over family that has finished exiting has released its profile; its slot
        // is free for that profile's next window.
        for slot in &mut self.registrations {
            if slot.as_ref().is_some_and(|entry| entry.relinquished() && entry.settled()) {
                *slot = None;
            }
        }
        self.begin_containment()?;
        if let Some(cause) = failure {
            self.fail(cause.clone());
            for secondary in failures.into_iter().flatten() {
                self.fail(secondary);
            }
            return Err(cause);
        }
        if let Some(frame) = self.latest
            && let BackendCustodyCommand::ProfileStop { profile, .. } = frame.command
            && self
                .registrations
                .iter()
                .flatten()
                .any(|entry| entry.profile() == Some(profile) && entry.settled())
        {
            self.reply = Some(BackendCustodyReceipt::ProfileReleased(profile));
        }
        if let Some(frame) = self.latest
            && let BackendCustodyCommand::Stop { resource, .. } = frame.command
            && self
                .registrations
                .iter()
                .flatten()
                .any(|entry| entry.resource() == Some(resource) && entry.settled())
        {
            self.reply = Some(BackendCustodyReceipt::Released(resource));
        }
        if !self.stopping
            || self
                .registrations
                .iter()
                .flatten()
                .any(|entry| !entry.settled() && !entry.relinquished())
        {
            return Ok(false);
        }
        // Only families the coordinator handed over are still exiting. It is answered now and
        // closes; this helper keeps retiring them and settles once they are gone.
        if self.registrations.iter().flatten().any(|entry| !entry.settled()) {
            if self.finish_authorized
                && self.latest.is_some_and(|frame| {
                    matches!(frame.command, BackendCustodyCommand::Finish { .. })
                })
            {
                self.reply = Some(BackendCustodyReceipt::Finished);
            }
            return Ok(false);
        }
        // Settlement happens once. Its owner keeps calling until the transport's terminal
        // arrives; repeating it would read the parent again after retiring its watch and lose
        // how the parent ended.
        if self.settled {
            return Ok(true);
        }
        // A parent that ends closes its handles, and with them its end of the transport, before
        // Windows signals its exit. Settling in that gap would lose how it ended, so a parent
        // that sent no finish is waited for: its signal wakes this owner, and the helper's own
        // retirement cutoff still bounds a parent that never ends.
        if !self.finish_authorized && self.parent.as_ref().is_some_and(|parent| !parent.signaled())
        {
            return Ok(false);
        }
        let proof = self.control.proof()?;
        let exit = if self.finish_authorized {
            Some(sugarsubstitute_contracts::installation::HostExit::Finished)
        } else {
            match self.parent.as_mut() {
                Some(parent) if parent.signaled() => {
                    let exit = parent
                        .read_exit(&proof)
                        .map_err(|cause| ClaimError::new("custody_parent_exit", cause))?;
                    Some(sugarsubstitute_contracts::installation::HostExit::Ended(exit.exit_code))
                }
                _ => None,
            }
        };
        tracing::info!(
            operation = "custody_parent_ended",
            exit = ?exit,
            "Custody settled with how its parent ended"
        );
        self.host_exit = exit;
        if !self.trial.settle(proof.until(), exit)? {
            return Ok(false);
        }
        if let Some(parent) = &mut self.parent {
            parent
                .retire(&proof)
                .map_err(|cause| ClaimError::new("custody_parent_retire", cause))?;
        }
        self.parent = None;
        for output in self.transfers.iter_mut().flatten() {
            output.close()?;
        }
        self.transfers = [None, None];
        for output in self.handles.iter_mut().rev() {
            output.close()?;
        }
        self.handles.clear();
        self.settled = true;
        if self
            .latest
            .is_some_and(|frame| matches!(frame.command, BackendCustodyCommand::Finish { .. }))
        {
            self.reply = Some(BackendCustodyReceipt::Finished);
        }
        // The verified self-containment is an explicit process-lifetime capsule;
        // its original metadata remains held through actual headless process exit.
        Ok(true)
    }
}
