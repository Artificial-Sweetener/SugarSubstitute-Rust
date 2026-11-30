// SPDX-License-Identifier: AGPL-3.0-or-later
// Copyright (C) 2026 Artificial Sweetener and contributors
//! Prove the receiver's actual worker storage and retry semantics on an isolated installation.
use super::*;

#[test]
fn python_handoff_publishes_once_and_recovers_from_interrupted_receipt() -> TestResult {
    let mut fixture = Fixture::new()?;
    fixture.store.scope.profile = "default".into();
    let offer = include_bytes!("fixtures/python/workspace.json");
    let source = python::bind(offer, &fixture.store.scope)?;
    assert_eq!(source.entries.len(), 2);
    assert!(source.entries[1].document.dirty);
    assert_eq!(source.assets.len(), 1);
    let user = fixture.directory.path().to_path_buf();
    std::fs::create_dir_all(user.join("assets"))?;
    let asset = format!("{}.png", source.assets[0].digest);
    std::fs::write(user.join("assets").join(asset), include_bytes!("fixtures/python/gallery.png"))?;
    std::fs::write(user.join("python-handoff.workspace.json"), offer)?;
    let receive = || -> TestResult<()> {
        let store = fixture.store.clone();
        let user = user.clone();
        let job =
            fixture.client.submit_blocking(&fixture.scope, fixture.spec()?, move |context| {
                let mut restored = store.load_worker(&context)?;
                python::import(&user, &store, &mut restored, &context)
            })?;
        match fixture.terminal(job)? {
            JobOutcome::Success(()) => Ok(()),
            other => Err(format!("Import stopped: {other:?}").into()),
        }
    };
    receive()?;
    assert_eq!(fixture.load()?.checkpoint, Some((CheckpointFile::Current, source.clone())));
    let receipt = user.join("python-handoff.imported.json");
    std::fs::remove_file(&receipt)?;
    receive()?;
    assert!(receipt.is_file());
    let mut edited = source;
    edited.id = "00000000-0000-4000-8000-00000000bbbb".into();
    edited.revision += 1;
    fixture.save(edited.clone())??;
    receive()?;
    assert_eq!(fixture.load()?.checkpoint, Some((CheckpointFile::Current, edited)));
    Ok(())
}
