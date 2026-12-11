// SPDX-License-Identifier: AGPL-3.0-or-later
// Copyright (C) 2026 Artificial Sweetener and contributors
//! Opt-in process boundary for the Windows interruption qualification.
use super::*;
use crate::{
    input_documents::workspace::{WorkspaceInputs, WorkspaceSurface, restore},
    workspace_session::WorkspaceStore,
};

pub(super) fn run(root: PathBuf) -> TestResult {
    let action = std::env::var("SUGAR_P1_CRASH_ACTION")?;
    let workspace_memory = WorkspaceStore::reservation_bytes();
    let mut fixture = Fixture::with_memory(Moment::from_nanos(0), workspace_memory)?;
    fixture.store = InputDocumentStore::new(root.join("input"))?;
    let directory = fixture.store.directory().to_owned();
    let mut older = checkpoint("mask")?;
    older.entries.retain(|entry| entry.view.selection.is_none());
    older.active_entry = older.entries.first().map(|entry| entry.id.clone());
    older.assets.clear();
    for entry in &mut older.entries {
        entry.outputs.clear();
        entry.submissions.clear();
    }
    let store =
        WorkspaceStore::new(root.join("workspace"), root.join("assets"), older.scope.clone())?;
    let first = archive(&fixture, 1)?;
    let mut metadata: serde_json::Value = serde_json::from_slice(first.host_metadata())?;
    metadata["version"] = 2.into();
    metadata["generation"] = 11.into();
    let next = fixture.archive_named("input-1", 71, &serde_json::to_vec(&metadata)?)?;

    if let Some(order) = action.strip_prefix("read-") {
        let job =
            store.submit_load(&fixture.client, &fixture.scope, fixture.spec(workspace_memory)?)?;
        let JobOutcome::Success(mut restored) = fixture.outcome(job)? else {
            return Err("Workspace could not be read after the process was terminated".into());
        };
        let (_, checkpoint) = restored.checkpoint.take().ok_or("No durable checkpoint survived")?;
        drop(restored);
        let expected = older.revision + u64::from(order == "workspace");
        assert_eq!(checkpoint.revision, expected);
        let job = fixture.client.submit_blocking(
            &fixture.scope,
            fixture.spec(workspace_memory)?,
            move |context| {
                let selected =
                    restore(&directory, &checkpoint, &context)?.ok_or(StoreError::Unverified)?;
                selected.load_worker(context.memory(), &context)
            },
        )?;
        let JobOutcome::Success(restored) = fixture.outcome(job)? else {
            return Err("Pinned native document could not be read after termination".into());
        };
        let (_, recovered) = restored.archive.ok_or("No native archive survived")?;
        assert_eq!(recovered.documents(), next.documents());
        println!("Recovered workspace revision {expected} and mask generation 11");
        return Ok(());
    }

    let save_workspace = |archive, generation, mut checkpoint: SessionCheckpoint| -> TestResult {
        let directory = directory.clone();
        let native = WorkspaceInputs {
            archive,
            generation,
            surfaces: vec![WorkspaceSurface {
                workflow: "workflow-real".into(),
                surface: "input".into(),
                document: "input-1".into(),
                masks: vec!["mask".into()],
            }],
        };
        let job = fixture.client.submit_blocking(
            &fixture.scope,
            fixture.spec(256 << 20)?,
            move |context| {
                native.retain(&directory, &mut checkpoint, &context)?;
                Ok::<_, StoreError>(checkpoint)
            },
        )?;
        let JobOutcome::Success(checkpoint) = fixture.outcome(job)? else {
            return Err("Native checkpoint reference could not be retained".into());
        };
        let job = store.submit_save(
            &fixture.client,
            &fixture.scope,
            fixture.spec(workspace_memory)?,
            checkpoint,
            false,
        )?;
        match fixture.outcome(job)? {
            JobOutcome::Success(_) => Ok(()),
            JobOutcome::Failure(cause) => Err(cause.into()),
            outcome => Err(format!("Workspace write stopped: {:?}", outcome.kind()).into()),
        }
    };
    fixture.save(&first)??;
    save_workspace(first, 10, older.clone())?;
    match action.as_str() {
        "write-input" => {
            fixture.save(&next)??;
        }
        "write-workspace" => {
            older.revision += 1;
            older.previous_id = Some(older.id);
            older.id = "00000000-0000-4000-8000-00000000003d".into();
            save_workspace(next, 11, older)?;
        }
        _ => return Err("Expected write-input or write-workspace".into()),
    }
    println!("Ready to terminate after {action}");
    std::io::stdin().read_line(&mut String::new())?;
    Err("The writer must be terminated before the other write".into())
}
