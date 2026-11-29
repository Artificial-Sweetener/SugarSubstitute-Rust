// SPDX-License-Identifier: AGPL-3.0-or-later
// Copyright (C) 2026 Artificial Sweetener and contributors
//! Report the crash an earlier coordinator of this installation left in its own capture.
//!
//! A coordinator publishes a `Supervisor` seed at the `Startup` stage once its crash capture is
//! registered. At a later launch, that seed names a run whose capture generation may hold the
//! dump of its own crash; nothing else survives a coordinator to report it. Recovery producer
//! seeds use the `SupervisorInitialization` stage and are recovered through their journals.
use super::*;
impl IncidentRepository {
    /// The earliest seed, by canonical name after `after`, of an earlier coordinator run of this
    /// installation that has no summary yet, with that name.
    /// # Errors
    /// Preserves storage and codec causes.
    pub fn next_predecessor_coordinator(
        &mut self,
        after: Option<[u8; 32]>,
        context: &JobContext,
    ) -> Result<Option<(IncidentKey, [u8; 32])>, IncidentStoreError> {
        let current = self.operation().owner();
        let inventory = self.inventory(context)?;
        let mut candidates = Vec::new();
        for entry in inventory.entries().filter(|entry| {
            entry.class() == DiagnosticEntryClass::Seed
                && after.is_none_or(|after| entry.name_digest() > after)
        }) {
            let digest = entry.name_digest();
            let (bytes, _, index) = self.read_candidate(entry, context)?;
            let mut decode = self.storage.recovery_decode(&self.operation, context)?;
            let seed = super::super::allocation::decode(&mut decode, || {
                super::super::decode_seed(bytes.as_bytes())
            })?;
            drop(decode);
            drop(bytes);
            self.reads.get_mut(index)?.bind_object(DiagnosticObject::Seed(seed.key()), context)?;
            self.close_read(index, context)?;
            if predecessor_run(seed.key(), seed.stage(), current) {
                candidates.push((digest, seed.key()));
            }
        }
        drop(inventory);
        candidates.sort_unstable_by_key(|(digest, _)| *digest);
        for (digest, key) in candidates {
            if self.find_summary(key, context)?.is_none() {
                return Ok(Some((key, digest)));
            }
        }
        Ok(None)
    }
    /// Publish the crash the earlier coordinator run `key` names, when its capture generation
    /// holds the finished dump of it. Without one the run ended without a native fault, and its
    /// seed is left for stale-seed retirement. A crash its custody helper already showed is
    /// published `acknowledged` at that time: kept with its dump and stacks, never shown again.
    /// All partial state is installed before effects and remains in output on failure.
    /// # Errors
    /// A key that is not an earlier coordinator run of this installation, a missing or changed
    /// generation, changed bytes and deadline failures preserve source custody.
    pub fn recover_predecessor_coordinator(
        &mut self,
        source: &CaptureRootSource,
        key: IncidentKey,
        observed_at: IncidentUtc,
        acknowledged: Option<IncidentUtc>,
        output: &mut HistoricalCaptureRecovery,
        context: &JobContext,
    ) -> Result<HistoricalCaptureRecoveryState, IncidentStoreError> {
        let current = self.operation().owner();
        let IncidentSubject::Supervisor(predecessor) = key.subject() else {
            return Err(IncidentStoreError::RecoveryConflict);
        };
        if output.operation.is_some()
            || predecessor == current
            || predecessor.namespace != current.namespace
        {
            return Err(IncidentStoreError::RecoveryConflict);
        }
        source.origin_root(&self.operation, context)?;
        output.operation = Some(self.operation());
        output.key = Some(key);
        let result = self.recover_predecessor_once(
            source,
            predecessor,
            observed_at,
            acknowledged,
            output,
            context,
        )?;
        output.state = Some(result);
        Ok(result)
    }
    fn recover_predecessor_once(
        &mut self,
        source: &CaptureRootSource,
        predecessor: sugarsubstitute_contracts::lifecycle::CoordinatorKey,
        observed_at: IncidentUtc,
        acknowledged: Option<IncidentUtc>,
        output: &mut HistoricalCaptureRecovery,
        context: &JobContext,
    ) -> Result<HistoricalCaptureRecoveryState, IncidentStoreError> {
        let key = output.key.ok_or(IncidentStoreError::RecoveryConflict)?;
        if self.find_summary(key, context)?.is_some() {
            return Ok(HistoricalCaptureRecoveryState::AlreadyPublished);
        }
        output.seed = self.predecessor_seed(key, observed_at, context)?;
        if output.seed.is_none() {
            return Ok(HistoricalCaptureRecoveryState::SeedUnavailable);
        }
        source.prepare_predecessor_finished(
            predecessor,
            &mut output.report,
            &mut self.storage,
            &self.operation,
            context,
        )?;
        self.publish_prepared_finished(key, observed_at, acknowledged, output, context)
    }
    fn predecessor_seed(
        &mut self,
        key: IncidentKey,
        now: IncidentUtc,
        context: &JobContext,
    ) -> Result<Option<IncidentSeed>, IncidentStoreError> {
        let current = self.operation().owner();
        let inventory = self.inventory(context)?;
        let mut found = None;
        for entry in inventory.entries().filter(|entry| entry.class() == DiagnosticEntryClass::Seed)
        {
            let (bytes, _, index) = self.read_candidate(entry, context)?;
            let mut decode = self.storage.recovery_decode(&self.operation, context)?;
            let seed = super::super::allocation::decode(&mut decode, || {
                super::super::decode_seed(bytes.as_bytes())
            })?;
            drop(decode);
            drop(bytes);
            self.reads.get_mut(index)?.bind_object(DiagnosticObject::Seed(seed.key()), context)?;
            self.close_read(index, context)?;
            if seed.key() == key {
                if found.is_some()
                    || seed.created() > now
                    || !predecessor_run(key, seed.stage(), current)
                {
                    return Err(IncidentStoreError::RecoveryConflict);
                }
                found = Some(seed);
            }
        }
        Ok(found)
    }
}
/// Whether a seed of `key` at `stage` is an earlier coordinator run of `current`'s installation.
pub(in crate::incident) fn predecessor_run(
    key: IncidentKey,
    stage: IncidentStage,
    current: sugarsubstitute_contracts::lifecycle::CoordinatorKey,
) -> bool {
    matches!(key.subject(), IncidentSubject::Supervisor(owner)
        if stage == IncidentStage::Startup
            && owner != current
            && owner.namespace == current.namespace)
}
