// SPDX-License-Identifier: AGPL-3.0-or-later
// Copyright (C) 2026 Artificial Sweetener and contributors
//! Verify the real transaction queue and immutable cleanup budget without native authority fakes.
use super::*;
#[test]
fn passive_startup_capture_diagnostic_classifies_original_snapshots_without_a_new_budget()
-> Result<()> {
    use sugarsubstitute_desktop::StartupCaptureState as State;
    let budget = ShutdownBudget::new(Moment::from_nanos(50))?;
    let cause = sugarsubstitute_execution::windows::NativeObservationError::new(
        "counter_deadline_conversion",
        std::io::Error::other("original private counter"),
    );
    for (snapshot, expected) in [
        (None, State::Absent),
        (Some(CaptureCleanupSnapshot::Dormant), State::Dormant),
        (Some(CaptureCleanupSnapshot::Requested), State::Requested),
        (
            Some(CaptureCleanupSnapshot::Latched { budget, counter: Err(cause.clone()) }),
            State::CounterFailed,
        ),
        (Some(CaptureCleanupSnapshot::ClockUnavailable(cause)), State::ClockUnavailable),
    ] {
        assert_eq!(diagnostic::capture_category(snapshot), expected);
    }
    assert_eq!(budget, ShutdownBudget::new(Moment::from_nanos(50))?);
    Ok(())
}

#[test]
fn direct_startup_close_causes_keep_sealed_native_and_request_categories_without_formatting()
-> Result<()> {
    use sugarsubstitute_desktop::{
        StartupCauseCode as Code, StartupNativeCause as Native, StartupRequestCause as Request,
    };
    let known = sugarsubstitute_execution::windows::NativeObservationError::new(
        "execution_qpc_counter",
        std::io::Error::from_raw_os_error(233),
    );
    assert_eq!(diagnostic::cause_code(&known), Code::Native(Native::CounterQuery, Some(233)));
    assert_eq!(
        diagnostic::cause_code(&bootstrap::ChildBootstrapIssue::Transport),
        Code::Bootstrap(sugarsubstitute_desktop::StartupBootstrapCause::Transport)
    );
    let private = sugarsubstitute_execution::windows::NativeObservationError::new(
        "PRIVATE_UNREGISTERED_STAGE",
        std::io::Error::other("PRIVATE_PAYLOAD"),
    );
    assert_eq!(diagnostic::cause_code(&private), Code::Native(Native::Other, None));
    assert_eq!(
        diagnostic::cause_code(&requests::RequestError::Deadline),
        Code::Request(Request::Deadline)
    );
    assert_eq!(
        diagnostic::cause_code(&std::io::Error::from(std::io::ErrorKind::TimedOut)),
        Code::TimedOut
    );
    assert_eq!(known.stage(), "execution_qpc_counter");
    Ok(())
}
#[test]
fn earlier_native_budget_keeps_complete_start_grace_and_total() -> Result<()> {
    let first = ShutdownBudget::new(Moment::from_nanos(10))?;
    let later = ShutdownBudget::new(Moment::from_nanos(20))?;
    let mut state = ChildShutdown::new();
    state.retain_budget(later);
    state.retain_budget(first);
    state.retain_budget(later);
    assert_eq!(state.budget, Some(first));
    assert!(!state.native_retired);
    assert!(!state.intent_done);
    assert!(!state.completed_done);
    Ok(())
}
#[test]
fn five_control_slots_reject_finite_overload_without_erasing_original_fifo() -> Result<()> {
    let mut state = ChildShutdown::new();
    for control in [
        Control::CheckForUpdates,
        Control::RestartToApply,
        Control::ExitIntent,
        Control::CheckForUpdates,
        Control::ExitCompleted,
    ] {
        state.queue(control)?;
    }
    assert!(state.queue(Control::ExitCompleted).is_err());
    assert!(matches!(take_first(&mut state.queued), Some(Control::CheckForUpdates)));
    assert!(matches!(take_first(&mut state.queued), Some(Control::RestartToApply)));
    assert!(matches!(take_first(&mut state.queued), Some(Control::ExitIntent)));
    assert!(matches!(take_first(&mut state.queued), Some(Control::CheckForUpdates)));
    assert!(matches!(take_first(&mut state.queued), Some(Control::ExitCompleted)));
    assert!(take_first(&mut state.queued).is_none());
    assert!(!state.native_retired);
    Ok(())
}
#[test]
fn queued_exit_intent_and_completion_never_prove_acknowledgement_or_retirement() -> Result<()> {
    let mut state = ChildShutdown::new();
    state.queue(Control::ExitIntent)?;
    state.queue(Control::ExitCompleted)?;
    assert!(matches!(take_first(&mut state.queued), Some(Control::ExitIntent)));
    assert!(matches!(take_first(&mut state.queued), Some(Control::ExitCompleted)));
    assert!(!state.intent_done);
    assert!(!state.completed_done);
    assert!(!state.native_retired);
    assert!(state.budget.is_none());
    Ok(())
}

#[test]
fn pending_capture_is_unmeasured_and_actual_counter_failure_keeps_original_budget() -> Result<()> {
    let mut shutdown = ChildShutdown::new();
    assert_eq!(
        shutdown.observe_capture(Some(CaptureCleanupSnapshot::Requested))?,
        ShutdownInitiation::CapturePending
    );
    assert!(shutdown.budget.is_none());
    let budget = ShutdownBudget::new(Moment::from_nanos(50))?;
    let cause = sugarsubstitute_execution::windows::NativeObservationError::new(
        "capture_cleanup_counter",
        std::io::Error::other("original counter failure"),
    );
    let failure = shutdown
        .observe_capture(Some(CaptureCleanupSnapshot::Latched { budget, counter: Err(cause) }))
        .err()
        .ok_or("Actual counter failure lost")?;
    assert_eq!(shutdown.budget, Some(budget));
    assert_eq!(
        failure
            .downcast_ref::<sugarsubstitute_execution::windows::NativeObservationError>()
            .ok_or("Actual native type lost")?
            .stage(),
        "capture_cleanup_counter"
    );
    assert_eq!(shutdown.observe_capture(None)?, ShutdownInitiation::Captured(budget));
    Ok(())
}

#[test]
fn whole_close_intent_waits_for_actual_registration_but_not_capture_clock_measurement() -> Result<()>
{
    let mut state = ChildShutdown::new();
    state.intent = Some(CompletionIntent::Normal);
    for _ in 0..4 {
        state.request_exit_intent(false, || Ok(Moment::from_nanos(0)))?;
    }
    assert!(state.shutdown.is_none());
    assert!(state.queued.iter().all(Option::is_none));
    assert_eq!(
        state.observe_capture(Some(CaptureCleanupSnapshot::Requested))?,
        ShutdownInitiation::CapturePending
    );
    state.request_exit_intent(true, || Ok(Moment::from_nanos(0)))?;
    let id = state.shutdown.ok_or("Original shutdown identity absent")?;
    assert!(state.budget.is_none());
    assert!(matches!(take_first(&mut state.queued), Some(Control::ExitIntent)));
    // A copied exact intent-ACK disposition still supplies no measured capture budget.
    state.intent_done = true;
    assert!(!state.completion_ready(false));
    assert!(!state.completion_ready(true));
    // Cached preparation is an inert external observation here; native admission remains false.
    let run = RunKey {
        owner: CoordinatorKey {
            namespace: NamespaceId::new([1; 32]),
            epoch: CoordinatorEpoch::new([2; 16])?,
        },
        instance: InstanceId::new(1)?,
        generation: RunGeneration::new(1)?,
    };
    let header = WireHeader {
        run,
        connection: Some(ConnectionId::new(1)?),
        request: Some(RequestId::new(1)?),
        deadline_qpc: 300,
    };
    let control_until = Moment::from_nanos(45_000_000_000);
    state.pending = Some(Pending {
        header,
        original: control_until,
        control: Control::ExitIntent,
        admitted: false,
    });
    assert_eq!(state.deadline(), Some(control_until));
    for _ in 0..4 {
        state.request_exit_intent(true, || Ok(Moment::from_nanos(0)))?;
    }
    assert!(state.queued.iter().all(Option::is_none));
    let original = ShutdownBudget::new(Moment::from_nanos(50))?;
    let original_counter_failure = sugarsubstitute_execution::windows::NativeObservationError::new(
        "capture_cleanup_counter",
        std::io::Error::other("retained original counter fixture"),
    );
    assert!(
        state
            .observe_capture(Some(CaptureCleanupSnapshot::Latched {
                budget: original,
                counter: Err(original_counter_failure),
            }))
            .is_err()
    );
    assert_eq!(state.observe_capture(None)?, ShutdownInitiation::Captured(original));
    state.request_exit_intent(true, || Ok(Moment::from_nanos(0)))?;
    assert_eq!(state.shutdown, Some(id));
    assert_eq!(state.budget, Some(original));
    assert!(state.completion_ready(false));
    assert!(!state.completion_ready(true));
    state.released = true;
    assert!(state.completion_ready(true));
    let retained = state.pending.ok_or("Original prepared intent disappeared")?;
    assert_eq!(retained.header, header);
    assert_eq!(retained.original, control_until);
    assert!(!retained.admitted);
    assert!(original.settle_until < control_until);
    assert_eq!(state.deadline(), Some(original.settle_until));
    let earlier_cutoff = Moment::from_nanos(1);
    let mut earlier_pending = ChildShutdown::new();
    earlier_pending.pending = Some(Pending { original: earlier_cutoff, ..retained });
    earlier_pending.retain_budget(original);
    assert_eq!(earlier_pending.deadline(), Some(earlier_cutoff));
    assert_eq!(earlier_pending.budget, Some(original));
    assert_eq!(earlier_pending.pending.ok_or("Earlier prepared request absent")?.header, header);
    assert!(state.queued.iter().all(Option::is_none));
    assert!(state.intent_done);
    assert!(!state.completed_done);
    assert!(!state.native_retired);
    Ok(())
}
#[test]
fn bounded_early_intent_rejection_keeps_queue_and_unassigned_identity_for_actual_retry()
-> Result<()> {
    let mut state = ChildShutdown::new();
    state.intent = Some(CompletionIntent::Normal);
    for _ in 1..=5 {
        state.queue(Control::CheckForUpdates)?;
    }
    assert!(state.request_exit_intent(true, || Ok(Moment::from_nanos(0))).is_err());
    assert!(state.shutdown.is_none());
    assert!(matches!(take_first(&mut state.queued), Some(Control::CheckForUpdates)));
    state.request_exit_intent(true, || Ok(Moment::from_nanos(0)))?;
    for _ in 2..=5 {
        assert!(matches!(take_first(&mut state.queued), Some(Control::CheckForUpdates)));
    }
    assert!(matches!(take_first(&mut state.queued), Some(Control::ExitIntent)));
    assert!(state.budget.is_none());
    assert!(!state.intent_done);
    assert!(!state.native_retired);
    Ok(())
}

/// Keep native execution unopened while exercising the actual Child whole-close entrypoints.
fn inert_whole_close_child()
-> Result<(ProductionChild, std::sync::Arc<std::sync::atomic::AtomicUsize>)> {
    use sugarsubstitute_desktop::MainCaptionLabels;
    let run = RunKey {
        owner: CoordinatorKey {
            namespace: NamespaceId::new([1; 32]),
            epoch: CoordinatorEpoch::new([2; 16])?,
        },
        instance: InstanceId::new(1)?,
        generation: RunGeneration::new(1)?,
    };
    let calls = std::sync::Arc::new(std::sync::atomic::AtomicUsize::new(0));
    let bootstrap = ChildBootstrap::new(
        super::super::channel::ChildChannel::new(
            InheritedLifecycleBootstrap::new(1)?,
            LifecyclePipeDeadline::new(100, 100)?,
            run,
        ),
        super::super::capture::ChildCapture::new(Box::new(
            super::super::test_support::InertDriver(calls.clone()),
        )),
        ScopeSpec { id: ScopeId::new(3)?, deadline: None },
        (LaunchId::new(1)?, Generation::new(1)?),
    )?;
    let child = ProductionChild::assemble(
        bootstrap,
        run,
        (LaunchId::new(1)?, Generation::new(1)?),
        MainWindowSettings {
            logical_width: 1280,
            logical_height: 720,
            dark: true,
            labels: MainCaptionLabels {
                minimize: "minimize",
                maximize: "maximize",
                restore: "restore",
                close: "close",
            },
        },
        crate::diagnostics::DiagnosticHealth::fixture(),
    );
    Ok((child, calls))
}
#[test]
fn closing_a_presented_settled_failure_cancels_startup_without_a_crash_report() -> Result<()> {
    use sugarsubstitute_application::startup::StartupPhase;
    for (acknowledged, settled, cleanup_failed, infrastructure_failed, expected) in [
        (true, true, false, false, CompletionIntent::StartupCancelled),
        (false, true, false, false, CompletionIntent::StartupFailed),
        (true, false, false, false, CompletionIntent::StartupFailed),
        (true, true, true, false, CompletionIntent::StartupFailed),
        (true, true, false, true, CompletionIntent::StartupFailed),
    ] {
        let (mut child, _) = inert_whole_close_child()?;
        child.phase = Some(StartupPhase::Stopped);
        child.failed = true;
        child.attempt = Some(super::super::attempt::AttemptCleanup::boundary_fixture(
            acknowledged,
            settled,
            cleanup_failed,
        ));
        child.failure =
            infrastructure_failed.then(|| std::io::Error::other("Infrastructure failed").into());
        assert_eq!(child.completion_intent(), expected);
        child.begin_shutdown()?;
        assert_eq!(child.shutdown.intent, Some(expected));
        assert!(child.attempt.is_some());
        assert!(child.failed);
    }
    Ok(())
}
/// The phase a close begins in classifies the exit. A failed start that settled in the turn the
/// close began is a cancelled startup, though the phase taken with that turn's batch still said
/// the start was settling; classifying by that sample reported the close as a crash.
#[test]
fn a_close_in_the_turn_a_failed_start_settled_cancels_startup_without_a_crash_report() -> Result<()>
{
    use crate::startup::StartupBackend;
    use sugarsubstitute_application::startup::StartupPhase;
    let (mut child, _) = inert_whole_close_child()?;
    child.phase = Some(StartupPhase::Failed);
    child.failed = true;
    child.attempt =
        Some(super::super::attempt::AttemptCleanup::boundary_fixture(true, true, false));
    assert_eq!(child.completion_intent(), CompletionIntent::StartupFailed);
    StartupBackend::observe_close_phase(&mut child, StartupPhase::Stopped);
    child.begin_shutdown()?;
    assert_eq!(child.shutdown.intent, Some(CompletionIntent::StartupCancelled));
    Ok(())
}
/// A window that closed itself over a retained failure never states a deliberate close: a
/// running application states that it failed, and one still starting that its start failed.
#[test]
fn a_window_that_failed_never_states_a_normal_or_cancelled_exit() -> Result<()> {
    use crate::startup::StartupBackend;
    use sugarsubstitute_application::startup::StartupPhase;
    for (phase, expected) in [
        (StartupPhase::Running, CompletionIntent::Failed),
        (StartupPhase::PreparingConnection, CompletionIntent::StartupFailed),
    ] {
        let (mut child, _) = inert_whole_close_child()?;
        child.phase = Some(phase);
        StartupBackend::observe_running_failure(&mut child);
        assert_eq!(child.completion_intent(), expected);
        child.begin_shutdown()?;
        assert_eq!(child.shutdown.intent, Some(expected));
    }
    Ok(())
}
#[test]
fn first_whole_close_intent_survives_phase_failure_registration_and_queue_delay_in_actual_payload()
-> Result<()> {
    use sugarsubstitute_application::startup::StartupPhase;
    for (phase, failed, expected, direct_request) in [
        (StartupPhase::Running, false, CompletionIntent::Normal, false),
        (StartupPhase::Running, false, CompletionIntent::Normal, true),
        (StartupPhase::PreparingConnection, false, CompletionIntent::StartupCancelled, false),
        (StartupPhase::PreparingConnection, false, CompletionIntent::StartupCancelled, true),
        (StartupPhase::Running, true, CompletionIntent::StartupFailed, false),
        (StartupPhase::Running, true, CompletionIntent::StartupFailed, true),
    ] {
        let (mut child, calls) = inert_whole_close_child()?;
        child.phase = Some(phase);
        child.failed = failed;
        let original = ShutdownBudget::new(Moment::from_nanos(50))?;
        if direct_request {
            child.request_shutdown(original)?;
        } else {
            assert_eq!(child.begin_shutdown()?, ShutdownInitiation::NoCapture);
            assert!(child.shutdown_budget().is_none());
        }
        assert_eq!(child.shutdown.intent, Some(expected));
        assert!(child.shutdown.shutdown.is_none());
        // Registration is still absent; subsequent real entrypoint calls must keep the first intent.
        child.phase = Some(StartupPhase::Cancelling);
        child.failed = true;
        child.begin_shutdown()?;
        child.request_shutdown(original)?;
        child.phase = Some(StartupPhase::Running);
        child.failed = false;
        child.begin_shutdown()?;
        assert_eq!(child.shutdown.intent, Some(expected));
        // These copied boundary facts exercise the real bounded queue, without a native peer.
        for _ in 1..=5 {
            child.shutdown.queue(Control::CheckForUpdates)?;
        }
        assert!(child.shutdown.request_exit_intent(true, || Ok(Moment::from_nanos(0))).is_err());
        assert_eq!(child.shutdown.intent, Some(expected));
        assert!(child.shutdown.shutdown.is_none());
        let _removed = take_first(&mut child.shutdown.queued);
        child.shutdown.request_exit_intent(true, || Ok(Moment::from_nanos(0)))?;
        let id = child.shutdown.shutdown.ok_or("Original shutdown identity absent")?;
        let header = WireHeader {
            run: child.run,
            connection: Some(ConnectionId::new(1)?),
            request: Some(RequestId::new(1)?),
            deadline_qpc: 300,
        };
        for next_phase in [StartupPhase::Cancelling, StartupPhase::Stopped, StartupPhase::Running] {
            child.phase = Some(next_phase);
            child.failed = true;
            let payload = child.shutdown.exit_intent_payload()?;
            let mut bytes = [0; 512];
            let count = FrameCodec::encode(&WireMessage { header, payload }, &mut bytes)?;
            assert!(
                matches!(FrameCodec::decode(&bytes[..count])?.payload,DecodedPayload::ExitIntent {shutdown,intent,expected_code:0} if shutdown==id && intent==expected)
            );
            assert_eq!(child.shutdown.intent, Some(expected));
        }
        assert_eq!(child.shutdown_budget(), Some(original));
        assert!(!child.shutdown.intent_done);
        assert!(!child.shutdown.native_retired);
        assert_eq!(calls.load(std::sync::atomic::Ordering::Acquire), 0);
    }
    Ok(())
}
#[test]
fn a_check_request_waiting_to_go_out_is_joined_not_repeated() -> Result<()> {
    let mut state = ChildShutdown::new();
    assert!(!state.check_outstanding());
    state.queue(Control::CheckForUpdates)?;
    assert!(state.check_outstanding(), "a queued request is joined");
    let control = take_first(&mut state.queued).ok_or("Queued check disappeared")?;
    state.pending = Some(Pending {
        header: WireHeader {
            run: sugarsubstitute_contracts::lifecycle::RunKey {
                owner: sugarsubstitute_contracts::lifecycle::CoordinatorKey {
                    namespace: sugarsubstitute_contracts::lifecycle::NamespaceId::new([1; 32]),
                    epoch: sugarsubstitute_contracts::lifecycle::CoordinatorEpoch::new([2; 16])?,
                },
                instance: sugarsubstitute_contracts::lifecycle::InstanceId::new(3)?,
                generation: sugarsubstitute_contracts::lifecycle::RunGeneration::new(4)?,
            },
            connection: None,
            request: None,
            deadline_qpc: 1,
        },
        original: Moment::from_nanos(1),
        control,
        admitted: true,
    });
    assert!(state.check_outstanding(), "a request on its way is joined");
    state.pending = None;
    assert!(!state.check_outstanding(), "an answered request leaves room for the next");
    Ok(())
}

/// The window's request to check goes through the child's own request path: before
/// registration, or once closing, the coordinator cannot be asked and nothing is queued. A
/// registered channel needs a native peer, so queueing and joining are proven on the queue
/// above.
#[test]
fn request_update_check_refuses_and_queues_nothing_unregistered_or_closing() -> Result<()> {
    use crate::production::child::{configuration::tests::Rig, test_support::child};
    let checks = |child: &ProductionChild| {
        child
            .shutdown
            .queued
            .iter()
            .flatten()
            .chain(child.shutdown.pending.as_ref().map(|pending| &pending.control))
            .filter(|control| matches!(control, Control::CheckForUpdates))
            .count()
    };
    let (mut child, previous, clock) = child()?;
    drop(previous);
    let rig = Rig::with_clock(clock).map_err(|cause| cause.to_string())?;
    child.client = Some(rig.client.clone());
    child.bootstrap.channel_mut().output_polling_fixture(
        &rig.client,
        sugarsubstitute_contracts::lifecycle::ConnectionId::new(1)?,
    )?;
    assert!(!child.bootstrap.channel_mut().registered(), "no native peer");
    assert!(child.request_update_check().is_err());
    assert_eq!(checks(&child), 0, "an unregistered window cannot ask");
    child.shutdown.closing = true;
    assert!(child.request_update_check().is_err(), "a closing window cannot ask");
    assert_eq!(checks(&child), 0);
    Ok(())
}

/// The page that asked for a restart is answered only when the coordinator refuses it; an
/// accepted restart is answered by the backend stopping.
#[test]
fn only_a_refused_restart_is_answered_to_the_page_that_asked() -> Result<()> {
    use sugarsubstitute_contracts::lifecycle::{
        LeaseId, LifecycleRejection, ResourceGeneration, ResourceId,
    };
    let (child, _owner, _clock) = crate::production::child::test_support::child()?;
    let current = LeaseReference {
        resource: ResourceId::new(1)?,
        generation: ResourceGeneration::new(1)?,
        lease: LeaseId::new(1)?,
    };
    let restart = Control::RestartBackend(child.identity, current);
    let refused = DecodedPayload::Reply(ReplyOutcome::Rejected(LifecycleRejection::WrongPhase));
    assert_eq!(restart.refused_restart(&refused), Some(child.identity));
    assert_eq!(restart.refused_restart(&DecodedPayload::Reply(ReplyOutcome::Acknowledged)), None);
    assert_eq!(Control::CheckForUpdates.refused_restart(&refused), None);
    Ok(())
}
