// SPDX-License-Identifier: AGPL-3.0-or-later
// Copyright (C) 2026 Artificial Sweetener and contributors
//! Prove that a slow PC delays the cleanup of an ended ComfyUI and never turns it into a failure.
use super::super::*;
use crate::completion_wake::{Gate, Wake};
use std::{num::NonZeroUsize, sync::Arc};

/// ComfyUI ended while the application stays open. Slow storage held every worker for ten
/// minutes, so the cleanup only waited. A clock that ran out here closed the whole application.
#[test]
fn a_cleanup_waits_for_slow_workers_while_the_application_stays_open() -> Result<()> {
    let clock = Arc::new(tests::TestClock::default());
    let wake = Arc::new(Wake::default());
    let executor = sugarsubstitute_execution::ExecutionOwner::new(clock.clone(), wake.clone())?;
    let client = executor.client();
    let scopes = ScopeSequence::new();
    let native =
        client.create_native_scope(ScopeSpec { id: scopes.allocate()?, deadline: None }, None)?;
    let cleanup =
        client.create_scope(ScopeSpec { id: scopes.allocate()?, deadline: None }, None)?;
    let scope =
        client.create_scope(ScopeSpec { id: scopes.allocate()?, deadline: None }, Some(&native))?;
    let jobs = JobSequence::new();
    let mut authority = CoordinatorAuthority::new(
        sugarsubstitute_contracts::coordinator_entry::EntrySetupBudget::new(Moment::from_nanos(0))?,
        None,
    )?;
    let mut held = tests::unadmitted_policy()?;
    let backend = held.backend.as_mut();
    let run = RunKey {
        owner: tests::key()?,
        instance: InstanceId::new(1)?,
        generation: RunGeneration::new(1)?,
    };
    let connection = ConnectionId::new(1)?;
    let launch = sugarsubstitute_contracts::startup::LaunchId::new(1)?;
    let profile = sugarsubstitute_contracts::configuration::ProfileId::new("Slow_1".into())?;
    backend.policy.enroll_run(sugarsubstitute_contracts::lifecycle::RunEnrollment {
        run,
        launch,
        profile: profile.clone(),
    })?;
    backend.register_run(ClientRegistration { run, connection, launch, profile })?;
    let target = BackendTarget::Attached(LoopbackOrigin::parse("http://127.0.0.1:8188", 8188)?);
    let produced = backend.policy.request(
        ClientBinding { run, connection },
        ResourceRequest {
            run,
            connection,
            id: RequestId::new(1)?,
            command: ResourceCommand::Acquire(target.clone()),
        },
    )?;
    let Some(ResourceEffect::Prepare { resource: key, .. }) = produced.effects.first() else {
        return Err("Actual preparation generation absent".into());
    };
    let key = *key;
    let mut record = cutoff_tests::creator(
        key,
        target,
        ConnectionBudget::new(ConnectionBudgetKind::Attached, Moment::from_nanos(0))?,
        scope,
    )?;
    let mut resources = BackendResources {
        client: &client,
        native: &native,
        cleanup: &cleanup,
        jobs: &jobs,
        scopes: &scopes,
        authority: &mut authority,
        capture: None,
    };
    // Its page files were inspected, so closing them is a job that needs a worker.
    CoordinatorBackend::submit_source_inspection(&mut record, &resources)?;
    crate::updates::test_support::observe(&wake, || {
        client.drain_completions(NonZeroUsize::MIN.saturating_add(31))?;
        Ok(!matches!(record.source.take_inspection(), Ok(None)))
    })
    .map_err(|cause| cause.to_string())?;
    record.source_job = false;
    backend.records[0] = Some(record);
    let gates = [Arc::new(Gate::default()), Arc::new(Gate::default())];
    let guards = gates.each_ref().map(Gate::guard);
    let mut busy = Vec::new();
    for gate in &gates {
        let spec = CoordinatorBackend::spec(
            &resources,
            Operation::Infrastructure,
            JobClass::InfrastructureLifecycle,
            4096,
            None,
        )?;
        let worker = gate.clone();
        busy.push(client.submit_blocking(&cleanup, spec, move |_| {
            worker.hold();
            Ok::<(), std::io::Error>(())
        })?);
        gate.wait_entered();
    }
    backend.begin_delivery()?;
    backend.failed(key, Box::new(std::io::Error::other("ComfyUI ended")), &mut resources)?;
    backend.cleanup(0, &mut resources)?;
    clock.set(Moment::from_nanos(600_000_000_000));
    backend.cleanup(0, &mut resources)?;
    assert!(backend.cleanup_failure(key).is_none(), "waiting for a worker is no failure");
    assert!(!backend.attempt_settled(key), "the page files are still open");
    drop(guards);
    crate::updates::test_support::observe(&wake, || {
        client.drain_completions(NonZeroUsize::MIN.saturating_add(31))?;
        busy.retain_mut(|job| job.try_take_completion().is_none());
        let record = backend.records[0].as_mut().ok_or("Backend record absent")?;
        activity::consume_source(record, client.now()?).map_err(|cause| cause.to_string())?;
        backend.cleanup(0, &mut resources).map_err(|cause| cause.to_string())?;
        Ok(backend.attempt_settled(key))
    })
    .map_err(|cause| cause.to_string())?;
    assert!(backend.cleanup_failure(key).is_none(), "the cleanup settled without a failure");
    Ok(())
}
