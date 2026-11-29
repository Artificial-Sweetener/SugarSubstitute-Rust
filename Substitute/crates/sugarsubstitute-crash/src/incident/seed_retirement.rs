// SPDX-License-Identifier: AGPL-3.0-or-later
// Copyright (C) 2026 Artificial Sweetener and contributors
//! Remove the seed of a run or coordinator that ended with nothing to report.
//!
//! Every window run and every coordinator publishes a seed so that its crash can be found
//! later. The store holds a bounded number of seeds, so a seed whose subject ended without a
//! crash to report is removed: a durable journal names the exact seed first, the seed is
//! deleted, and the journal is retired once the seed is proven gone.
use super::*;
use sugarsubstitute_contracts::{execution::JobContext, incident::IncidentKey};
use sugarsubstitute_supervision::diagnostic_storage::*;

impl IncidentRepository {
    /// Remove the seed of `key`. Returns false when there is no such seed.
    /// # Errors
    /// Preserves storage and codec causes; an interrupted removal leaves its journal for the
    /// next recovery to finish.
    pub fn retire_seed(
        &mut self,
        key: IncidentKey,
        context: &JobContext,
    ) -> Result<bool, IncidentStoreError> {
        self.namespace(key)?;
        let Some((revision, facts)) = self.find_seed(key, context)? else { return Ok(false) };
        let victim = IncidentFileFacts::new(facts.file_identity(), facts.sha256(), facts.bytes())?;
        let journal = encode_store_state(&IncidentStoreState::SeedRetirement(Box::new(
            SeedRetirementJournal::new(self.operation.key(), key, revision, victim),
        )))?;
        let plan = DiagnosticDispositionPlan::new(
            DiagnosticObject::Seed(key),
            key,
            revision,
            facts,
            self.operation.key(),
            DispositionIntent::SeedRetirement,
            super::codec_ledger::digest(&journal),
            DiagnosticObject::Seed(key),
            facts.sha256(),
        )?;
        let mut stage = self.storage.stage_disposition(plan, &self.operation, context)?;
        stage.write_chunk(&journal, context)?;
        stage.flush(context)?;
        let mut permit = self.storage.activate_disposition(
            &mut stage,
            DiagnosticPredecessor::Absent,
            &self.operation,
            context,
        )?;
        self.storage.inventory(&self.operation, context)?;
        let mut lease = self.storage.prepare_delete(&mut permit, &self.operation, context)?;
        self.storage.delete(&mut lease, &mut permit, &self.operation, context)?;
        self.storage.inventory(&self.operation, context)?;
        self.storage.retire_seed_disposition(&mut permit, &self.operation, context)?;
        Ok(true)
    }

    /// Finish one seed retirement an earlier process journalled but did not complete. Returns
    /// true when one was found and finished. Runs before anything else reads the store, so an
    /// interruption at any point is completed at the next start.
    /// # Errors
    /// A changed journal or seed, or uncertain native settlement, preserves the journal.
    pub fn recover_one_seed_retirement(
        &mut self,
        context: &JobContext,
    ) -> Result<bool, IncidentStoreError> {
        let inventory = self.inventory(context)?;
        let mut selected = None;
        for entry in
            inventory.entries().filter(|entry| entry.class() == DiagnosticEntryClass::Journal)
        {
            let (bytes, facts, index) = self.read_candidate(entry, context)?;
            let mut decode = self.storage.recovery_decode(&self.operation, context)?;
            let state = super::allocation::decode(&mut decode, || {
                super::decode_store_state(bytes.as_bytes())
            })?;
            drop(decode);
            drop(bytes);
            self.close_read(index, context)?;
            if let IncidentStoreState::SeedRetirement(journal) = state
                && selected.is_none()
            {
                selected = Some((*journal, facts.sha256()));
            }
        }
        drop(inventory);
        let Some((journal, journal_sha256)) = selected else { return Ok(false) };
        let victim = journal.victim();
        let plan = DiagnosticDispositionPlan::from_recorded(
            DiagnosticObject::Seed(journal.incident()),
            journal.incident(),
            journal.revision(),
            RecordedDiagnosticFileFacts::new(victim.identity(), victim.sha256(), victim.bytes())?,
            journal.operation(),
            DispositionIntent::SeedRetirement,
            journal_sha256,
            DiagnosticObject::Seed(journal.incident()),
            victim.sha256(),
        )?;
        let mut lease = self.storage.read(
            DiagnosticObject::Journal(journal.operation()),
            65536,
            &self.operation,
            context,
        )?;
        let present = self.find_seed(journal.incident(), context)?.is_some();
        let mut permit =
            self.storage.recover_seed_retirement(&mut lease, plan, &self.operation, context)?;
        if present {
            let mut victim = self.storage.prepare_delete(&mut permit, &self.operation, context)?;
            self.storage.delete(&mut victim, &mut permit, &self.operation, context)?;
        }
        self.storage.inventory(&self.operation, context)?;
        self.storage.retire_seed_disposition(&mut permit, &self.operation, context)?;
        Ok(true)
    }

    /// Retire one seed that an earlier coordinator run left with nothing to report: no summary,
    /// and no journal left that could still produce one. Window run seeds always qualify; the
    /// earlier coordinator runs' own seeds qualify only once `coordinators_checked` says their
    /// captures were read for a crash. Returns false when no such seed is left. Runs at launch
    /// after the capture recovery phases, so every crash an earlier run left is already
    /// published before its seed is judged.
    /// # Errors
    /// Preserves storage and codec causes.
    pub fn retire_one_stale_seed(
        &mut self,
        coordinators_checked: bool,
        context: &JobContext,
    ) -> Result<bool, IncidentStoreError> {
        let current = self.operation().owner();
        let inventory = self.inventory(context)?;
        if inventory.entries().any(|entry| entry.class() == DiagnosticEntryClass::Journal) {
            return Ok(false);
        }
        let mut stale = Vec::new();
        for entry in inventory.entries().filter(|entry| entry.class() == DiagnosticEntryClass::Seed)
        {
            let (bytes, _, index) = self.read_candidate(entry, context)?;
            let mut decode = self.storage.recovery_decode(&self.operation, context)?;
            let seed =
                super::allocation::decode(&mut decode, || super::decode_seed(bytes.as_bytes()))?;
            drop(decode);
            drop(bytes);
            self.reads.get_mut(index)?.bind_object(DiagnosticObject::Seed(seed.key()), context)?;
            self.close_read(index, context)?;
            let stale_window = matches!(seed.key().subject(),
                sugarsubstitute_contracts::incident::IncidentSubject::Desktop(run)
                    if run.owner != current);
            let stale_coordinator = coordinators_checked
                && super::historical_capture::predecessor_run(seed.key(), seed.stage(), current);
            if stale_window || stale_coordinator {
                stale.push(seed.key());
            }
        }
        drop(inventory);
        for key in stale {
            if self.find_summary(key, context)?.is_none() {
                return self.retire_seed(key, context);
            }
        }
        Ok(false)
    }

    /// The revision and file facts of the seed of `key`, when the store holds it.
    fn find_seed(
        &mut self,
        key: IncidentKey,
        context: &JobContext,
    ) -> Result<
        Option<(sugarsubstitute_contracts::incident::IncidentRevision, DiagnosticReadFacts)>,
        IncidentStoreError,
    > {
        let inventory = self.inventory(context)?;
        let mut found = None;
        for entry in inventory.entries().filter(|entry| entry.class() == DiagnosticEntryClass::Seed)
        {
            let (bytes, facts, index) = self.read_candidate(entry, context)?;
            let mut decode = self.storage.recovery_decode(&self.operation, context)?;
            let seed =
                super::allocation::decode(&mut decode, || super::decode_seed(bytes.as_bytes()))?;
            drop(decode);
            drop(bytes);
            self.reads.get_mut(index)?.bind_object(DiagnosticObject::Seed(seed.key()), context)?;
            self.close_read(index, context)?;
            if seed.key() == key {
                found = Some((seed.revision(), facts));
            }
        }
        Ok(found)
    }
}
