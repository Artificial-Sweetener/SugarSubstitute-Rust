// SPDX-License-Identifier: AGPL-3.0-or-later
// Copyright (C) 2026 Artificial Sweetener and contributors
//! Preserve actual files across recovery, stale publication and failed asset admission.
use super::*;
#[test]
fn a_save_after_a_failed_restore_keeps_the_unrestored_checkpoint_under_its_own_name() -> TestResult
{
    let fixture = Fixture::new()?;
    fixture.save(checkpoint(1)?)??;
    let unrestored = std::fs::read(fixture.path(CURRENT_CHECKPOINT))?;
    let receipt = fixture.save_with(checkpoint(2)?, true)??;
    let kept = receipt.set_aside.ok_or("No copy was kept")?;
    assert!(kept.file_name().and_then(|name| name.to_str()).is_some_and(|name| {
        name.starts_with("workspace.unrestored-") && name.ends_with(".json")
    }));
    assert_eq!(std::fs::read(&kept)?, unrestored);
    // Ordinary saves rotate current and previous; the kept copy is never replaced.
    fixture.save(checkpoint(3)?)??;
    fixture.save(checkpoint(4)?)??;
    assert_eq!(std::fs::read(&kept)?, unrestored);
    Ok(())
}
#[test]
fn oversized_primary_recovers_previous_read_only_without_hashing_or_replacing_original()
-> TestResult {
    let fixture = Fixture::new()?;
    fixture.save(checkpoint(1)?)??;
    fixture.save(checkpoint(2)?)??;
    let path = fixture.path(CURRENT_CHECKPOINT);
    std::fs::OpenOptions::new()
        .write(true)
        .open(&path)?
        .set_len(MAX_CHECKPOINT_BYTES as u64 + 1)?;
    let restored = fixture.load()?;
    assert!(restored.protected);
    assert_eq!(restored.checkpoint.as_ref().map(|(_, checkpoint)| checkpoint.revision), Some(1));
    drop(restored);
    assert!(matches!(fixture.save(checkpoint(3)?)?, Err(StoreError::Protected)));
    assert_eq!(std::fs::metadata(path)?.len(), MAX_CHECKPOINT_BYTES as u64 + 1);
    Ok(())
}
#[test]
fn workspace_store_recovers_previous_when_primary_is_missing() -> TestResult {
    let fixture = Fixture::new()?;
    fixture.save(checkpoint(1)?)??;
    let first = std::fs::read(fixture.path(CURRENT_CHECKPOINT))?;
    fixture.save(checkpoint(2)?)??;
    assert_eq!(std::fs::read(fixture.path(PREVIOUS_CHECKPOINT))?, first);
    std::fs::remove_file(fixture.path(CURRENT_CHECKPOINT))?;
    let restored = fixture.load()?;
    assert_eq!(
        restored.checkpoint.map(|(file, value)| (file, value.revision)),
        Some((CheckpointFile::Previous, 1))
    );
    assert!(!restored.protected);
    Ok(())
}
#[test]
fn corrupt_primary_uses_previous_and_preserves_original_bytes_before_replacement() -> TestResult {
    let fixture = Fixture::new()?;
    fixture.save(checkpoint(1)?)??;
    fixture.save(checkpoint(2)?)??;
    let rejected = b"{\"version\":1,\"interrupted\":";
    std::fs::write(fixture.path(CURRENT_CHECKPOINT), rejected)?;
    std::fs::write(fixture.path("unknown.txt"), b"keep")?;
    let restored = fixture.load()?;
    assert_eq!(restored.checkpoint.as_ref().map(|(_, value)| value.revision), Some(1));
    assert_eq!(restored.rejected.len(), 1);
    drop(restored);
    let receipt = fixture.save(checkpoint(3)?)??;
    assert_eq!(receipt.evidence.len(), 1);
    assert_eq!(std::fs::read(&receipt.evidence[0])?, rejected);
    assert_eq!(std::fs::read(fixture.path("unknown.txt"))?, b"keep");
    assert_eq!(fixture.load()?.checkpoint.map(|(_, value)| value.revision), Some(3));
    Ok(())
}
#[test]
fn newer_primary_keeps_original_and_inhibits_empty_autosave_despite_usable_previous() -> TestResult
{
    let fixture = Fixture::new()?;
    fixture.save(checkpoint(1)?)??;
    fixture.save(checkpoint(2)?)??;
    let future = b"{\"version\":3,\"future-state\":\"must survive\"}";
    std::fs::write(fixture.path(CURRENT_CHECKPOINT), future)?;
    let restored = fixture.load()?;
    assert!(restored.protected);
    assert_eq!(restored.checkpoint.as_ref().map(|(_, value)| value.revision), Some(1));
    drop(restored);
    assert!(matches!(fixture.save(checkpoint(3)?)?, Err(StoreError::Protected)));
    assert_eq!(std::fs::read(fixture.path(CURRENT_CHECKPOINT))?, future);
    Ok(())
}
#[test]
fn foreign_scope_and_nonincreasing_publication_cannot_replace_good_state() -> TestResult {
    let fixture = Fixture::new()?;
    fixture.save(checkpoint(2)?)??;
    let bytes = std::fs::read(fixture.path(CURRENT_CHECKPOINT))?;
    assert!(fixture.save(checkpoint(1)?)?.is_err());
    let mut foreign = checkpoint(3)?;
    foreign.scope.profile = "other".into();
    assert!(matches!(fixture.save(foreign)?, Err(StoreError::Protected)));
    assert_eq!(std::fs::read(fixture.path(CURRENT_CHECKPOINT))?, bytes);
    Ok(())
}

#[test]
fn corrupt_digest_named_workspace_evidence_refuses_replacement() -> TestResult {
    use sha2::{Digest, Sha256};
    let fixture = Fixture::new()?;
    fixture.save(checkpoint(1)?)??;
    fixture.save(checkpoint(2)?)??;
    let damaged = b"{\"version\":2,";
    let current = fixture.path(CURRENT_CHECKPOINT);
    std::fs::write(&current, damaged)?;
    let digest = files::hex(&Sha256::digest(damaged));
    let evidence = fixture.path(&format!("workspace.rejected-{digest}.json"));
    std::fs::write(&evidence, b"wrong evidence")?;
    assert!(fixture.save(checkpoint(3)?)?.is_err());
    assert_eq!(std::fs::read(current)?, damaged);
    assert_eq!(std::fs::read(evidence)?, b"wrong evidence");
    Ok(())
}

#[test]
fn interrupted_checkpoint_and_refused_swap_leave_the_last_valid_current() -> TestResult {
    use std::os::windows::fs::OpenOptionsExt;

    let fixture = Fixture::new()?;
    fixture.save(checkpoint(1)?)??;
    let current = fixture.path(CURRENT_CHECKPOINT);
    let original = std::fs::read(&current)?;
    let store = fixture.store.clone();
    let next = checkpoint(2)?;
    let gate = Arc::new(crate::completion_wake::Gate::default());
    let worker_gate = gate.clone();
    let job = fixture.client.submit_blocking(&fixture.scope, fixture.spec()?, move |context| {
        worker_gate.hold();
        files::save(&store, &next, false, &context)
    })?;
    job.cancel();
    gate.release();
    assert!(!matches!(fixture.terminal(job)?, JobOutcome::Success(_)));
    assert_eq!(std::fs::read(&current)?, original);

    let locked = std::fs::OpenOptions::new().read(true).share_mode(1).open(&current)?;
    assert!(matches!(fixture.save(checkpoint(2)?)?, Err(StoreError::Storage(_))));
    drop(locked);
    assert_eq!(std::fs::read(&current)?, original);
    assert_eq!(fixture.load()?.checkpoint.map(|(_, checkpoint)| checkpoint.revision), Some(1));
    Ok(())
}

#[test]
fn input_reclamation_requires_every_preserved_workspace_generation_to_be_readable() -> TestResult {
    use sugarsubstitute_contracts::desktop_session::wire::SessionInput;
    let fixture = Fixture::new()?;
    let checkpoint_with = |revision, digit: char| -> TestResult<SessionCheckpoint> {
        let identity = checkpoint(revision)?;
        let vectors: serde_json::Value = serde_json::from_str(VECTORS)?;
        let mut checkpoint =
            decode_checkpoint(&serde_json::to_vec(&vectors["checkpoints"][4]["value"])?)?;
        checkpoint.id = identity.id;
        checkpoint.revision = identity.revision;
        checkpoint.entries.truncate(1);
        checkpoint.assets.clear();
        checkpoint.entries.first_mut().ok_or("Missing checkpoint occurrence")?.input =
            Some(SessionInput {
                document_id: String::from("input-1"),
                generation: u64::from(revision),
                signature: digit.to_string().repeat(64),
                surface: None,
                mask: None,
            });
        Ok(checkpoint)
    };
    let pins = || -> TestResult<Option<std::collections::BTreeSet<String>>> {
        let store = fixture.store.clone();
        let job =
            fixture.client.submit_blocking(&fixture.scope, fixture.spec()?, move |context| {
                store.input_generation_references(&context)
            })?;
        let JobOutcome::Success(pins) = fixture.terminal(job)? else {
            return Err("Input generation custody could not be inventoried".into());
        };
        Ok(pins)
    };
    fixture.save(checkpoint_with(1, 'a')?)??;
    assert!(fixture.save_with(checkpoint_with(2, 'b')?, true)??.set_aside.is_some());
    fixture.save(checkpoint_with(3, 'c')?)??;
    assert_eq!(pins()?, Some(['a', 'b', 'c'].map(|digit| digit.to_string().repeat(64)).into()));
    fixture.save(checkpoint_with(4, 'd')?)??;
    assert_eq!(pins()?, Some(['a', 'c', 'd'].map(|digit| digit.to_string().repeat(64)).into()));
    let rejected = fixture.path(&format!("workspace.rejected-{}.json", "e".repeat(64)));
    std::fs::write(rejected, b"unreadable original")?;
    assert_eq!(pins()?, None);
    Ok(())
}
#[test]
fn retained_asset_is_immutable_and_wrong_source_never_publishes() -> TestResult {
    use sha2::{Digest, Sha256};
    use sugarsubstitute_contracts::desktop_session::wire::SessionAsset;
    let fixture = Fixture::new()?;
    let content = b"immutable encoded final";
    let asset = SessionAsset {
        version: 1,
        digest: files::hex(&Sha256::digest(content)),
        bytes: content.len() as u64,
        extension: "png".into(),
        media: "image".into(),
    };
    let directory = fixture.directory.path().join("assets");
    let copied = directory.clone();
    let expected = asset.clone();
    let job = fixture.client.submit_blocking(&fixture.scope, fixture.spec()?, move |context| {
        assets::retain(&copied, &expected, &mut content.as_slice(), &context)
    })?;
    assert!(matches!(fixture.terminal(job)?, JobOutcome::Success(())));
    let path = directory.join(format!("{}.png", asset.digest));
    assert_eq!(std::fs::read(&path)?, content);
    std::fs::write(&path, b"changed")?;
    let job = fixture.client.submit_blocking(&fixture.scope, fixture.spec()?, move |context| {
        assets::retain(&directory, &asset, &mut content.as_slice(), &context)
    })?;
    assert!(matches!(fixture.terminal(job)?, JobOutcome::Failure(_)));
    assert_eq!(std::fs::read(&path)?, b"changed");
    Ok(())
}
#[test]
fn a_stored_version_two_checkpoint_is_restored_and_replaced_like_any_other() -> TestResult {
    let fixture = Fixture::new()?;
    fixture.save(checkpoint(1)?)??;
    let path = fixture.path(CURRENT_CHECKPOINT);
    let mut stored: serde_json::Value = serde_json::from_slice(&std::fs::read(&path)?)?;
    stored["version"] = 2.into();
    std::fs::write(&path, serde_json::to_vec(&stored)?)?;
    let restored = fixture.load()?;
    assert!(!restored.protected);
    assert_eq!(restored.checkpoint.as_ref().map(|(_, value)| value.revision), Some(1));
    drop(restored);
    fixture.save(checkpoint(2)?)??;
    assert_eq!(fixture.load()?.checkpoint.map(|(_, value)| value.revision), Some(2));
    Ok(())
}
