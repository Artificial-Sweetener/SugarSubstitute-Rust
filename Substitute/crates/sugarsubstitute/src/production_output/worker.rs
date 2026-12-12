// SPDX-License-Identifier: AGPL-3.0-or-later
// Copyright (C) 2026 Artificial Sweetener and contributors
//! Decode one actual charged frame and parse at most32KiB on the finite worker.
use super::*;
use sugarsubstitute_contracts::{
    execution::JobContext,
    transcript::{OutputBatch, TranscriptChange},
};
use sugarsubstitute_supervision::lifecycle_protocol::{DecodedPayload, ReplyOutcome};
pub(super) struct Parsed {
    pub(super) delivery: Option<std::num::NonZeroU64>,
    pub(super) change: Option<TranscriptChange>,
    pub(super) snapshot: Option<OutputSnapshot>,
    pub(super) notice: Option<BackendNotice>,
}
pub(super) fn check(context: &JobContext) -> Result<(), OutputError> {
    if context.cancellation_requested() {
        return Err(OutputError::Cancelled);
    }
    if context.deadline().is_none_or(|deadline| context.now() >= deadline) {
        return Err(OutputError::Deadline);
    }
    Ok(())
}
pub(super) fn parse(
    source: &state::Source,
    binding: OutputBinding,
    pending: Pending,
    ack: Option<std::num::NonZeroU64>,
    context: &JobContext,
) -> Result<Parsed, OutputError> {
    source.check(context)?;
    let _scratch = context.memory().claim(TRANSFER_BYTES).map_err(OutputError::Claim)?;
    let mut state = source.state.lock().map_err(|_| OutputError::Poisoned)?;
    let state::State { transcript, frame, reported } = &mut *state;
    let frame = frame.as_ref().ok_or(OutputError::Order)?;
    let decoded = FrameCodec::decode(frame.as_bytes())?;
    let DecodedPayload::Reply(reply) = decoded.payload else {
        return Err(OutputError::identity("frame_payload"));
    };
    if let Some(notice) = recovery::notice(binding, pending, decoded.header, reply)? {
        if let BackendNotice::Unavailable { status, affected_clients, .. } = notice
            && !(status == 0
                && matches!(reply, ReplyOutcome::BackendUnavailable { requested: true, .. }))
            && !*reported
        {
            *reported = true;
            let resource = transcript.resource();
            let report = backend_report(transcript, status, affected_clients);
            let result =
                crate::diagnostics::RecordsBase::RunningImage.resolve().and_then(|installation| {
                    sugarsubstitute_supervision::coordinator_report::leave_backend(
                        &installation,
                        resource,
                        &report,
                    )
                });
            if let Err(cause) = result {
                tracing::error!(operation="backend_incident_write",?resource,status,%cause,"Could not retain the ComfyUI exit report");
            }
        }
        return Ok(Parsed { delivery: None, change: None, snapshot: None, notice: Some(notice) });
    }
    match reply {
        ReplyOutcome::OutputIdle(lease) if lease == binding.lease => {
            Ok(Parsed { delivery: None, change: None, snapshot: None, notice: None })
        }
        ReplyOutcome::OutputDelivery(delivery) => {
            if delivery.lease != binding.lease
                || delivery.delivery_id.get()
                    != ack
                        .map_or(Some(1), |v| v.get().checked_add(1))
                        .ok_or_else(|| OutputError::identity("delivery_sequence_overflow"))?
            {
                return Err(OutputError::identity("delivery_lease_or_sequence"));
            }
            let parsed = apply_delivery(transcript, binding, delivery, &source.custody)?;
            drop(state);
            check(context)?;
            Ok(parsed)
        }
        _ => Err(OutputError::identity("reply_kind")),
    }
}

/// Apply already-validated matching data; this creates no frame or native proof.
pub(super) fn apply_delivery(
    transcript: &mut sugarsubstitute_application::transcript::TranscriptStore,
    binding: OutputBinding,
    delivery: sugarsubstitute_supervision::lifecycle_protocol::OutputDelivery<'_>,
    custody: &snapshot::SourceCustody,
) -> Result<Parsed, OutputError> {
    let batch = OutputBatch::new(
        binding.resource,
        delivery.stream,
        delivery.sequence,
        delivery.bytes,
        delivery.gap,
        delivery.end,
    )?;
    let change = transcript.apply(&batch)?;
    drop(batch);
    let view =
        transcript.snapshot_tail(sugarsubstitute_application::transcript::MAX_SNAPSHOT_RECORDS)?;
    Ok(Parsed {
        delivery: Some(delivery.delivery_id),
        change: Some(change),
        snapshot: Some(OutputSnapshot::new(view, custody.clone())),
        notice: None,
    })
}

/// A Python process exit has no Rust panic convention. Only known Windows faults
/// acquire a name here. The report stays useful after the old source has retired.
pub(super) fn backend_report(
    transcript: &sugarsubstitute_application::transcript::TranscriptStore,
    status: u32,
    clients: u16,
) -> String {
    use std::fmt::Write as _;
    use sugarsubstitute_contracts::{incident::FailureCause, update::attempt::sanitize};
    let resource = transcript.resource();
    let mut report = format!(
        "ComfyUI stopped\nBackend {} generation {}\nExit 0x{status:08X} ({status})\nAffected sessions {clients}\n",
        resource.id.get(),
        resource.generation.get()
    );
    if let Some(cause) = FailureCause::from_exception(status) {
        let _ = writeln!(report, "Windows exception {cause:?}");
    }
    let _ = writeln!(
        report,
        "Console revision {}. {:?}\n",
        transcript.revision(),
        transcript.diagnostics()
    );
    let mut retained = false;
    for record in transcript.recent(24) {
        retained = true;
        let text = record.text();
        let clean = if text.len() > 1024 {
            "[long console line omitted]".to_owned()
        } else {
            sanitize(&crate::diagnostics::scrubber().scrub(text))
        };
        let _ = writeln!(report, "{:?} {clean}", record.stream());
    }
    if !retained {
        report.push_str("No console output reached this session.\n");
    }
    report.push_str("\nUse Restart ComfyUI in the application menu when available.\n");
    report
}
