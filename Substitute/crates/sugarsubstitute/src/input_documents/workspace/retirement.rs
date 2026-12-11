// SPDX-License-Identifier: AGPL-3.0-or-later
// Copyright (C) 2026 Artificial Sweetener and contributors
//! Reclaim verified input generations on the serialized workspace publication worker.
use super::*;
use crate::workspace_session::WorkspaceStore;
use std::path::Path;
use sugarsubstitute_supervision::{
    RecordDirectory, RetirementUnit, TreeInventory, setup_storage::owned_retirement_root,
};

/// Admit the exact lowercase directory names the archive writer creates.
fn digest(signature: &str) -> Option<[u8; 32]> {
    if signature.len() != 64 {
        return None;
    }
    let mut bytes = [0; 32];
    for (byte, pair) in bytes.iter_mut().zip(signature.as_bytes().chunks_exact(2)) {
        if !pair.iter().all(|byte| byte.is_ascii_digit() || (b'a'..=b'f').contains(byte)) {
            return None;
        }
        *byte = u8::from_str_radix(std::str::from_utf8(pair).ok()?, 16).ok()?;
    }
    Some(bytes)
}

/// Retire at most one unpinned, verified generation per ordinary workspace autosave. The publication
/// worker serializes this with all checkpoint archive retention. The native autosave replaces
/// its ordinary current/previous files and never writes under the retained-generation folder.
pub(crate) fn retire(
    installation: &Path,
    workspace: &WorkspaceStore,
    inputs: &Path,
    publishing: &SessionCheckpoint,
    context: &JobContext,
) -> Result<(), Box<dyn Error>> {
    let root = inputs.join("checkpoints");
    let mut records = match RecordDirectory::open(&root, false, false, context) {
        Ok(records) => records,
        Err(cause) if cause.kind() == io::ErrorKind::NotFound => return Ok(()),
        Err(cause) => return Err(cause.into()),
    };
    let Some(mut keep) = workspace.input_generation_references(context)? else { return Ok(()) };
    keep.extend(
        publishing
            .entries
            .iter()
            .filter_map(|entry| entry.input.as_ref().map(|value| value.signature.clone())),
    );
    let owner = owned_retirement_root(installation, &root, context)?;
    // Only this namespace can create these tombstones, after verifying the archive below.
    owner.resume(
        &mut |tombstone| {
            if digest(tombstone.leaf()).is_none() || keep.contains(tombstone.leaf()) {
                return Err(sugarsubstitute_supervision::RetirementError::Invalid(
                    "Input generation tombstone is unrecognized or referenced",
                ));
            }
            TreeInventory::new([CURRENT_ARCHIVE.to_owned()])
        },
        context,
    )?;
    let mut restart = true;
    loop {
        let page = records.page(restart, context)?;
        restart = false;
        if page.is_empty() {
            return Ok(());
        }
        for entry in page.into_iter().filter(|entry| entry.directory && !keep.contains(&entry.name))
        {
            let Some(expected) = digest(&entry.name) else { continue };
            let directory = root.join(&entry.name);
            let mut candidate = RecordDirectory::open(&directory, false, false, context)?;
            let files = candidate.page(true, context)?;
            if files.len() != 1 || files[0].name != CURRENT_ARCHIVE || files[0].directory {
                continue;
            }
            let source = InputDocumentStore::for_reference(directory, expected)?;
            if source.load_worker(context.memory(), context).is_err() {
                continue;
            }
            drop(candidate);
            let unit = RetirementUnit::Tree(TreeInventory::new([CURRENT_ARCHIVE.to_owned()])?);
            owner.retire(&entry.name, &unit, context)?;
            return Ok(());
        }
    }
}
