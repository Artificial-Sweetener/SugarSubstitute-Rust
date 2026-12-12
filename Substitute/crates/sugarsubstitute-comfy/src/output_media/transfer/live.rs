// SPDX-License-Identifier: AGPL-3.0-or-later
// Copyright (C) 2026 Artificial Sweetener and contributors
//! Remember authenticated live occurrences for the receiving surface grant only.
use super::*;
use crate::output_media::OutputIdentity;
use std::{collections::BTreeMap, sync::Arc};
use sugarsubstitute_contracts::execution::MemoryLease;

/// Volatile evidence from authenticated responses. Never persisted or used as a workspace receipt.
#[derive(Clone, Default)]
pub struct LiveOriginals(Arc<Mutex<Records>>);
type Records = BTreeMap<String, (OutputArtifactIdentity, MemoryClaim)>;

pub(super) struct Occurrence {
    pub(super) key: OutputIdentity,
    records: LiveOriginals,
}
impl Occurrence {
    pub(super) fn expected(&self) -> Option<OutputArtifactIdentity> {
        self.records.0.lock().ok()?.get(self.key.key()).map(|(expected, _)| *expected)
    }
    pub(super) fn record(&self, identity: OutputArtifactIdentity, resident: &MemoryLease) {
        let Ok(mut records) = self.records.0.lock() else {
            return;
        };
        if let Some(entry) = records.get_mut(self.key.key()) {
            entry.0 = identity;
            return;
        }
        // Include the owned hexadecimal key and this entry's B-tree allocation.
        if let Ok(claim) = resident.claim(384) {
            records.insert(self.key.key().to_owned(), (identity, claim));
        }
    }
}
impl ComfyOutputTransfer {
    /// Bind a mutable backend target to an admitted output occurrence for this grant.
    /// An input file without an occurrence always uses the current authenticated response.
    #[must_use]
    pub fn for_output(mut self, id: &str, index: &LiveOriginals) -> Self {
        if !id.is_empty() && self.expected.is_none() {
            self.live = Some(Occurrence {
                key: OutputIdentity::live(self.origin, self.peer, &self.target, id),
                records: index.clone(),
            });
        }
        self
    }
}

impl LiveOriginals {
    /// Charged evidence for this grant. Dropping its last owner releases every record.
    pub fn bytes(&self) -> u64 {
        self.0.lock().map_or(0, |records| records.values().map(|(_, claim)| claim.bytes()).sum())
    }
}
