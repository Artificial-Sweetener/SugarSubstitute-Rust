// SPDX-License-Identifier: AGPL-3.0-or-later
// Copyright (C) 2026 Artificial Sweetener and contributors
//! Exercise the actual bounded observer; faked notifications do not qualify WebView2 ordering.
use super::*;
use sugarsubstitute_execution::qualification_time::anchor;
#[cfg(feature = "k1-native-qualification")]
#[path = "main_readiness_trace_tests.rs"]
mod traces;
use std::error::Error;
use sugarsubstitute_contracts::{
    execution::Generation,
    lifecycle::{CoordinatorEpoch, CoordinatorKey, InstanceId, NamespaceId, RunGeneration, RunKey},
    startup::LaunchId,
};
type Result<T = ()> = std::result::Result<T, Box<dyn Error>>;
fn identity() -> Result<MainIdentity> {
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
        navigation: Generation::new(1)?,
    })
}
fn owner() -> Result<MainReadiness> {
    Ok(MainReadiness::new(
        identity()?,
        LoopbackOrigin::parse("http://127.0.0.1:8188/", 8188)?,
        &ServedFrontendVersions::new("1.47.11".into(), "0.15.0".into())?,
    )?)
}
fn loaded(owner: &mut MainReadiness) -> Result<ProbeTarget> {
    owner.navigation_started()?;
    owner.frame("root", "loader", None, "http://127.0.0.1:8188/")?;
    owner.context(7, "root", "http://127.0.0.1:8188", true)?;
    owner.navigation_completed(true)?;
    Ok(owner.poll_probe(anchor())?.ok_or("Loaded probe target missing")?)
}
fn positive(target: ProbeTarget) -> Result<ReadinessReceipt> {
    Ok(ReadinessReceipt::parse(format!(r#"{{"schema_version":1,"launch_id":{},"navigation_generation":{},"outcome":{{"status":"ready","evidence":{{"frontend_version":"1.47.11","sugarcubes_version":"0.15.0","app_graph_ready":true,"canvas_connected":true,"loading_finished":true,"sugarcubes_registered":true,"sugarcubes_ready":true}}}}}}"#,
        target.identity.launch.get(), target.identity.navigation.get()).as_bytes())?)
}

#[test]
fn positive_dom_waits_for_barrier_and_transfers_exactly_one_receipt() -> Result {
    let mut owner = owner()?;
    let target = loaded(&mut owner)?;
    assert!(owner.dom_result(target, Some(positive(target)?), anchor())?);
    assert!(owner.pending.is_some());
    assert!(!owner.completed);
    assert_eq!(owner.barrier_complete(target)?.navigation(), target.identity.navigation);
    assert!(owner.completed);
    assert!(owner.ready());
    assert_eq!(owner.barrier_complete(target), Err(ReadinessFault::StaleProbe));
    assert!(owner.poll_probe(anchor())?.is_none());
    Ok(())
}

/// A page that reports another frontend or SugarCubes build, or answers for another launch or
/// navigation, is never ready, and the refusal stands for this document.
#[test]
fn a_receipt_for_other_versions_or_another_document_is_refused_for_good() -> Result {
    let receipt = |launch: u64, navigation: u64, frontend: &str, cubes: &str| {
        ReadinessReceipt::parse(format!(r#"{{"schema_version":1,"launch_id":{launch},"navigation_generation":{navigation},"outcome":{{"status":"ready","evidence":{{"frontend_version":"{frontend}","sugarcubes_version":"{cubes}","app_graph_ready":true,"canvas_connected":true,"loading_finished":true,"sugarcubes_registered":true,"sugarcubes_ready":true}}}}}}"#).as_bytes())
    };
    for (launch, navigation, frontend, cubes, fault) in [
        (0, 0, "1.47.12", "0.15.0", ReadinessFault::VersionMismatch),
        (0, 0, "1.47.11", "0.15.1", ReadinessFault::VersionMismatch),
        (0, 0, "1.47.1", "0.15.0", ReadinessFault::VersionMismatch),
        (0, 0, "0.15.0", "1.47.11", ReadinessFault::VersionMismatch),
        (1, 0, "1.47.11", "0.15.0", ReadinessFault::ForeignReceipt),
        (0, 1, "1.47.11", "0.15.0", ReadinessFault::ForeignReceipt),
    ] {
        let mut owner = owner()?;
        let target = loaded(&mut owner)?;
        let other = receipt(
            target.identity.launch.get() + launch,
            target.identity.navigation.get() + navigation,
            frontend,
            cubes,
        )?;
        assert_eq!(owner.dom_result(target, Some(other), anchor()), Err(fault));
        assert!(!owner.ready());
        assert_eq!(owner.dom_result(target, Some(positive(target)?), anchor()), Err(fault));
        assert_eq!(owner.barrier_complete(target), Err(fault));
        assert!(!owner.ready() && !owner.completed);
    }
    Ok(())
}

#[test]
fn renderer_snapshot_requires_actual_positive_barrier_and_retains_native_document() -> Result {
    let mut owner = owner()?;
    assert!(owner.render_document().is_none());
    let target = loaded(&mut owner)?;
    assert!(owner.render_document().is_none());
    owner.dom_result(target, Some(positive(target)?), anchor())?;
    assert!(owner.render_document().is_none());
    owner.barrier_complete(target)?;
    let document = owner.render_document().ok_or("Ready document snapshot missing")?;
    assert_eq!(document.identity, target.identity);
    assert_eq!(document.context, target.context);
    assert_eq!(document.frame, target.frame);
    assert_eq!(document.loader, target.loader);
    assert_eq!(document.frame.bytes(), b"root");
    assert_eq!(document.loader.bytes(), b"loader");
    Ok(())
}

#[test]
fn panel_attribution_requires_positive_current_top_document_and_closes_on_context_loss() -> Result {
    let mut owner = owner()?;
    assert_eq!(owner.panel_context(), None);
    let target = loaded(&mut owner)?;
    owner.frame("child", "child-loader", Some("root"), "http://127.0.0.1:8188/child")?;
    owner.context(8, "child", "http://127.0.0.1:8188", true)?;
    assert_eq!(owner.panel_context(), None);
    owner.dom_result(target, Some(positive(target)?), anchor())?;
    assert_eq!(owner.panel_context(), None);
    owner.barrier_complete(target)?;
    assert_eq!(owner.panel_context(), Some(7));
    assert_eq!(owner.context_destroyed(7), Err(ReadinessFault::ContextLost));
    assert_eq!(owner.panel_context(), None);
    assert_eq!(owner.page_fault(), None);
    Ok(())
}

#[test]
fn failed_navigation_reports_a_page_fault_even_after_a_late_completion() -> Result {
    let mut owner = owner()?;
    owner.navigation_started()?;
    assert_eq!(owner.page_fault(), None);
    assert_eq!(owner.navigation_completed(false), Err(ReadinessFault::NativeNavigationFailed));
    assert_eq!(owner.navigation_completed(true), Err(ReadinessFault::NativeNavigationFailed));
    assert_eq!(owner.page_fault(), Some(ReadinessFault::NativeNavigationFailed));
    Ok(())
}

#[test]
fn renderer_snapshot_does_not_survive_actual_current_document_health_failure() -> Result {
    let mut owner = owner()?;
    let target = loaded(&mut owner)?;
    owner.dom_result(target, Some(positive(target)?), anchor())?;
    owner.barrier_complete(target)?;
    assert!(owner.render_document().is_some());
    owner.invalidate(ReadinessFault::SetupFailed);
    assert!(owner.render_document().is_none());
    Ok(())
}
#[test]
fn late_caught_setup_error_defeats_positive_dom_and_barrier() -> Result {
    let mut owner = owner()?;
    let target = loaded(&mut owner)?;
    owner.dom_result(target, Some(positive(target)?), anchor())?;
    assert_eq!(
        owner.console(ConsoleReport { context: 7, failure: StartFailure::SetupFailed }),
        Err(ReadinessFault::SetupFailed)
    );
    assert_eq!(owner.barrier_complete(target), Err(ReadinessFault::SetupFailed));
    assert_eq!(owner.poll_probe(anchor()), Err(ReadinessFault::SetupFailed));
    assert_eq!(owner.page_fault(), Some(ReadinessFault::SetupFailed));
    assert!(!owner.completed);
    Ok(())
}
#[test]
fn disabled_warning_remains_sticky_after_settings_or_globals_appear_positive() -> Result {
    let mut owner = owner()?;
    let target = loaded(&mut owner)?;
    assert_eq!(
        owner.console(ConsoleReport { context: 7, failure: StartFailure::Disabled }),
        Err(ReadinessFault::DisabledExtension)
    );
    assert_eq!(
        owner.dom_result(target, Some(positive(target)?), anchor()),
        Err(ReadinessFault::DisabledExtension)
    );
    assert_eq!(owner.page_fault(), None);
    Ok(())
}
#[test]
fn subframe_and_isolated_console_messages_cannot_supply_top_document_setup_failure() -> Result {
    let mut owner = owner()?;
    let target = loaded(&mut owner)?;
    owner.frame("child", "child-loader", Some("root"), "http://127.0.0.1:8188/child")?;
    owner.context(8, "child", "http://127.0.0.1:8188", true)?;
    owner.context(9, "root", "", false)?;
    for context in [8, 9, 99] {
        owner.console(ConsoleReport { context, failure: StartFailure::SetupFailed })?;
    }
    owner.dom_result(target, Some(positive(target)?), anchor())?;
    owner.barrier_complete(target)?;
    Ok(())
}
/// The browser named the script world but not yet the page: nobody can say whose word it is.
#[test]
fn a_start_failure_of_a_context_without_a_known_frame_is_no_evidence_to_trust() -> Result {
    let mut owner = owner()?;
    owner.navigation_started()?;
    owner.context(7, "root", "http://127.0.0.1:8188", true)?;
    assert_eq!(
        owner.console(ConsoleReport { context: 7, failure: StartFailure::SetupFailed }),
        Err(ReadinessFault::ContextLost)
    );
    Ok(())
}
#[test]
fn context_loss_cannot_be_repaired_by_positive_sample_or_late_barrier() -> Result {
    let mut owner = owner()?;
    let target = loaded(&mut owner)?;
    owner.dom_result(target, Some(positive(target)?), anchor())?;
    assert_eq!(owner.context_destroyed(7), Err(ReadinessFault::ContextLost));
    assert_eq!(owner.barrier_complete(target), Err(ReadinessFault::ContextLost));
    Ok(())
}
#[test]
fn foreign_callback_target_leaves_current_pending_evaluation_available() -> Result {
    let mut owner = owner()?;
    let target = loaded(&mut owner)?;
    let mut foreign = target;
    foreign.identity.navigation = Generation::new(2)?;
    assert_eq!(owner.dom_result(foreign, None, anchor()), Err(ReadinessFault::StaleProbe));
    assert!(owner.poll_probe(anchor())?.is_none());
    owner.dom_result(target, Some(positive(target)?), anchor())?;
    owner.barrier_complete(target)?;
    Ok(())
}
#[test]
fn matching_barrier_without_actual_dom_result_is_not_readiness() -> Result {
    let mut owner = owner()?;
    let target = loaded(&mut owner)?;
    assert_eq!(owner.barrier_complete(target), Err(ReadinessFault::MissingDomResult));
    assert!(!owner.completed);
    Ok(())
}
#[test]
fn frame_context_origin_and_loader_changes_invalidate_current_evidence() -> Result {
    let mut origin = owner()?;
    origin.navigation_started()?;
    origin.frame("root", "loader", None, "http://127.0.0.1:8188/")?;
    assert_eq!(
        origin.context(7, "root", "http://localhost:8188", true),
        Err(ReadinessFault::WrongOrigin)
    );
    let mut loader = owner()?;
    loaded(&mut loader)?;
    assert_eq!(
        loader.frame("root", "other-loader", None, "http://127.0.0.1:8188/"),
        Err(ReadinessFault::ContextLost)
    );
    Ok(())
}
/// Previews, players and documentation are embedded frames; the browser's own features and
/// extensions add script worlds. A page may hold any number of them, now and over a session.
#[test]
fn any_number_of_embedded_frames_and_script_worlds_leaves_the_page_ready() -> Result {
    let mut owner = owner()?;
    let target = loaded(&mut owner)?;
    let embed = |owner: &mut MainReadiness, round: i64| -> Result {
        for index in 0..500 {
            let (frame, world) = (format!("child{index}"), 1000 * round + 2 * index);
            owner.frame(&frame, "child-loader", Some("root"), "about:srcdoc")?;
            owner.context(world, &frame, "http://127.0.0.1:8188", true)?;
            owner.context(world + 1, "root", "chrome-extension://tool", false)?;
        }
        Ok(())
    };
    let remove = |owner: &mut MainReadiness, round: i64| -> Result {
        for index in 0..500 {
            owner.frame_detached(&format!("child{index}"))?;
            owner.context_destroyed(1000 * round + 2 * index)?;
            owner.context_destroyed(1000 * round + 2 * index + 1)?;
        }
        Ok(())
    };
    embed(&mut owner, 1)?;
    owner.dom_result(target, Some(positive(target)?), anchor())?;
    remove(&mut owner, 1)?;
    embed(&mut owner, 2)?;
    owner.barrier_complete(target)?;
    embed(&mut owner, 3)?;
    remove(&mut owner, 3)?;
    assert!(owner.ready());
    assert_eq!(owner.panel_context(), Some(7));
    assert_eq!(owner.context_destroyed(7), Err(ReadinessFault::ContextLost));
    Ok(())
}
#[test]
fn script_worlds_named_before_the_page_wait_for_it_in_a_fixed_list() -> Result {
    let mut early = owner()?;
    early.navigation_started()?;
    early.context(6, "root", "", true)?;
    early.context_destroyed(6)?;
    early.context(7, "root", "http://127.0.0.1:8188", true)?;
    for id in 8..=22 {
        early.context(id, "child", "", true)?;
    }
    early.context(23, "root", "", false)?;
    let mut full = early.unplaced_contexts;
    assert!(full.iter().all(Option::is_some));
    early.frame("root", "loader", None, "http://127.0.0.1:8188/")?;
    assert_eq!(early.default_context, Some(7));
    assert!(early.unplaced_contexts.iter().all(Option::is_none));

    let mut crowded = owner()?;
    crowded.navigation_started()?;
    std::mem::swap(&mut crowded.unplaced_contexts, &mut full);
    assert_eq!(crowded.context(24, "child", "", true), Err(ReadinessFault::ObservationOverflow));
    Ok(())
}
#[test]
fn the_page_has_one_script_world_of_its_own() -> Result {
    for (again, fault) in
        [(7, ReadinessFault::MalformedObservation), (9, ReadinessFault::ContextLost)]
    {
        let mut second = owner()?;
        loaded(&mut second)?;
        assert_eq!(second.context(again, "root", "http://127.0.0.1:8188", true), Err(fault));
        let mut unplaced = owner()?;
        unplaced.navigation_started()?;
        unplaced.context(7, "root", "http://127.0.0.1:8188", true)?;
        let early = unplaced.context(again, "root", "http://127.0.0.1:8188", true);
        let placed =
            early.and_then(|()| unplaced.frame("root", "loader", None, "http://127.0.0.1:8188/"));
        assert_eq!(placed, Err(fault));
    }
    Ok(())
}
#[test]
fn operation_exhaustion_and_cancellation_do_not_reuse_a_callback_identity() -> Result {
    let now = anchor();
    let mut exhausted = owner()?;
    let first = loaded(&mut exhausted)?;
    exhausted.dom_result(first, None, now)?;
    exhausted.next_operation = u64::MAX;
    assert_eq!(
        exhausted.poll_probe(now + Duration::from_millis(100)),
        Err(ReadinessFault::IdentityExhausted)
    );
    let mut cancelled = owner()?;
    let target = loaded(&mut cancelled)?;
    cancelled.invalidate(ReadinessFault::Cancelled);
    assert_eq!(
        cancelled.dom_result(target, Some(positive(target)?), now),
        Err(ReadinessFault::Cancelled)
    );
    Ok(())
}

#[test]
fn initial_blank_context_clearing_is_not_loss_of_current_document_evidence() -> Result {
    let mut owner = owner()?;
    owner.context(3, "blank", "", true)?;
    owner.navigation_started()?;
    owner.context_destroyed(3)?;
    owner.contexts_cleared()?;
    owner.frame("root", "loader", None, "http://127.0.0.1:8188/")?;
    owner.context(7, "root", "http://127.0.0.1:8188", true)?;
    owner.navigation_completed(true)?;
    let target = owner.poll_probe(anchor())?.ok_or("Current target missing")?;
    owner.dom_result(target, Some(positive(target)?), anchor())?;
    assert_eq!(owner.contexts_cleared(), Err(ReadinessFault::ContextLost));
    assert_eq!(owner.barrier_complete(target), Err(ReadinessFault::ContextLost));
    Ok(())
}

#[test]
fn validated_failure_detail_transfers_without_becoming_positive_readiness() -> Result {
    let mut owner = owner()?;
    let target = loaded(&mut owner)?;
    let receipt = ReadinessReceipt::parse(br#"{"schema_version":1,"launch_id":1,"navigation_generation":1,"outcome":{"status":"failed","failure":{"code":"frontend_unavailable","detail":"Original bounded probe failure"}}}"#)?;
    owner.dom_result(target, Some(receipt), anchor())?;
    let observed = owner.barrier_complete(target)?;
    assert!(!owner.ready());
    let ReadinessOutcome::Failed { failure } = observed.into_outcome() else {
        return Err("Failure became readiness".into());
    };
    assert_eq!(failure.detail, "Original bounded probe failure");
    Ok(())
}

#[test]
fn child_detachment_preserves_attribution_until_context_retirement_and_root_detachment_fails()
-> Result {
    let mut owner = owner()?;
    let target = loaded(&mut owner)?;
    owner.frame("child", "child-loader", Some("root"), "http://127.0.0.1:8188/child")?;
    owner.context(8, "child", "http://127.0.0.1:8188", true)?;
    owner.frame_detached("child")?;
    owner.context_destroyed(8)?;
    owner.dom_result(target, Some(positive(target)?), anchor())?;
    assert_eq!(owner.frame_detached("root"), Err(ReadinessFault::ContextLost));
    assert_eq!(owner.barrier_complete(target), Err(ReadinessFault::ContextLost));
    Ok(())
}

#[path = "main_readiness_probe_tests.rs"]
mod probe;

#[path = "main_readiness_frame_tests.rs"]
mod frame;
