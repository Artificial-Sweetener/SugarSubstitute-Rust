// SPDX-License-Identifier: AGPL-3.0-or-later
// Copyright (C) 2026 Artificial Sweetener and contributors
//! The coordinator's update status and the child's restart-to-apply and check requests on the wire.
use super::*;
use std::num::NonZeroU64;
use sugarsubstitute_contracts::lifecycle::{QueueLoss, WorkflowQueue};

#[test]
fn update_status_and_restart_intent_round_trip_with_their_identity_rules() -> TestResult {
    let revision = NonZeroU64::new(5).ok_or("zero revision")?;
    let status = br#"{"activity":null}"#;
    let source =
        encoded(WirePayload::UpdateStatus { revision, workflow: WorkflowQueue::Busy, status })?;
    let decoded = FrameCodec::decode(&source)?;
    assert!(decoded.header.request.is_none());
    let DecodedPayload::UpdateStatus { revision: read, workflow, status: bytes } = decoded.payload
    else {
        return Err("update status changed kind".into());
    };
    assert_eq!((read, workflow, bytes), (revision, WorkflowQueue::Busy, status.as_slice()));
    // Every queue reading keeps its own tag, so the child learns why a queue is unobserved.
    let readings = [
        (WorkflowQueue::Idle, 1),
        (WorkflowQueue::Busy, 2),
        (WorkflowQueue::Unobserved(QueueLoss::NotFollowed), 3),
        (WorkflowQueue::Unobserved(QueueLoss::ConnectionLost), 4),
        (WorkflowQueue::Unobserved(QueueLoss::BackendChanged), 5),
        (WorkflowQueue::Unobserved(QueueLoss::UnreadableStatus), 6),
    ];
    let tag_at = crate::lifecycle_protocol::HEADER_BYTES + 8;
    for (queue, tag) in readings {
        let source = encoded(WirePayload::UpdateStatus { revision, workflow: queue, status })?;
        assert_eq!(source[tag_at], tag, "{queue:?}");
        let decoded = FrameCodec::decode(&source)?;
        assert!(
            matches!(decoded.payload, DecodedPayload::UpdateStatus { workflow, .. } if workflow == queue)
        );
    }
    for unknown in [0, 7, u8::MAX] {
        let mut source =
            encoded(WirePayload::UpdateStatus { revision, workflow: WorkflowQueue::Idle, status })?;
        source[tag_at] = unknown;
        assert!(
            matches!(FrameCodec::decode(&source), Err(ProtocolError::UnsupportedTag)),
            "queue tag {unknown} is no reading"
        );
    }

    let source = encoded(WirePayload::RestartToApply)?;
    let decoded = FrameCodec::decode(&source)?;
    assert!(decoded.header.request.is_some());
    assert!(matches!(decoded.payload, DecodedPayload::RestartToApply));

    let source = encoded(WirePayload::CheckForUpdates)?;
    assert_eq!(u16::from_le_bytes([source[12], source[13]]), 24);
    let decoded = FrameCodec::decode(&source)?;
    assert!(decoded.header.request.is_some());
    assert!(matches!(decoded.payload, DecodedPayload::CheckForUpdates));
    let mut unrequested = header(24)?;
    unrequested.request = None;
    let message = WireMessage { header: unrequested, payload: WirePayload::CheckForUpdates };
    assert!(matches!(FrameCodec::encode(&message, &mut [0; 256]), Err(ProtocolError::Identity)));

    let mut close = header(25)?;
    close.request = None;
    let mut source = vec![0; 256];
    let length = FrameCodec::encode(
        &WireMessage { header: close, payload: WirePayload::CloseRequest },
        &mut source,
    )?;
    source.truncate(length);
    assert_eq!(source.len(), HEADER_BYTES);
    assert_eq!(u16::from_le_bytes([source[12], source[13]]), 25);
    let decoded = FrameCodec::decode(&source)?;
    assert!(decoded.header.request.is_none());
    assert!(matches!(decoded.payload, DecodedPayload::CloseRequest));
    close.request = Some(RequestId::new(13)?);
    let message = WireMessage { header: close, payload: WirePayload::CloseRequest };
    assert!(matches!(FrameCodec::encode(&message, &mut [0; 256]), Err(ProtocolError::Identity)));

    let mut with_request = header(22)?;
    with_request.request = Some(RequestId::new(13)?);
    let message = WireMessage {
        header: with_request,
        payload: WirePayload::UpdateStatus { revision, workflow: WorkflowQueue::Idle, status },
    };
    assert!(matches!(FrameCodec::encode(&message, &mut [0; 256]), Err(ProtocolError::Identity)));
    Ok(())
}

#[test]
fn malformed_update_status_frames_reject() -> TestResult {
    let revision = NonZeroU64::new(1).ok_or("zero revision")?;
    let source = encoded(WirePayload::UpdateStatus {
        revision,
        workflow: WorkflowQueue::Idle,
        status: b"{}",
    })?;
    let payload = HEADER_BYTES;
    let mut zero_revision = source.clone();
    zero_revision[payload..payload + 8].copy_from_slice(&0u64.to_le_bytes());
    assert!(FrameCodec::decode(&zero_revision).is_err());
    let mut unknown_activity = source.clone();
    unknown_activity[payload + 8] = 7;
    assert!(matches!(FrameCodec::decode(&unknown_activity), Err(ProtocolError::UnsupportedTag)));
    let mut overlong = source.clone();
    overlong[payload + 9..payload + 13]
        .copy_from_slice(&(MAX_UPDATE_STATUS_BYTES as u32 + 1).to_le_bytes());
    assert!(matches!(FrameCodec::decode(&overlong), Err(ProtocolError::Length)));
    for payload in [WirePayload::RestartToApply, WirePayload::CheckForUpdates] {
        let mut trailing = encoded(payload)?;
        trailing.push(0);
        set_length(&mut trailing);
        assert!(matches!(FrameCodec::decode(&trailing), Err(ProtocolError::TrailingBytes)));
    }
    let oversized = vec![b' '; MAX_UPDATE_STATUS_BYTES + 1];
    let message = WireMessage {
        header: header(22)?,
        payload: WirePayload::UpdateStatus {
            revision,
            workflow: WorkflowQueue::Idle,
            status: &oversized,
        },
    };
    assert!(matches!(
        FrameCodec::encode(&message, &mut vec![0; MAX_FRAME_BYTES]),
        Err(ProtocolError::Length)
    ));
    Ok(())
}
