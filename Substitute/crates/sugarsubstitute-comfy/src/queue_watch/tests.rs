// SPDX-License-Identifier: AGPL-3.0-or-later
// Copyright (C) 2026 Artificial Sweetener and contributors
use super::*;

fn status(remaining: &str) -> String {
    format!(
        r#"{{"type":"status","data":{{"status":{{"exec_info":{{"queue_remaining":{remaining}}}}},"sid":"abc"}}}}"#
    )
}

#[test]
fn only_status_messages_state_the_queue() {
    assert_eq!(queue_activity(&status("0")), Some(QueueActivity::Idle));
    assert_eq!(queue_activity(&status("3")), Some(QueueActivity::Busy));
    for other in [
        r#"{"type":"executing","data":{"node":null,"prompt_id":"p"}}"#.to_owned(),
        r#"{"type":7,"data":{"status":{"exec_info":{"queue_remaining":0}}}}"#.to_owned(),
        "not json".to_owned(),
    ] {
        assert_eq!(queue_activity(&other), None, "{other}");
    }
}

#[test]
fn a_status_without_a_readable_count_is_an_unreadable_queue_not_silence() {
    for unreadable in [
        r#"{"type":"status"}"#.to_owned(),
        r#"{"type":"status","data":{"status":{}}}"#.to_owned(),
        r#"{"type":"status","data":{"status":{"exec_info":{"queue_pending":1}}}}"#.to_owned(),
        status("-1"),
        status("1.5"),
        status("\"2\""),
        status("null"),
    ] {
        assert_eq!(queue_activity(&unreadable), Some(QueueActivity::Unreadable), "{unreadable}");
    }
}

#[cfg(windows)]
#[test]
fn a_watch_reports_only_a_change_from_what_it_knew() {
    use sugarsubstitute_execution::loopback_websocket::Incoming;
    let busy = status("1");
    assert_eq!(watch::changed(&Incoming::Text(&busy), None), Some(QueueActivity::Busy));
    assert_eq!(watch::changed(&Incoming::Text(&busy), Some(QueueActivity::Busy)), None);
    assert_eq!(
        watch::changed(&Incoming::Text(&status("0")), Some(QueueActivity::Busy)),
        Some(QueueActivity::Idle)
    );
    assert_eq!(watch::changed(&Incoming::Discarded { bytes: 9, binary: true }, None), None);
    let unreadable = status("\"many\"");
    assert_eq!(
        watch::changed(&Incoming::Text(&unreadable), Some(QueueActivity::Idle)),
        Some(QueueActivity::Unreadable),
        "an unreadable status ends what was known"
    );
    assert_eq!(
        watch::changed(&Incoming::Text(&unreadable), Some(QueueActivity::Unreadable)),
        None,
        "the same unreadable status again is no change, so the connection is kept"
    );
    assert_eq!(
        watch::changed(&Incoming::Text(&busy), Some(QueueActivity::Unreadable)),
        Some(QueueActivity::Busy)
    );
}

#[cfg(windows)]
#[test]
fn the_endpoint_is_loopback_with_this_process_as_client() -> Result<(), Box<dyn std::error::Error>>
{
    use sugarsubstitute_contracts::configuration::LoopbackOrigin;
    let origin = LoopbackOrigin::parse("http://localhost:8188", 8188)?;
    use sugarsubstitute_execution::loopback_websocket::{LoopbackFamily, Target};
    let expected = Target::loopback(
        LoopbackFamily::Ipv4,
        8188,
        &format!("/api/ws?clientId=sugarsubstitute-queue-{}", std::process::id()),
    )?;
    assert_eq!(target(origin)?, expected);
    Ok(())
}

/// What ComfyUI 0.50.0 sent a socket that queued nothing while two other clients queued a held
/// prompt and an image prompt, in arrival order. ComfyUI 0.29.0 sent the same seven frames.
/// Recorded from isolated hosts on 2026-12-24.
const CORE_WATCHER_FRAMES: [&str; 7] = [
    r#"{"type": "status", "data": {"status": {"exec_info": {"queue_remaining": 0}}, "sid": "sugarsubstitute-queue-1001"}}"#,
    r#"{"type": "status", "data": {"status": {"exec_info": {"queue_remaining": 1}}}}"#,
    r#"{"type": "status", "data": {"status": {"exec_info": {"queue_remaining": 1}}}}"#,
    r#"{"type": "status", "data": {"status": {"exec_info": {"queue_remaining": 2}}}}"#,
    r#"{"type": "status", "data": {"status": {"exec_info": {"queue_remaining": 1}}}}"#,
    r#"{"type": "status", "data": {"status": {"exec_info": {"queue_remaining": 1}}}}"#,
    r#"{"type": "status", "data": {"status": {"exec_info": {"queue_remaining": 0}}}}"#,
];

/// What the same core sent, between its statuses, to the client whose held prompt ran.
const CORE_EXECUTION_FRAMES: [&str; 7] = [
    r#"{"type": "execution_start", "data": {"prompt_id": "c70f213d-500a-400e-9096-ba0f9ee6072f", "timestamp": 1798096510345}}"#,
    r#"{"type": "execution_cached", "data": {"nodes": [], "prompt_id": "c70f213d-500a-400e-9096-ba0f9ee6072f", "timestamp": 1798096510346}}"#,
    r#"{"type": "progress_state", "data": {"prompt_id": "c70f213d-500a-400e-9096-ba0f9ee6072f", "nodes": {"1": {"value": 0.0, "max": 1.0, "state": "running", "node_id": "1", "prompt_id": "c70f213d-500a-400e-9096-ba0f9ee6072f", "display_node_id": "1", "parent_node_id": null, "real_node_id": "1"}}}}"#,
    r#"{"type": "executing", "data": {"node": "1", "display_node": "1", "prompt_id": "c70f213d-500a-400e-9096-ba0f9ee6072f"}}"#,
    r#"{"type": "progress_state", "data": {"prompt_id": "c70f213d-500a-400e-9096-ba0f9ee6072f", "nodes": {"1": {"value": 1.0, "max": 1.0, "state": "finished", "node_id": "1", "prompt_id": "c70f213d-500a-400e-9096-ba0f9ee6072f", "display_node_id": "1", "parent_node_id": null, "real_node_id": "1"}}}}"#,
    r#"{"type": "execution_success", "data": {"prompt_id": "c70f213d-500a-400e-9096-ba0f9ee6072f", "timestamp": 1798096510353}}"#,
    r#"{"type": "executing", "data": {"node": null, "prompt_id": "c70f213d-500a-400e-9096-ba0f9ee6072f"}}"#,
];

#[test]
fn an_actual_cores_statuses_read_as_its_queue_and_its_execution_messages_as_nothing() {
    use QueueActivity::{Busy, Idle};
    let read: Vec<_> = CORE_WATCHER_FRAMES.iter().map(|frame| queue_activity(frame)).collect();
    assert_eq!(
        read,
        [Some(Idle), Some(Busy), Some(Busy), Some(Busy), Some(Busy), Some(Busy), Some(Idle)]
    );
    for frame in CORE_EXECUTION_FRAMES {
        assert_eq!(queue_activity(frame), None, "{frame}");
    }
}

#[cfg(windows)]
#[test]
fn a_watch_following_an_actual_core_reports_each_change_of_its_queue_once() {
    use sugarsubstitute_execution::loopback_websocket::Incoming;
    let mut known = None;
    let mut changes = Vec::new();
    for frame in CORE_WATCHER_FRAMES {
        if let Some(activity) = watch::changed(&Incoming::Text(frame), known) {
            known = Some(activity);
            changes.push(activity);
        }
    }
    assert_eq!(changes, [QueueActivity::Idle, QueueActivity::Busy, QueueActivity::Idle]);
}
