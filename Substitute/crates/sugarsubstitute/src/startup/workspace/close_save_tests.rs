// SPDX-License-Identifier: AGPL-3.0-or-later
// Copyright (C) 2026 Artificial Sweetener and contributors
//! Gate the exit intent on the close save and record what it did not keep.
use super::closing_tests::Fixture;
use super::*;
use sha2::{Digest, Sha256};
use sugarsubstitute_application::workspace_session::PublicationFailure;
use sugarsubstitute_contracts::lifecycle::ShutdownBudget;

type TestResult<T = ()> = Result<T, Box<dyn Error>>;
use crate::startup::close_save::InputSaveProbe;
use sugarsubstitute_application::workspace_session::close_save::{
    CloseReason, CloseSaveOutcome, CloseSaveProgress, NotSavedLastTime, SaveFailure, SaveVerdict,
    UnsavedCause, UnsavedItem,
};

#[test]
fn the_input_final_save_is_submitted_before_the_exit_intent_and_its_failure_is_recorded()
-> TestResult {
    let mut fixture = Fixture::new(true)?;
    // No workspace was loaded, so only the input canvas has work to keep.
    fixture.host.workspace.as_mut().ok_or("Workspace")?.driver = None;
    fixture.host.input_probe = Some(InputSaveProbe::default());
    fixture.host.request_close(CloseReason::RestartToApply)?;
    let budget = fixture.host.shutdown.budget()?;
    fixture.poll()?;
    let probe = fixture.host.input_probe.as_ref().ok_or("Probe")?;
    assert_eq!(probe.begun, Some(budget.graceful_until), "the input save began first");
    assert!(fixture.host.child.shutdown_requests.is_empty(), "no exit intent before its answer");
    assert_eq!(fixture.host.child.restart_requests, 0, "no restart intent before the outcome");
    assert!(matches!(
        fixture.host.close_save_progress(),
        Some(CloseSaveProgress::Saving { reason: CloseReason::RestartToApply, .. })
    ));
    assert!(fixture.host.close_save_outcome().is_none());
    // Fault injection: the input store write failed.
    fixture.host.input_probe.as_mut().ok_or("Probe")?.verdict =
        Some(SaveVerdict::Failed(SaveFailure::Storage));
    assert_eq!(fixture.exit_intent()?, budget);
    assert!(fixture.host.child.restart_requests >= 1, "the outcome exists, so the intent went out");
    assert_eq!(
        fixture.host.close_save_outcome(),
        Some(CloseSaveOutcome {
            reason: CloseReason::RestartToApply,
            workspace: SaveVerdict::Saved,
            inputs: SaveVerdict::Failed(SaveFailure::Storage),
        })
    );
    assert_eq!(
        fixture.next_start_notice()?,
        Some(NotSavedLastTime {
            reason: CloseReason::RestartToApply,
            items: vec![UnsavedItem::InputCanvas(UnsavedCause::Failed(SaveFailure::Storage))],
        })
    );
    assert!(fixture.next_start_notice()?.is_some(), "owed until a page has shown it");
    fixture.retire()
}

#[test]
fn a_saved_close_writes_no_record() -> TestResult {
    let mut fixture = Fixture::new(true)?;
    fixture.host.workspace.as_mut().ok_or("Workspace")?.driver = None;
    fixture.host.observe(DesktopStartupObservation::CloseRequested)?;
    fixture.exit_intent()?;
    assert!(fixture.host.close_save_outcome().is_some_and(|outcome| outcome.saved()));
    assert_eq!(fixture.host.child.restart_requests, 0, "an ordinary close never restarts");
    assert_eq!(fixture.next_start_notice()?, None);
    let record = fixture.host.workspace.as_ref().and_then(|work| work.record_directory.clone());
    assert!(!record.ok_or("Record directory")?.join("close-save.json").exists());
    fixture.retire()
}

#[test]
fn passing_the_graceful_cutoff_before_the_final_capture_records_the_workspace_as_stale()
-> TestResult {
    let mut fixture = Fixture::new(true)?;
    fixture.host.observe(DesktopStartupObservation::CloseRequested)?;
    let original = fixture.host.shutdown.budget()?;
    fixture.sample()?;
    fixture.poll()?;
    // The final capture is requested; the page never delivers it.
    assert!(matches!(fixture.host.take_command()?, Some(DesktopStartupCommand::SendSession(_))));
    assert!(fixture.host.child.shutdown_requests.is_empty());
    // The clock passes the graceful cutoff: an earlier observed budget whose grace is over.
    let started = Moment::from_nanos(original.started.as_nanos().saturating_sub(1));
    let cutoff = ShutdownBudget { graceful_until: started, ..ShutdownBudget::new(started)? };
    cutoff.validate()?;
    fixture.host.child.budget = Some(cutoff);
    assert_eq!(fixture.exit_intent()?, cutoff);
    let outcome = fixture.host.close_save_outcome().ok_or("Outcome")?;
    assert!(matches!(outcome.workspace, SaveVerdict::Stale { .. }), "{outcome:?}");
    assert_eq!(outcome.inputs, SaveVerdict::Saved);
    let notice = fixture.next_start_notice()?.ok_or("Notice")?;
    assert!(matches!(
        notice.items.as_slice(),
        [UnsavedItem::Workspace(UnsavedCause::Interrupted { .. })]
    ));
    fixture.retire()
}

#[test]
fn a_failed_final_workspace_publication_is_recorded_before_the_exit_intent() -> TestResult {
    let mut fixture = Fixture::new(true)?;
    fixture.host.observe(DesktopStartupObservation::CloseRequested)?;
    fixture.sample()?;
    fixture.poll()?;
    let Some(DesktopStartupCommand::SendSession(command)) = fixture.host.take_command()? else {
        return Err("Final capture absent".into());
    };
    let request = command.message().clone();
    let SessionOperation::Capture { checkpoint_id, revision, .. } = &request.operation else {
        return Err("Wrong final operation".into());
    };
    fixture.checkpoint.id = checkpoint_id.clone();
    fixture.checkpoint.revision = *revision;
    fixture.checkpoint.previous_id = None;
    let bytes = sugarsubstitute_contracts::desktop_session::encode_checkpoint(&fixture.checkpoint)?;
    let transfer_id = "00000000-0000-4000-8000-000000000097".to_owned();
    let metadata = SessionTransfer {
        id: transfer_id.clone(),
        checkpoint_id: checkpoint_id.clone(),
        revision: *revision,
        bytes: bytes.len() as u64,
        chunks: 1,
        digest: format!("{:x}", Sha256::digest(&bytes)),
        direction: "capture".into(),
    };
    let mut message = request.clone();
    let now = fixture.host.clock.now();
    let driver =
        fixture.host.workspace.as_mut().and_then(|work| work.driver.as_mut()).ok_or("Driver")?;
    for operation in [
        SessionOperation::Begin { transfer: metadata },
        SessionOperation::Chunk {
            transfer_id: transfer_id.clone(),
            index: 0,
            text: String::from_utf8(bytes)?,
        },
    ] {
        message.operation = operation;
        assert!(driver.receive(message.clone(), now)?.is_none());
    }
    message.operation = SessionOperation::Commit { transfer_id };
    let Some(DriverEvent::DecodeCapture { request_id, ticket, transfer }) =
        driver.receive(message, now)?
    else {
        return Err("Final decode absent".into());
    };
    let mut captured = transfer.decode()?;
    driver.decoded_capture(&request_id, &ticket, &mut captured, now)?;
    driver.publishing(&ticket, &captured, now)?;
    // Fault injection at the publication's store write: its directory is a file.
    let checkpoints = fixture.directory.path().join("checkpoints");
    if checkpoints.is_dir() {
        std::fs::remove_dir_all(&checkpoints)?;
    }
    std::fs::write(&checkpoints, b"not a directory")?;
    assert!(fixture.save(captured.checkpoint.clone()).is_err(), "the store write fails");
    let now = fixture.host.clock.now();
    fixture
        .host
        .workspace
        .as_mut()
        .and_then(|work| work.driver.as_mut())
        .ok_or("Driver")?
        .publication_failed(&ticket, PublicationFailure::Failed(SaveFailure::Storage), now)?;
    fixture.exit_intent()?;
    let outcome = fixture.host.close_save_outcome().ok_or("Outcome")?;
    assert_eq!(outcome.workspace, SaveVerdict::Failed(SaveFailure::Storage));
    let notice = fixture.next_start_notice()?.ok_or("Notice")?;
    assert_eq!(
        notice.items,
        vec![UnsavedItem::Workspace(UnsavedCause::Failed(SaveFailure::Storage))]
    );
    fixture.retire()
}

#[test]
fn a_session_end_closes_through_the_close_save_and_is_settled_only_with_its_outcome() -> TestResult
{
    use sugarsubstitute_desktop::StartupWindowContent;
    let mut fixture = Fixture::new(true)?;
    fixture.host.workspace.as_mut().ok_or("Workspace")?.driver = None;
    fixture.host.input_probe = Some(InputSaveProbe::default());
    assert!(!fixture.host.close_save_settled(), "nothing has been saved before a close");
    assert!(!fixture.host.closing(), "a page's open dialog is the user's until a close");
    fixture.host.request_session_close(false)?;
    assert!(fixture.host.closing(), "the window declines the page's dialogs before the save ends");
    let budget = fixture.host.shutdown.budget()?;
    fixture.poll()?;
    let probe = fixture.host.input_probe.as_ref().ok_or("Probe")?;
    assert_eq!(probe.begun, Some(budget.graceful_until), "an ordinary end keeps the full budget");
    assert!(!fixture.host.close_save_settled(), "the session end is held while saving");
    fixture.host.input_probe.as_mut().ok_or("Probe")?.verdict = Some(SaveVerdict::Saved);
    fixture.exit_intent()?;
    assert!(fixture.host.close_save_settled());
    assert_eq!(
        fixture.host.close_save_outcome().map(|outcome| outcome.reason),
        Some(CloseReason::SessionEnding { critical: false })
    );
    assert_eq!(fixture.host.session_end_reason(), "Saving your workspace…");
    fixture.retire()
}

#[test]
fn a_critical_session_end_saves_within_four_seconds() -> TestResult {
    use sugarsubstitute_desktop::StartupWindowContent;
    let mut fixture = Fixture::new(true)?;
    fixture.host.workspace.as_mut().ok_or("Workspace")?.driver = None;
    fixture.host.input_probe = Some(InputSaveProbe::default());
    let before = fixture.host.clock.now();
    fixture.host.request_session_close(true)?;
    let after = fixture.host.clock.now();
    let budget = fixture.host.shutdown.budget()?;
    fixture.poll()?;
    let begun = fixture.host.input_probe.as_ref().and_then(|probe| probe.begun).ok_or("Begun")?;
    assert!(begun < budget.graceful_until, "the critical cutoff is shorter than the budget's");
    let four = Duration::from_secs(4);
    assert!(
        before.checked_add(four)? <= begun && begun <= after.checked_add(four)?,
        "four seconds"
    );
    fixture.host.input_probe.as_mut().ok_or("Probe")?.verdict = Some(SaveVerdict::Saved);
    fixture.exit_intent()?;
    fixture.retire()
}

#[test]
fn the_window_reads_the_close_progress_and_language_the_host_holds_and_the_notice_is_taken_once()
-> TestResult {
    use sugarsubstitute_desktop::StartupWindowContent;
    let mut fixture = Fixture::new(true)?;
    fixture.host.workspace.as_mut().ok_or("Workspace")?.driver = None;
    fixture.host.input_probe = Some(InputSaveProbe::default());
    let notice = NotSavedLastTime {
        reason: CloseReason::Close,
        items: vec![UnsavedItem::InputCanvas(UnsavedCause::Failed(SaveFailure::Storage))],
    };
    let workspace = fixture.host.workspace.as_mut().ok_or("Workspace")?;
    workspace.previous_close = Some(Some(notice.clone()));
    assert_eq!(workspace.take_previous_close(), Some(Some(notice)));
    assert_eq!(workspace.take_previous_close(), None, "taken once");
    assert_eq!(fixture.host.close_save_progress(), None, "before close");
    fixture.host.restart_to_apply()?;
    fixture.poll()?;
    assert!(matches!(
        fixture.host.close_save_progress(),
        Some(CloseSaveProgress::Saving { reason: CloseReason::RestartToApply, .. })
    ));
    assert!(std::ptr::eq(
        fixture.host.locale_messages(),
        sugarsubstitute_contracts::localization::messages("en")
    ));
    fixture.host.input_probe.as_mut().ok_or("Probe")?.verdict = Some(SaveVerdict::Saved);
    fixture.exit_intent()?;
    fixture.retire()
}

#[test]
fn restart_to_apply_relaunches_only_once_the_close_save_has_its_outcome() -> TestResult {
    use sugarsubstitute_desktop::StartupWindowContent;
    let mut fixture = Fixture::new(true)?;
    fixture.host.workspace.as_mut().ok_or("Workspace")?.driver = None;
    fixture.host.input_probe = Some(InputSaveProbe::default());
    fixture.host.restart_to_apply()?;
    let budget = fixture.host.shutdown.budget()?;
    fixture.poll()?;
    let probe = fixture.host.input_probe.as_ref().ok_or("Probe")?;
    assert_eq!(probe.begun, Some(budget.graceful_until), "the close save began");
    assert!(fixture.host.child.shutdown_requests.is_empty(), "no exit intent while saving");
    assert!(matches!(
        fixture.host.close_save_progress(),
        Some(CloseSaveProgress::Saving { reason: CloseReason::RestartToApply, .. })
    ));
    assert!(fixture.host.close_save_outcome().is_none(), "no relaunch while saving");
    assert!(!fixture.host.close_save_settled());
    fixture.host.input_probe.as_mut().ok_or("Probe")?.verdict = Some(SaveVerdict::Saved);
    fixture.exit_intent()?;
    assert_eq!(
        fixture.host.close_save_outcome().map(|outcome| outcome.reason),
        Some(CloseReason::RestartToApply),
        "the relaunch signal is the settled outcome"
    );
    fixture.retire()
}

/// "Restart to apply" keeps the window up after its close save until the coordinator's own
/// "Updating to version X…" notice covers the screen; only then does the exit intent go out,
/// so no empty frame shows before the restarted copy appears.
#[test]
fn restart_to_apply_keeps_the_window_until_the_coordinator_notice_covers_the_screen() -> TestResult
{
    use sugarsubstitute_contracts::update::status::UpdateStatus;
    let mut fixture = Fixture::new(true)?;
    fixture.host.workspace.as_mut().ok_or("Workspace")?.driver = None;
    fixture.host.input_probe = Some(InputSaveProbe::default());
    fixture.host.child.update_status = Some(UpdateStatus::default());
    fixture.host.restart_to_apply()?;
    fixture.poll()?;
    fixture.host.input_probe.as_mut().ok_or("Probe")?.verdict = Some(SaveVerdict::Saved);
    let host = &mut fixture.host;
    fixture.wake.until(|| {
        match host.poll_frame(std::num::NonZeroUsize::MIN.saturating_add(31)) {
            Err(cause) => return Some(Err(cause)),
            Ok(frame) if frame.is_some() => return Some(Err("Unexpected frame".into())),
            Ok(_) => {}
        }
        (host.child.restart_requests >= 1).then_some(Ok(()))
    })?;
    fixture.poll()?;
    assert!(
        fixture.host.child.shutdown_requests.is_empty(),
        "the window stays up until the coordinator's notice covers the screen"
    );
    assert!(!fixture.host.poll_owned_shutdown()?, "the held window's lifetime never settles");
    let mut covered = UpdateStatus::default();
    covered.observe_restart_cover(true);
    fixture.host.child.update_status = Some(covered);
    fixture.exit_intent()?;
    fixture.retire()
}
/// The fixture's clock moves only when a test moves it, so a slow machine can never carry a
/// close past its settle cutoff before the record of unsaved work is written.
#[test]
fn the_close_save_fixture_time_moves_only_when_the_test_moves_it() -> TestResult {
    let mut fixture = Fixture::new(true)?;
    let before = fixture.host.clock.now();
    // Real durable work on the host's own executor takes measurable wall time.
    assert_eq!(fixture.next_start_notice()?, None);
    fixture.poll()?;
    assert_eq!(fixture.host.clock.now(), before, "no time passed without the test");
    fixture.clock.advance(Duration::from_secs(1));
    assert_eq!(fixture.host.clock.now(), before.checked_add(Duration::from_secs(1))?);
    fixture.host.workspace.as_mut().ok_or("Workspace")?.driver = None;
    fixture.host.observe(DesktopStartupObservation::CloseRequested)?;
    fixture.exit_intent()?;
    fixture.retire()
}

/// What load did to the stale and failed publication tests on a real clock: time passed the
/// settle cutoff before the record was written. The exit is not held, and no record exists.
#[test]
fn a_close_whose_settle_cutoff_passed_before_its_record_exits_without_one() -> TestResult {
    let mut fixture = Fixture::new(true)?;
    fixture.host.observe(DesktopStartupObservation::CloseRequested)?;
    let budget = fixture.host.shutdown.budget()?;
    fixture.sample()?;
    fixture.poll()?;
    assert!(matches!(fixture.host.take_command()?, Some(DesktopStartupCommand::SendSession(_))));
    fixture.clock.advance(budget.settle_until.checked_duration_since(fixture.host.clock.now())?);
    assert_eq!(fixture.exit_intent()?, budget);
    let outcome = fixture.host.close_save_outcome().ok_or("Outcome")?;
    assert!(matches!(outcome.workspace, SaveVerdict::Stale { .. }), "{outcome:?}");
    assert_eq!(fixture.next_start_notice()?, None, "the record missed its cutoff");
    fixture.retire()
}
