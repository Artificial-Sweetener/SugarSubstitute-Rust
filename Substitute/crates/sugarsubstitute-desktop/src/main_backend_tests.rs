// SPDX-License-Identifier: AGPL-3.0-or-later
// Copyright (C) 2026 Artificial Sweetener and contributors
//! Exercise the actual fixed-slot/revision owner without native windows or backend fakes.
use super::*;
use sugarsubstitute_contracts::{
    execution::Generation, host_backend::BackendStatus, lifecycle::*, startup::LaunchId,
};
type TestResult = Result<(), Box<dyn std::error::Error>>;
fn identity() -> Result<MainIdentity, Box<dyn std::error::Error>> {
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
fn lease(identity: MainIdentity, number: u64) -> Result<LeaseKey, Box<dyn std::error::Error>> {
    Ok(LeaseKey {
        run: identity.run,
        resource: ResourceKey {
            owner: identity.run.owner,
            id: ResourceId::new(1)?,
            generation: ResourceGeneration::new(number)?,
        },
        connection: ConnectionId::new(1)?,
        id: LeaseId::new(number)?,
    })
}
/// Whether the page is told a retry is on offer or under way.
fn offered(owner: &Recovery) -> bool {
    matches!(owner.page_state().1, BackendStatus::RetryReady | BackendStatus::Retrying)
}
#[test]
fn initial_outage_control_is_hidden_disabled_without_a_failed_reference() -> TestResult {
    let owner = Recovery::new(identity()?);
    assert_eq!(owner.page_state(), (0, BackendStatus::Running));
    assert!(owner.action().is_none());
    assert!(owner.outage.is_none());
    Ok(())
}
#[test]
fn presentation_requires_complete_current_main_and_matching_failed_run_owner() -> TestResult {
    let current = identity()?;
    let failed = lease(current, 1)?;
    let mut owner = Recovery::new(current);
    let mut foreign = current;
    foreign.navigation = Generation::new(2)?;
    assert_eq!(
        owner.present(foreign, failed, MainBackendState::RetryReady),
        Err(RecoveryError::Identity)
    );
    foreign = current;
    foreign.launch = LaunchId::new(2)?;
    assert_eq!(
        owner.present(foreign, failed, MainBackendState::RetryReady),
        Err(RecoveryError::Identity)
    );
    foreign = current;
    foreign.run.owner.epoch = CoordinatorEpoch::new([3; 16])?;
    assert_eq!(
        owner.present(foreign, failed, MainBackendState::RetryReady),
        Err(RecoveryError::Identity)
    );
    let mut wrong = failed;
    wrong.run = foreign.run;
    assert_eq!(
        owner.present(current, wrong, MainBackendState::RetryReady),
        Err(RecoveryError::Identity)
    );
    wrong = failed;
    wrong.resource.owner = foreign.run.owner;
    assert_eq!(
        owner.present(current, wrong, MainBackendState::RetryReady),
        Err(RecoveryError::Identity)
    );
    assert!(owner.outage.is_none());
    assert_eq!(owner.revision, 0);
    Ok(())
}
#[test]
fn native_click_consumes_ready_once_and_reports_only_original_main_failed_pair() -> TestResult {
    let current = identity()?;
    let failed = lease(current, 1)?;
    let mut owner = Recovery::new(current);
    owner.present(current, failed, MainBackendState::RetryReady)?;
    let action = owner.action().ok_or("Retry action missing")?;
    let observation = owner.consume(action)?.ok_or("Native click not consumed")?;
    let DesktopStartupObservation::BackendRetryRequested { identity, failed: actual } = observation
    else {
        return Err("Unexpected native observation".into());
    };
    assert_eq!((identity, actual), (current, failed));
    assert!(owner.action().is_none());
    assert!(offered(&owner));
    assert!(owner.consume(action)?.is_none());
    Ok(())
}
#[test]
fn queued_click_from_same_failed_lease_before_rearmed_ready_is_ignored() -> TestResult {
    let current = identity()?;
    let failed = lease(current, 1)?;
    let mut owner = Recovery::new(current);
    owner.present(current, failed, MainBackendState::RetryReady)?;
    let old = owner.action().ok_or("Old action missing")?;
    let _first_request = owner.consume(old)?;
    owner.present(current, failed, MainBackendState::RetryReady)?;
    let fresh = owner.action().ok_or("Fresh action missing")?;
    assert_ne!(old, fresh);
    assert!(owner.consume(old)?.is_none());
    assert!(owner.consume(fresh)?.is_some());
    Ok(())
}
#[test]
fn recovered_requires_exact_old_lease_and_retains_replay_tombstone() -> TestResult {
    let current = identity()?;
    let first = lease(current, 1)?;
    let next = lease(current, 2)?;
    let mut owner = Recovery::new(current);
    assert_eq!(
        owner.present(current, first, MainBackendState::Recovered),
        Err(RecoveryError::StaleLease)
    );
    owner.present(current, first, MainBackendState::RetryReady)?;
    let old = owner.action().ok_or("Old action missing")?;
    assert_eq!(
        owner.present(current, next, MainBackendState::Recovered),
        Err(RecoveryError::StaleLease)
    );
    assert_eq!(
        owner.present(current, next, MainBackendState::RetryReady),
        Err(RecoveryError::StaleLease)
    );
    owner.present(current, first, MainBackendState::Recovered)?;
    assert!(!offered(&owner));
    assert_eq!(
        owner.present(current, first, MainBackendState::RetryReady),
        Err(RecoveryError::StaleLease)
    );
    assert!(!owner.present(current, first, MainBackendState::Recovered)?);
    owner.present(current, next, MainBackendState::RetryReady)?;
    assert!(owner.consume(old)?.is_none());
    assert_eq!(owner.action().ok_or("New outage missing")?.failed, next);
    Ok(())
}
#[test]
fn closing_and_exhausted_revision_never_reset_or_wrap_action_identity() -> TestResult {
    let current = identity()?;
    let failed = lease(current, 1)?;
    let mut owner = Recovery::new(current);
    owner.present(current, failed, MainBackendState::RetryReady)?;
    owner.revision = u64::MAX;
    let action = owner.action().ok_or("Max revision action missing")?;
    assert!(matches!(owner.consume(action), Err(RecoveryError::RevisionExhausted)));
    assert_eq!(owner.revision, u64::MAX);
    assert!(owner.action().is_none());
    assert!(!offered(&owner));
    assert_eq!(
        owner.present(current, failed, MainBackendState::RetryReady),
        Err(RecoveryError::Closed)
    );
    let mut closed = Recovery::new(current);
    closed.close();
    assert_eq!(
        closed.present(current, failed, MainBackendState::RetryReady),
        Err(RecoveryError::Closed)
    );
    Ok(())
}
#[test]
fn duplicate_presentation_is_inert_and_shared_retrying_has_no_click_mapping() -> TestResult {
    let current = identity()?;
    let failed = lease(current, 1)?;
    let mut owner = Recovery::new(current);
    owner.present(current, failed, MainBackendState::Retiring)?;
    assert!(!offered(&owner));
    let revision = owner.revision;
    assert!(!owner.present(current, failed, MainBackendState::Retiring)?);
    assert_eq!(owner.revision, revision);
    owner.present(current, failed, MainBackendState::Retrying)?;
    assert!(offered(&owner));
    assert!(owner.action().is_none());
    Ok(())
}

#[test]
fn explicit_lineage_replaces_pending_outage_without_false_recovery_or_stale_clicks() -> TestResult {
    let current = identity()?;
    let first = lease(current, 1)?;
    let next = lease(current, 2)?;
    let mut owner = Recovery::new(current);
    owner.present(current, first, MainBackendState::RetryReady)?;
    let old_action = owner.action().ok_or("Original action missing")?;
    let _request = owner.consume(old_action)?;
    assert_eq!(
        owner.replace(current, first, next, MainBackendState::Recovered),
        Err(RecoveryError::StaleLease)
    );
    assert_eq!(
        owner.replace(current, next, first, MainBackendState::Retiring),
        Err(RecoveryError::StaleLease)
    );
    let mut foreign = next;
    foreign.connection = ConnectionId::new(2)?;
    assert_eq!(
        owner.replace(current, first, foreign, MainBackendState::Retiring),
        Err(RecoveryError::StaleLease)
    );
    owner.replace(current, first, next, MainBackendState::Retiring)?;
    assert_eq!(owner.outage, Some((next, MainBackendState::Retiring)));
    assert!(owner.consume(old_action)?.is_none());
    assert_eq!(
        owner.present(current, first, MainBackendState::Recovered),
        Err(RecoveryError::StaleLease)
    );
    owner.present(current, next, MainBackendState::RetryReady)?;
    assert_eq!(owner.action().ok_or("New failed-interest action missing")?.failed, next);
    Ok(())
}
#[test]
fn the_page_is_told_each_state_and_may_retry_only_the_ready_state_it_was_shown() -> TestResult {
    let current = identity()?;
    let failed = lease(current, 1)?;
    let mut owner = Recovery::new(current);
    assert_eq!(owner.page_state(), (0, BackendStatus::Running));
    owner.present(current, failed, MainBackendState::Retiring)?;
    assert_eq!(owner.page_state(), (1, BackendStatus::Stopped));
    assert!(owner.action_at(1).is_none(), "nothing can be retried until the old backend settled");
    owner.present(current, failed, MainBackendState::RetryReady)?;
    assert_eq!(owner.page_state(), (2, BackendStatus::RetryReady));
    assert!(owner.action_at(1).is_none(), "a retry names the ready state it saw");
    let action = owner.action_at(2).ok_or("the ready state offers its retry")?;
    assert!(owner.consume(action)?.is_some());
    assert_eq!(owner.page_state(), (3, BackendStatus::Retrying));
    assert!(owner.action_at(2).is_none() && owner.action_at(3).is_none());
    owner.present(current, failed, MainBackendState::Recovered)?;
    assert_eq!(owner.page_state(), (4, BackendStatus::Running));
    Ok(())
}

#[test]
fn a_refused_restart_states_the_running_backend_again_until_an_outage_answers() -> TestResult {
    let current = identity()?;
    let mut owner = Recovery::new(current);
    assert!(owner.restate_running(current)?);
    assert_eq!(owner.page_state(), (1, BackendStatus::Running));
    let foreign = MainIdentity { navigation: Generation::new(2)?, ..current };
    assert_eq!(owner.restate_running(foreign), Err(RecoveryError::Identity));
    owner.present(current, lease(current, 1)?, MainBackendState::Retiring)?;
    assert!(!owner.restate_running(current)?);
    assert_eq!(owner.page_state(), (2, BackendStatus::Stopped));
    Ok(())
}
