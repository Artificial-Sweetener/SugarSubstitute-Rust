// SPDX-License-Identifier: AGPL-3.0-or-later
// Copyright (C) 2026 Artificial Sweetener and contributors
//! Read a verified committed failure log under repository custody.
use super::{CommittedIncident, FailureLog, IncidentRepository, IncidentStoreError};
use sugarsubstitute_contracts::{execution::JobContext, incident::*};
use sugarsubstitute_supervision::diagnostic_storage::*;

impl IncidentRepository {
    /// Read the failing process's log from the exact immutable Log attachment generation.
    /// # Errors
    /// Retains native read custody on failure; rejects changed bytes, identity or a malformed
    /// log. All file work stays on the finite storage worker.
    pub fn read_failure_log(
        &mut self,
        current: &CommittedIncident,
        context: &JobContext,
    ) -> Result<Option<FailureLog>, IncidentStoreError> {
        let key = current.summary().seed().key();
        self.namespace(key)?;
        let PayloadDisposition::Retained(inventory) = current.summary().facts().payload() else {
            return Ok(None);
        };
        let Some(fact) = inventory.entries().find(|fact| fact.kind() == AttachmentKind::Log) else {
            return Ok(None);
        };
        if fact.retained_bytes() > FailureLog::MAX_BYTES as u64 {
            return Ok(None);
        }
        let revision = current.payload_revision().ok_or(IncidentStoreError::MissingPayload)?;
        if self.reads.len() >= DIAGNOSTIC_READ_BOUND {
            return Err(IncidentStoreError::Capacity);
        }
        let index = self.reads.len();
        self.reads.push(self.storage.read(
            DiagnosticObject::Payload(key, revision, AttachmentKind::Log),
            FailureLog::MAX_BYTES as u64,
            &self.operation,
            context,
        )?)?;
        let actual = self.reads.get_mut(index)?.facts();
        if actual.bytes() != fact.retained_bytes() || actual.sha256() != *fact.sha256() {
            return Err(IncidentStoreError::WrongDigest);
        }
        let source = self.reads.get_mut(index)?.whole_source(context)?;
        let result = FailureLog::decode(source.as_bytes()).ok();
        self.close_read(index, context)?;
        Ok(result)
    }
}
