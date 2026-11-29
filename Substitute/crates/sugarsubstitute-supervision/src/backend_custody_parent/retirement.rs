// SPDX-License-Identifier: AGPL-3.0-or-later
// Copyright (C) 2026 Artificial Sweetener and contributors
//! Correlate checked resource and witness retirement under their original cutoffs.
use super::*;
use sugarsubstitute_contracts::lifecycle::ResourceKey;
/// Passive facts about the original Finish request; none authorizes native work.
#[derive(Clone, Copy, Debug, Eq, PartialEq)]
pub enum BackendCustodyFinishStatus {
    /// A callback currently owns state or the original owner has retired.
    Unavailable,
    /// The actual request owner has not allocated a Finish nonce.
    Unissued,
    /// The original semantic request was queued with this unchanged nonce.
    Issued(u64),
}
#[derive(Clone, Copy)]
pub(super) struct Registration {
    pub(super) resource: ResourceKey,
    pub(super) stop: Option<(Moment, Option<u64>)>,
    pub(super) released: Option<ReceiptFacts>,
}
impl BackendCustodyParent {
    /// Borrow the actual original Finish nonce without consuming facts or checking fresh admission.
    /// A temporarily borrowed callback state remains unknown rather than implying no request.
    pub fn finish_status(&self) -> BackendCustodyFinishStatus {
        self.state
            .as_ref()
            .and_then(|owner| {
                lock(owner).as_ref().map(|state| {
                    state.finish.as_ref().and_then(finish::Finish::nonce).map_or(
                        BackendCustodyFinishStatus::Unissued,
                        BackendCustodyFinishStatus::Issued,
                    )
                })
            })
            .unwrap_or(BackendCustodyFinishStatus::Unavailable)
    }
    /// Whether the helper took over a closing family that was still exiting. Such a helper
    /// keeps running after it answers Finished, until that family is gone.
    pub fn handed_over(&self) -> bool {
        self.state
            .as_ref()
            .is_some_and(|owner| lock(owner).as_ref().is_some_and(|state| state.handed_over))
    }
    /// Request actual same-generation release after the parent writer is closed.
    /// Returns true only for no adopted registration or its correlated Released receipt.
    /// # Errors
    /// Preserves original admission/protocol causes and rejects foreign or renewed cleanup.
    pub fn advance_resource_release(
        &self,
        execution: &sugarsubstitute_execution::ExecutionClient,
        resource: ResourceKey,
        until: Moment,
    ) -> Result<bool, BackendCustodyParentFailure> {
        if resource.owner != self.key().owner() || !self.matches_execution(execution) {
            return Err(self.failure(reject("custody_release_owner")));
        }
        self.consume(
            NonZeroUsize::new(32).ok_or_else(|| self.failure(reject("custody_release_bound")))?,
        )?;
        Ok(self
            .try_access(|state| {
                let Some(at) = state
                    .registrations
                    .iter()
                    .position(|slot| slot.is_some_and(|entry| entry.resource == resource))
                else {
                    return Ok(!state.pending.is_some_and(|(frame, _)| {
                        matches!(frame.command,
                    BackendCustodyCommand::Prepare { resource: actual, .. } if actual == resource)
                    }));
                };
                let entry = state.registrations[at]
                    .as_mut()
                    .ok_or_else(|| reject("custody_release_registration"))?;
                if entry.stop.is_some_and(|(original, _)| original != until) {
                    return Err(reject("custody_release_renewed"));
                }
                if entry.released.is_some() {
                    return Ok(true);
                }
                let stop = entry.stop.get_or_insert((until, None));
                if let Some(facts) = state.receipt {
                    if facts.receipt.expand(facts.key.owner()) == BackendCustodyReceipt::Released(resource)
                        && stop.1 == Some(facts.nonce)
                    {
                        state.receipt = None;
                        entry.released = Some(facts);
                        return Ok(true);
                    }
                    if matches!(facts.receipt.expand(facts.key.owner()), BackendCustodyReceipt::Prepared(actual)
                    | BackendCustodyReceipt::Root(actual) if actual == resource)
                    {
                        // The original creator has finished. Its unacknowledged remote
                        // outputs remain retained until actual helper exit.
                        state.receipt = None;
                    }
                }
                if stop.1.is_none() && state.pending.is_none() && state.receipt.is_none() {
                    // Cached release observations remain valid after helper exit.
                    // Only a new Stop command requires a live transport and cutoff.
                    self.storage.check()?;
                    let counter = execution.encode_lifecycle_deadline(until).map_err(|cause| {
                        NativeObservationError::new("custody_release_counter", cause)
                    })?;
                    let nonce =
                        state.nonce.checked_add(1).ok_or_else(|| reject("custody_parent_nonce"))?;
                    state.nonce = nonce;
                    state.pending = Some((
                        BackendCustodyFrame {
                            key: self.key(),
                            nonce,
                            command: BackendCustodyCommand::Stop {
                                resource,
                                until_ticks: counter.ticks(),
                                frequency: counter.frequency(),
                            },
                        },
                        until,
                    ));
                    stop.1 = Some(nonce);
                    state.advance()?;
                }
                Ok(false)
            })?
            .unwrap_or(false))
    }
    /// Borrow only the real sealed release for the exact retained resource generation.
    pub(crate) fn release_acknowledgement(
        &self,
        resource: ResourceKey,
    ) -> Option<BackendCustodyAcknowledgement> {
        self.state
            .as_ref()
            .and_then(|owner| {
                lock(owner).as_ref().and_then(|state| {
                    state
                        .registrations
                        .iter()
                        .flatten()
                        .find(|entry| entry.resource == resource)
                        .and_then(|entry| entry.released)
                })
            })
            .map(|facts| BackendCustodyAcknowledgement { facts, parent: self.clone() })
    }
    /// Finish the one original witness after all managed writers are closed.
    /// Returns true only after the same nonce's actual Finished receipt.
    /// # Errors
    /// Preserves actual transport errors and rejects changed original cleanup deadlines.
    pub fn advance_finish(
        &self,
        execution: &sugarsubstitute_execution::ExecutionClient,
        until: Moment,
    ) -> Result<bool, BackendCustodyParentFailure> {
        if !self.matches_execution(execution) {
            return Err(self.failure(reject("custody_finish_owner")));
        }
        self.consume(
            NonZeroUsize::new(32).ok_or_else(|| self.failure(reject("custody_finish_bound")))?,
        )?;
        Ok(self
            .try_access(|state| {
                if state.finish.is_none()
                    && state.registrations.iter().flatten().any(|entry| entry.released.is_none())
                {
                    return Ok(false);
                }
                let finish = state.finish.get_or_insert_with(|| finish::Finish::new(until));
                let progress = finish.advance(
                    self.key(),
                    until,
                    finish::Exchange {
                        next_nonce: &mut state.nonce,
                        pending: &mut state.pending,
                        receipt: &mut state.receipt,
                        io_pending: state.write.is_some() || state.read.is_some(),
                    },
                    || {
                        self.storage.check()?;
                        execution.encode_lifecycle_deadline(until).map_err(|cause| {
                            NativeObservationError::new("custody_finish_counter", cause)
                        })
                    },
                )?;
                if progress == finish::Progress::Queued {
                    state.advance()?;
                }
                Ok(progress == finish::Progress::Finished)
            })?
            .unwrap_or(false))
    }
}

#[cfg(test)]
#[path = "release_tests.rs"]
mod tests;
