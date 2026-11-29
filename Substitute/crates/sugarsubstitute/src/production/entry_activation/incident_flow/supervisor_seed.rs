// SPDX-License-Identifier: AGPL-3.0-or-later
// Copyright (C) 2026 Artificial Sweetener and contributors
//! Publish the coordinator's own seed as soon as its crash capture is registered.
//!
//! A native crash of the coordinator writes a dump to its own capture database. At the next
//! launch, recovery finds this seed, looks in that database and shows the report when the dump
//! is there, as an application that crashed is reported at its next start; a run that left no
//! dump has its seed retired. The seed's `Startup` stage tells it from a recovery producer's.
use super::*;
use sugarsubstitute_contracts::incident::{IncidentKey, IncidentStage, IncidentSubject};

impl IncidentFlow {
    /// Publish the coordinator's seed once; true once it is durably published. The window's
    /// seed waits for it in the one seed slot, so the coordinator is covered before any window.
    pub(in crate::production::entry_activation) fn supervisor_seed_ready(
        &mut self,
        capture: &CaptureRegistration,
        backend: &mut CoordinatorBackend,
        resources: &mut EntryResources<'_>,
        until: Moment,
    ) -> Result<bool> {
        if self.supervisor_seeded {
            return Ok(true);
        }
        let owner = resources.authority.key().ok_or("Actual incident coordinator missing")?;
        let key = IncidentKey::new(IncidentSubject::Supervisor(owner));
        match &self.seed {
            Some(active) if active.key != key => return Ok(false),
            Some(_) => {}
            None => {
                if self.recovery.scanning()
                    || !self.transactions.available()
                    || !self.host.prepared()
                    || self.host.next_effect()?.is_some()
                {
                    return Ok(false);
                }
                let Some(build) = capture.capture.registration_build() else { return Ok(false) };
                self.supervisor.submit(key, IncidentStage::Startup, build, resources, until)?;
                let Some(material) = self.supervisor.material()? else { return Ok(false) };
                let (seed, context) = (material.seed.clone(), material.context);
                self.begin_seed(key, seed, context, backend, resources)?;
            }
        }
        if !self.settle_seed(resources)? {
            return Ok(false);
        }
        self.supervisor_seeded = true;
        Ok(true)
    }
}
