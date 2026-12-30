// SPDX-License-Identifier: AGPL-3.0-or-later
// Copyright (C) 2026 Artificial Sweetener and contributors
//! Close the real finite output owner; fake only returned wire bytes and worker boundaries.
use super::*;
use crate::completion_wake::wait_while_watched;
use std::sync::{Arc, Condvar, Mutex};
use sugarsubstitute_supervision::lifecycle_protocol::ReplyOutcome;

#[derive(Default)]
struct Gate {
    open: Mutex<bool>,
    changed: Condvar,
}
impl Gate {
    fn open(&self) {
        *self.open.lock().unwrap_or_else(std::sync::PoisonError::into_inner) = true;
        self.changed.notify_all();
    }
    fn wait(&self) -> TestResult {
        let open = self.open.lock().map_err(|_| "Boundary poisoned")?;
        drop(wait_while_watched(
            &self.changed,
            open,
            || "the external worker boundary to open".to_owned(),
            |open| !*open,
        ));
        Ok(())
    }
}
struct Release(Arc<Gate>);
impl Drop for Release {
    fn drop(&mut self) {
        self.0.open();
    }
}
fn bytes(header: WireHeader, reply: ReplyOutcome<'_>) -> TestResult<Vec<u8>> {
    let mut bytes = [0; 512];
    let n = FrameCodec::encode(
        &WireMessage { header, payload: WirePayload::Reply(reply) },
        &mut bytes,
    )?;
    Ok(bytes[..n].to_vec())
}

/// Managed desktops keep a capture reservation throughout an overview acquisition.
#[test]
fn output_and_storage_progress_during_managed_image_acquisition() -> TestResult {
    let mut rig = Rig::new()?;
    let hold = |id, class| -> TestResult<_> {
        let entered = Arc::new(Gate::default());
        let returned = Arc::new(Gate::default());
        let release = Release(returned.clone());
        let started = entered.clone();
        let job = rig.client.submit_blocking(
            &rig.scope,
            JobSpec { class, ..spec(JobId::new(id)?, TRANSFER_BYTES) },
            move |_| {
                started.open();
                returned.wait().map_err(|_| OutputError::Poisoned)
            },
        )?;
        entered.wait()?;
        Ok((job, release))
    };
    let (mut capture, release_capture) = hold(1, JobClass::InfrastructureLifecycle)?;
    let (mut acquisition, release_acquisition) = hold(2, JobClass::ImageAcquisition)?;
    let mut reply = rig.client.submit_blocking(
        &rig.scope,
        spec(JobId::new(3)?, TRANSFER_BYTES),
        |context| worker::check(&context),
    )?;
    rig.result(&mut reply)?;
    let mut save = rig.client.submit_blocking(
        &rig.scope,
        JobSpec { class: JobClass::InfrastructureOrdinary, ..spec(JobId::new(4)?, TRANSFER_BYTES) },
        |context| worker::check(&context),
    )?;
    rig.result(&mut save)?;
    drop(release_acquisition);
    rig.result(&mut acquisition)?;
    drop(release_capture);
    rig.result(&mut capture)?;
    rig.finish()
}

/// Ordinary storage work must leave room for a reply.
#[test]
fn output_progresses_while_ordinary_infrastructure_is_occupied() -> TestResult {
    let mut rig = Rig::new()?;
    let entered = Arc::new(Gate::default());
    let returned = Arc::new(Gate::default());
    let release = Release(returned.clone());
    let started = entered.clone();
    let mut acquisition = rig.client.submit_blocking(
        &rig.scope,
        JobSpec { class: JobClass::InfrastructureOrdinary, ..spec(JobId::new(1)?, TRANSFER_BYTES) },
        move |_| {
            started.open();
            returned.wait().map_err(|_| OutputError::Poisoned)
        },
    )?;
    entered.wait()?;
    let mut reply = rig.client.submit_blocking(
        &rig.scope,
        spec(JobId::new(2)?, TRANSFER_BYTES),
        |context| worker::check(&context),
    )?;
    // Only one slot remains. The next eligible lifecycle job fences all earlier eligible work.
    let mut fence = rig.client.submit_blocking(
        &rig.scope,
        JobSpec {
            class: JobClass::InfrastructureLifecycle,
            ..spec(JobId::new(3)?, TRANSFER_BYTES)
        },
        |context| worker::check(&context),
    )?;
    rig.result(&mut fence)?;
    let completion = reply.try_take_completion();
    drop(release);
    rig.result(&mut acquisition)?;
    let completion = completion.ok_or("Reply blocked behind ordinary acquisition")?;
    assert!(matches!(completion.outcome, JobOutcome::Success(())));
    drop(completion);
    rig.finish()
}

/// Slow storage can hold every worker for minutes. The reply waits for its turn and is read then.
#[test]
fn a_reply_is_read_however_long_it_waited_for_a_worker() -> TestResult {
    let mut rig = Rig::new()?;
    let mut output = output(&rig)?;
    let hold = |id| -> TestResult<_> {
        let entered = Arc::new(Gate::default());
        let returned = Arc::new(Gate::default());
        let release = Release(returned.clone());
        let started = entered.clone();
        let job = rig.client.submit_blocking(
            &rig.scope,
            spec(JobId::new(id)?, TRANSFER_BYTES),
            move |_| {
                started.open();
                returned.wait().map_err(|_| OutputError::Poisoned)
            },
        )?;
        entered.wait()?;
        Ok((job, release))
    };
    let (mut first, release_first) = hold(2)?;
    let (mut second, release_second) = hold(3)?;
    let h = header(binding()?, 2)?;
    output.prepare_pull(h, Moment::from_nanos(100))?;
    output.admitted_request(h)?;
    let pending = output.pending.ok_or("Pull missing")?;
    output.read(&rig.client, &rig.scope, JobId::new(4)?, pending)?;
    rig.pass(std::time::Duration::from_secs(600))?;
    drop(release_first);
    drop(release_second);
    rig.notice(&mut output)?;
    let cause = output.take_applied().err().ok_or("The absent frame was read")?;
    assert!(matches!(cause, OutputError::Terminal(TerminalKind::Failure)), "{cause:?}");
    // The worker ran and gave its own answer: this test hands it no frame.
    assert!(matches!(output.failure(), Some(OutputError::Order)));
    assert!(matches!(rig.ended(&mut first)?.outcome, JobOutcome::Success(())));
    assert!(matches!(rig.ended(&mut second)?.outcome, JobOutcome::Success(())));
    drop(output);
    rig.finish()
}

#[test]
fn closed_prepared_pull_preserves_original_until_exact_withdrawal() -> TestResult {
    let rig = Rig::new()?;
    let mut output = output(&rig)?;
    let h = header(binding()?, 2)?;
    let until = Moment::from_nanos(100);
    output.prepare_pull(h, until)?;
    output.close();
    assert_eq!(output.retiring_pull(), Some((h, until, false)));
    assert!(matches!(output.prepare_pull(header(binding()?, 3)?, until), Err(OutputError::Order)));
    assert!(matches!(
        output.finish_retiring_pull(header(binding()?, 3)?),
        Err(OutputError::Identity)
    ));
    assert_eq!(output.retiring_pull(), Some((h, until, false)));
    output.finish_retiring_pull(h)?;
    assert!(output.retiring_pull().is_none());
    assert!(output.acknowledged.is_none());
    assert_eq!(rig.scope.snapshot().reserved_bytes, SOURCE_BYTES);
    Ok(())
}

#[test]
fn closed_admitted_pull_validates_original_idle_without_job_or_ack() -> TestResult {
    let rig = Rig::new()?;
    let mut output = output(&rig)?;
    let b = binding()?;
    let h = header(b, 2)?;
    output.prepare_pull(h, Moment::from_nanos(100))?;
    output.admitted_request(h)?;
    let reply = bytes(h, ReplyOutcome::OutputIdle(b.lease))?;
    assert!(matches!(output.validate_retiring_reply(&reply), Err(OutputError::Order)));
    output.close();
    assert_eq!(output.validate_retiring_reply(&reply)?, h);
    let mut foreign = b.lease;
    foreign.lease = LeaseId::new(2)?;
    for reply in [
        bytes(header(b, 3)?, ReplyOutcome::OutputIdle(b.lease))?,
        bytes(h, ReplyOutcome::OutputIdle(foreign))?,
    ] {
        assert!(matches!(output.validate_retiring_reply(&reply), Err(OutputError::Identity)));
    }
    assert_eq!(output.retiring_pull(), Some((h, Moment::from_nanos(100), true)));
    assert!(!output.worker_pending());
    assert!(output.acknowledged.is_none());
    Ok(())
}

#[test]
fn closed_delivery_requires_exact_next_id_and_never_publishes_or_acks() -> TestResult {
    let rig = Rig::new()?;
    let mut output = output(&rig)?;
    let b = binding()?;
    let h = header(b, 2)?;
    output.acknowledged = NonZeroU64::new(4);
    output.prepare_pull(h, Moment::from_nanos(100))?;
    output.admitted_request(h)?;
    output.close();
    for id in [4, 6, 5] {
        let wire = bytes(
            h,
            ReplyOutcome::OutputDelivery(OutputDelivery {
                lease: b.lease,
                delivery_id: NonZeroU64::new(id).ok_or("Zero delivery")?,
                stream: OutputStream::Stdout,
                sequence: StreamSequence::new(1)?,
                gap: None,
                end: false,
                bytes: b"unpublished",
            }),
        )?;
        let result = output.validate_retiring_reply(&wire);
        if id == 5 {
            assert_eq!(result?, h);
        } else {
            assert!(matches!(result, Err(OutputError::Identity)));
        }
    }
    assert_eq!(output.acknowledged.map(NonZeroU64::get), Some(4));
    assert!(
        output
            .source
            .state
            .lock()
            .map_err(|_| "Source poisoned")?
            .transcript
            .snapshot_tail(1)?
            .records()
            .next()
            .is_none()
    );
    assert!(!output.worker_pending());
    Ok(())
}

fn worker_boundary(failure: Option<OutputError>) -> TestResult {
    let genuine_failure = failure.is_some();
    let transcript = match &failure {
        Some(OutputError::Transcript(cause)) => Some(*cause),
        _ => None,
    };
    let mut rig = Rig::new()?;
    let mut output = output(&rig)?;
    let h = header(binding()?, 2)?;
    output.prepare_pull(h, Moment::from_nanos(100))?;
    output.admitted_request(h)?;
    let entered = Arc::new(Gate::default());
    let returned = Arc::new(Gate::default());
    let release = Release(returned.clone());
    let worker_entered = entered.clone();
    let mut input = Some((output.source.clone(), returned.clone()));
    // The external parser boundary is controlled; scope, source, cancellation, notices,
    // actual finite completion and owner consumption are the production implementations.
    output.job = Some(rig.client.submit_blocking_owned_input(
        &rig.scope,
        spec(JobId::new(2)?, TRANSFER_BYTES),
        &mut input,
        move |(source, returned), context| {
            source.check(&context)?;
            worker_entered.open();
            returned.wait().map_err(|_| OutputError::Poisoned)?;
            if let Some(cause) = failure {
                return Err(cause);
            }
            worker::check(&context)?;
            Ok(worker::Parsed { delivery: None, change: None, snapshot: None, notice: None })
        },
    )?);
    entered.wait()?;
    output.close();
    assert!(output.worker_pending());
    assert!(output.take_applied()?.is_none());
    assert!(matches!(output.take_unparsed_frame(), Err(OutputError::Order)));
    assert_eq!(output.retiring_pull(), Some((h, Moment::from_nanos(100), true)));
    assert!(rig.scope.snapshot().reserved_bytes >= SOURCE_BYTES);
    drop(release);
    rig.notice(&mut output)?;
    let cause = output.take_applied().err().ok_or("Closed terminal not observed")?;
    assert!(!output.worker_pending());
    assert_eq!(output.expected_retirement_terminal(&cause), !genuine_failure);
    if let Some(expected) = transcript {
        assert!(matches!(cause, OutputError::Transcript(actual) if actual == expected));
        assert!(
            matches!(output.failure(), Some(OutputError::Transcript(actual)) if *actual == expected)
        );
    } else if genuine_failure {
        assert!(matches!(output.failure(), Some(OutputError::Identity)));
    }
    assert!(output.terminal.is_some());
    assert_eq!(output.retiring_pull(), Some((h, Moment::from_nanos(100), true)));
    assert!(output.acknowledged.is_none());
    assert_eq!(rig.scope.snapshot().reserved_bytes, SOURCE_BYTES + TRANSFER_BYTES);
    drop(output);
    rig.finish()?;
    assert_eq!(rig.scope.snapshot().reserved_bytes, 0);
    Ok(())
}

#[test]
fn closed_running_worker_cancellation_waits_for_actual_return_and_keeps_original_pull() -> TestResult
{
    worker_boundary(None)
}
#[test]
fn closed_running_worker_keeps_genuine_failure_across_actual_cancellation() -> TestResult {
    for cause in [OutputError::Identity, OutputError::Transcript(TranscriptError::Sequence)] {
        worker_boundary(Some(cause))?;
    }
    Ok(())
}

#[test]
fn successful_worker_completed_before_close_retains_actual_success_without_ack() -> TestResult {
    let rig = Rig::new()?;
    let mut output = output(&rig)?;
    let h = header(binding()?, 2)?;
    output.prepare_pull(h, Moment::from_nanos(100))?;
    output.admitted_request(h)?;
    let mut source = Some(output.source.clone());
    output.job = Some(rig.client.submit_blocking_owned_input(
        &rig.scope,
        spec(JobId::new(2)?, TRANSFER_BYTES),
        &mut source,
        |source, context| {
            source.check(&context)?;
            Ok(worker::Parsed { delivery: None, change: None, snapshot: None, notice: None })
        },
    )?);
    rig.notice(&mut output)?;
    output.close();
    let cause = output.take_applied().err().ok_or("Closed success not retained")?;
    assert!(output.expected_retirement_terminal(&cause));
    assert!(matches!(output.terminal.as_ref().map(|t| &t.outcome), Some(JobOutcome::Success(_))));
    assert!(!output.worker_pending());
    assert!(output.acknowledged.is_none());
    assert_eq!(output.retiring_pull(), Some((h, Moment::from_nanos(100), true)));
    Ok(())
}
