// SPDX-License-Identifier: AGPL-3.0-or-later
// Copyright (C) 2026 Artificial Sweetener and contributors
//! Bind the final Python launcher's one-time workspace export to the host-selected namespace.
use super::*;
use std::io::Read;
use sugarsubstitute_contracts::{desktop_session::validate_checkpoint, execution::JobContext};
use sugarsubstitute_supervision::{
    ArtifactError, ArtifactPublication, with_artifact_input, write_artifact,
};

const OFFER: &str = "python-handoff.workspace.json";
const RECEIPT: &str = "python-handoff.imported.json";

/// Only the original default profile of the explicitly staged installation receives the export.
/// The receipt survives backend changes and normal checkpoint replacement. After an interrupted
/// receipt write, the identical initial checkpoint completes the transaction on the next open.
pub(crate) fn import(
    user: &Path,
    store: &WorkspaceStore,
    restored: &mut RestoredWorkspace,
    context: &JobContext,
) -> Result<(), StoreError> {
    if store.scope.profile != "default" {
        return Ok(());
    }
    let receipt = user.join(RECEIPT);
    match with_artifact_input(&receipt, 4096, context, |_input| Ok::<_, io::Error>(())) {
        Ok(()) => return Ok(()),
        Err(ArtifactError::Storage(cause)) if cause.kind() == io::ErrorKind::NotFound => {}
        Err(cause) => return Err(files::artifact(cause)),
    }
    let candidate =
        with_artifact_input(&user.join(OFFER), MAX_CHECKPOINT_BYTES as u64, context, |input| {
            let _memory = context.memory().claim(input.len() * 4).map_err(io::Error::other)?;
            let mut bytes = Vec::new();
            input.read_to_end(&mut bytes)?;
            bind(&bytes, &store.scope)
        });
    let checkpoint = match candidate {
        Ok(value) => value,
        Err(ArtifactError::Storage(cause)) if cause.kind() == io::ErrorKind::NotFound => {
            return Ok(());
        }
        Err(cause) => return Err(files::artifact(cause)),
    };
    if restored.protected || !restored.rejected.is_empty() {
        return Err(StoreError::Protected);
    }
    if let Some((_, current)) = &restored.checkpoint {
        if current != &checkpoint {
            return Err(StoreError::Changed);
        }
    } else {
        store.save_worker(&checkpoint, false, context)?;
        *restored = store.load_worker(context)?;
        if !restored.checkpoint.as_ref().is_some_and(|(_, value)| value == &checkpoint) {
            return Err(StoreError::Changed);
        }
    }
    let bytes = serde_json::to_vec(
        &serde_json::json!({"protocol":1,"id":checkpoint.id,"scope":store.scope}),
    )
    .map_err(io::Error::other)?;
    write_artifact(
        &receipt,
        true,
        ArtifactPublication::CreateOnly,
        bytes.len(),
        context,
        |output| output.write_all(&bytes),
    )
    .map_err(files::artifact)
}

pub(super) fn bind(bytes: &[u8], scope: &SessionScope) -> Result<SessionCheckpoint, StoreError> {
    let mut value: serde_json::Value = serde_json::from_slice(bytes).map_err(io::Error::other)?;
    let object = value.as_object_mut().ok_or(SessionError::Invalid)?;
    if object
        .insert("scope".into(), serde_json::to_value(scope).map_err(io::Error::other)?)
        .is_some()
    {
        return Err(SessionError::Invalid.into());
    }
    let mut checkpoint: SessionCheckpoint =
        serde_json::from_value(value).map_err(io::Error::other)?;
    for entry in &mut checkpoint.entries {
        for output in &mut entry.outputs {
            if !output.backend.is_empty() {
                return Err(SessionError::Invalid.into());
            }
            output.backend.clone_from(&scope.backend);
        }
    }
    validate_checkpoint(&checkpoint)?;
    Ok(checkpoint)
}

/// Confirm the exact imported checkpoint only after the frontend has restored all occurrences.
pub(crate) fn confirm(path: &Path, id: &str, context: &JobContext) -> Result<(), StoreError> {
    let bytes =
        serde_json::to_vec(&serde_json::json!({"protocol":1,"id":id})).map_err(io::Error::other)?;
    write_artifact(
        path,
        false,
        ArtifactPublication::ReplaceSelected,
        bytes.len(),
        context,
        |output| output.write_all(&bytes),
    )
    .map_err(files::artifact)
}
