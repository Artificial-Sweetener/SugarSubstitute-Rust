// SPDX-License-Identifier: AGPL-3.0-or-later
// Copyright (C) 2026 Artificial Sweetener and contributors

use super::*;
use sugarsubstitute_contracts::{
    execution::{Generation, MemoryRelease},
    lifecycle::{CoordinatorEpoch, CoordinatorKey, InstanceId, NamespaceId, RunGeneration, RunKey},
    panel::PanelSession,
    startup::LaunchId,
};

struct Release;
impl MemoryRelease for Release {
    fn release(&self, _: u64) {}
}

fn identity(navigation: u64) -> Result<MainIdentity, Box<dyn Error>> {
    Ok(MainIdentity {
        run: RunKey {
            owner: CoordinatorKey {
                namespace: NamespaceId::new([1; 32]),
                epoch: CoordinatorEpoch::new([2; 16])?,
            },
            instance: InstanceId::new(1)?,
            generation: RunGeneration::new(1)?,
        },
        launch: LaunchId::new(1)?,
        navigation: Generation::new(navigation)?,
    })
}

fn say(
    link: &mut RendererPage,
    identity: MainIdentity,
    preference: Option<&str>,
) -> Result<Option<String>, Box<dyn Error>> {
    let lease = MemoryLease::new(1024 * 1024, Box::new(Release));
    let claim = lease.claim(PanelIngressReceipt::STORAGE_BYTES)?;
    let session = PanelSession::for_main(identity)?;
    let message = match preference {
        Some(value) => CanvasRendererClientMessage::Preference { session, value: value.into() },
        None => CanvasRendererClientMessage::Watch { session },
    };
    link.observe(identity, message, lease, claim)
}

fn status(active: &str, fallback: &'static str, adapters: &[(&str, &str)]) -> RendererStatus {
    RendererStatus {
        active: active.into(),
        fallback,
        adapters: adapters.iter().map(|(key, name)| ((*key).into(), (*name).into())).collect(),
    }
}

/// Drain the owed commands as (receipts, decoded states).
fn drain(link: &mut RendererPage) -> Result<(usize, Vec<serde_json::Value>), Box<dyn Error>> {
    let mut receipts = 0;
    let mut states = Vec::new();
    while let Some(command) = link.take_command() {
        match command {
            DesktopStartupCommand::CompletePanelIngress(_) => receipts += 1,
            DesktopStartupCommand::SendCanvasRenderer(state) => {
                assert!(states.is_empty(), "receipts come before the state");
                states.push(serde_json::from_slice(state.payload())?);
            }
            _ => return Err("Unexpected canvas renderer command".into()),
        }
    }
    Ok((receipts, states))
}

#[test]
fn a_preference_returns_its_credit_and_is_handed_on_without_a_state() -> Result<(), Box<dyn Error>>
{
    let mut link = RendererPage::default();
    let page = identity(1)?;
    assert_eq!(
        say(&mut link, page, Some("vulkan:10de:2b85"))?.as_deref(),
        Some("vulkan:10de:2b85")
    );
    assert!(!link.watching());
    // A page that has not asked is told nothing.
    link.present(&status("cpu", "", &[]))?;
    assert_eq!(drain(&mut link)?, (1, Vec::new()));
    Ok(())
}

#[test]
fn a_watching_page_is_sent_each_new_state_once_and_every_watch_is_answered()
-> Result<(), Box<dyn Error>> {
    let mut link = RendererPage::default();
    let page = identity(1)?;
    assert_eq!(say(&mut link, page, Some("default"))?.as_deref(), Some("default"));
    assert_eq!(say(&mut link, page, None)?, None);
    assert!(link.watching());
    let card = [("vulkan:10de:2b85", "NVIDIA GeForce RTX 5090")];
    link.present(&status("cpu", "", &card))?;
    let (receipts, states) = drain(&mut link)?;
    assert_eq!(receipts, 2, "both messages return their credit");
    assert_eq!(
        states,
        vec![serde_json::json!({
            "protocol": "sugarcubes.canvas-renderer", "version": 1,
            "session": PanelSession::for_main(page)?.as_str(), "type": "state", "revision": 1,
            "active": "cpu", "fallback": "",
            "choices": [{"value": "cpu", "name": ""},
                {"value": "vulkan:10de:2b85", "name": "NVIDIA GeForce RTX 5090"}],
        })]
    );
    // The same status again owes nothing; a changed one is a new revision.
    link.present(&status("cpu", "", &card))?;
    assert_eq!(drain(&mut link)?, (0, Vec::new()));
    link.present(&status("cpu", "adapter_unavailable", &card))?;
    let (_, states) = drain(&mut link)?;
    assert_eq!(states[0]["revision"], 2);
    assert_eq!(states[0]["fallback"], "adapter_unavailable");
    // A repeated watch is answered with the state again.
    say(&mut link, page, None)?;
    link.present(&status("cpu", "adapter_unavailable", &card))?;
    let (receipts, states) = drain(&mut link)?;
    assert_eq!((receipts, states.len()), (1, 1));
    assert_eq!(states[0]["revision"], 3);
    Ok(())
}

#[test]
fn a_new_navigation_must_watch_again_and_a_retired_one_is_owed_nothing()
-> Result<(), Box<dyn Error>> {
    let mut link = RendererPage::default();
    let first = identity(1)?;
    say(&mut link, first, None)?;
    link.present(&status("cpu", "", &[]))?;
    // The next navigation's first message withdraws the state queued for the previous one.
    let second = identity(2)?;
    say(&mut link, second, Some("cpu"))?;
    assert!(!link.watching());
    link.present(&status("cpu", "", &[]))?;
    assert_eq!(drain(&mut link)?, (2, Vec::new()));
    say(&mut link, second, None)?;
    link.present(&status("cpu", "", &[]))?;
    link.retire(first);
    assert!(link.watching(), "another navigation's retirement changes nothing");
    link.retire(second);
    assert!(!link.watching());
    assert_eq!(drain(&mut link)?, (0, Vec::new()));
    // Revisions keep growing across navigations.
    say(&mut link, identity(3)?, None)?;
    link.present(&status("cpu", "", &[]))?;
    assert_eq!(drain(&mut link)?.1[0]["revision"], 3);
    Ok(())
}

#[test]
fn the_list_and_each_name_stay_inside_the_shared_bounds() -> Result<(), Box<dyn Error>> {
    let mut link = RendererPage::default();
    say(&mut link, identity(1)?, None)?;
    let long = "é".repeat(MAX_CANVAS_RENDERER_NAME + 9);
    let many: Vec<(String, String)> =
        (0..40).map(|index| (format!("vulkan:10de:{index:04x}"), long.clone())).collect();
    link.present(&RendererStatus { active: "cpu".into(), fallback: "", adapters: many })?;
    let (_, states) = drain(&mut link)?;
    let choices = states[0]["choices"].as_array().ok_or("choices missing")?;
    assert_eq!(choices.len(), MAX_CANVAS_RENDERER_CHOICES);
    assert_eq!(choices[1]["name"].as_str().map(|name| name.chars().count()), Some(128));
    Ok(())
}
