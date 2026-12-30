// SPDX-License-Identifier: AGPL-3.0-or-later
// Copyright (C) 2026 Artificial Sweetener and contributors
//! Apply ComfyUI's own word that the required extension did not start to the page's readiness.

use super::*;
use crate::main_readiness_types::{ConsoleReport, StartFailure};
use sugarsubstitute_execution::qualification_time::anchor;

/// Supply genuine positive DOM evidence through the same typed command decoder as WebView2.
fn positive_dom(
    owner: &mut MainReadiness,
    target: ProbeTarget,
    now: std::time::Instant,
) -> Result<(), Box<dyn Error>> {
    let receipt = serde_json::json!({
        "schema_version":1,"launch_id":target.identity.launch.get(),
        "navigation_generation":target.identity.navigation.get(),
        "outcome":{"status":"ready","evidence":{"frontend_version":"1.47.11",
            "sugarcubes_version":"0.15.0","app_graph_ready":true,"canvas_connected":true,
            "loading_finished":true,"sugarcubes_registered":true,"sugarcubes_ready":true}},
    });
    let evaluation =
        serde_json::json!({"result":{"type":"string","value":receipt.to_string()}}).to_string();
    let effect = decode::consume(
        owner,
        Observation {
            kind: Kind::Command,
            command: Some(Command::Probe(target)),
            payload: &evaluation,
        },
        now,
    )?;
    assert!(matches!(effect, Effect::Barrier(bound) if *bound == target));
    assert!(!owner.ready());
    Ok(())
}

#[test]
fn a_start_failure_of_the_page_outlives_positive_dom_evidence() -> Result<(), Box<dyn Error>> {
    let now = anchor();
    for (failure, fault) in [
        (StartFailure::SetupFailed, ReadinessFault::SetupFailed),
        (StartFailure::Disabled, ReadinessFault::DisabledExtension),
    ] {
        let mut owner = loaded()?;
        let target = owner.poll_probe(now)?.ok_or("Missing genuine probe")?;
        positive_dom(&mut owner, target, now)?;
        let report = Kind::Console(ConsoleReport { context: 7, failure });
        let error = consume(&mut owner, report, "").err().ok_or("Missing setup failure")?;
        assert_eq!(
            error.source().and_then(|cause| cause.downcast_ref::<ReadinessFault>()),
            Some(&fault)
        );
        assert_eq!(owner.poll_probe(now), Err(fault));
        assert_eq!(owner.barrier_complete(target), Err(fault));
        assert!(!owner.ready());
    }
    Ok(())
}

#[test]
fn the_same_words_from_another_script_context_change_nothing() -> Result<(), Box<dyn Error>> {
    let now = anchor();
    let mut owner = loaded()?;
    let target = owner.poll_probe(now)?.ok_or("Missing genuine probe")?;
    let report = ConsoleReport { context: 99, failure: StartFailure::SetupFailed };
    assert!(matches!(consume(&mut owner, Kind::Console(report), "")?, Effect::None));
    positive_dom(&mut owner, target, now)?;
    let barrier = decode::consume(
        &mut owner,
        Observation {
            kind: Kind::Command,
            command: Some(Command::Barrier(target)),
            payload: r#"{"result":{"type":"number","value":0}}"#,
        },
        now,
    )?;
    assert!(matches!(barrier, Effect::Receipt(_)));
    assert!(owner.ready());
    Ok(())
}
