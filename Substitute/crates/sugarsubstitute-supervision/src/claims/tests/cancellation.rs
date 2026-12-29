// SPDX-License-Identifier: AGPL-3.0-or-later
// Copyright (C) 2026 Artificial Sweetener and contributors
//! Synchronize cancellation on actual worker entry and retained native acquisition.
use super::*;
use sugarsubstitute_contracts::execution::{ExecutionPort, TerminalKind};

#[test]
fn cancelled_initialization_before_factory_has_no_native_effects_or_retained_pool() -> TestResult {
    let mut harness = Harness::new()?;
    let barrier = Arc::new(Barrier::default());
    let first_spec = harness.spec(4096)?;
    let second_spec = harness.spec(4096)?;
    let first_gate = barrier.clone();
    let second_gate = barrier.clone();
    let mut first =
        harness.client.submit_blocking(&harness.scope, first_spec, move |_| first_gate.enter())?;
    let mut second = harness
        .client
        .submit_blocking(&harness.scope, second_spec, move |_| second_gate.enter())?;
    barrier.wait(2)?;
    let spec = harness.spec(crate::CLAIM_POOL_BYTES)?;
    harness.claims.submit_initialize(
        &harness.client,
        &harness.scope,
        spec,
        PathBuf::from("E:\\fixture"),
    )?;
    harness.scope.cancel();
    barrier.release();
    harness.drain()?;
    let first_completion = harness.completion(&mut first)?;
    let second_completion = harness.completion(&mut second)?;
    let original = harness.fresh_scope()?;
    harness.arm_memory_release(0)?;
    drop((first_completion, second_completion, first, second));
    assert_eq!(harness.fake.initializations.load(Ordering::Acquire), 0);
    assert!(lock(&harness.claims.root.value).pool.is_none());
    harness.wait_reserved(&original, 0)?;
    assert_eq!(original.snapshot().reserved_bytes, 0);
    harness.close(0)?;
    assert_eq!(original.snapshot().reserved_bytes, 0);
    Ok(())
}

#[test]
fn late_cancelled_initialization_retains_actual_acquisition_and_original_scope() -> TestResult {
    let mut harness = Harness::new()?;
    let barrier = Arc::new(Barrier::default());
    *lock(&harness.fake.gate) = Some((Stage::Initialize, barrier.clone()));
    let spec = harness.spec(crate::CLAIM_POOL_BYTES)?;
    harness.claims.submit_initialize(
        &harness.client,
        &harness.scope,
        spec,
        PathBuf::from("E:\\fixture"),
    )?;
    barrier.wait(1)?;
    harness.scope.cancel();
    barrier.release();
    harness.drain()?;
    assert!(harness.claims.initialized);
    assert_eq!(harness.scope.snapshot().reserved_bytes, crate::CLAIM_POOL_BYTES);
    let mut acquired = false;
    let mut stopped = false;
    while let Some(event) = harness.claims.take_observation() {
        acquired |= matches!(event, ClaimObservation::CoordinatorClaimed(_));
        stopped |= matches!(event, ClaimObservation::Stopped { kind: TerminalKind::Cancelled, .. });
    }
    assert!(acquired && stopped);
    let original = harness.fresh_scope()?;
    assert_eq!(harness.claims.initialization_scope(), Some(original.id()));
    harness.close(0)?;
    harness.wait_reserved(&original, 0)?;
    assert_eq!(original.snapshot().reserved_bytes, 0);
    Ok(())
}

#[test]
fn late_cancelled_backend_acquisition_is_retained_until_real_cleanup_job() -> TestResult {
    let mut harness = Harness::new()?;
    harness.initialize()?;
    let ticket = harness.resolve()?;
    let resource = harness.resource(1)?;
    let barrier = Arc::new(Barrier::default());
    *lock(&harness.fake.gate) = Some((Stage::Acquire, barrier.clone()));
    let spec = harness.spec(CLAIM_OPERATION_BYTES)?;
    harness.claims.submit_backend_claim(
        &harness.client,
        &harness.scope,
        spec,
        resource,
        &ticket,
    )?;
    barrier.wait(1)?;
    harness.scope.cancel();
    barrier.release();
    harness.drain()?;
    let entry = harness.claims.backends.iter().flatten().next().ok_or("Lost acquired backend")?;
    assert!(entry.claimed);
    assert!(!lock(&entry.shared.value).released);
    let original = harness.fresh_scope()?;
    let spec = harness.spec(CLAIM_OPERATION_BYTES)?;
    harness.claims.submit_backend_release(
        &harness.client,
        &harness.scope,
        spec,
        &harness.registry,
        resource,
    )?;
    harness.drain()?;
    assert!(harness.claims.backends.iter().all(Option::is_none));
    harness.close(0)?;
    harness.wait_reserved(&original, 0)?;
    assert_eq!(original.snapshot().reserved_bytes, 0);
    Ok(())
}

/// Take every end the claims owner reported for finished jobs.
fn observations(claims: &mut WindowsResourceClaims) -> Vec<ClaimObservation> {
    std::iter::from_fn(|| claims.take_observation()).collect()
}

/// The backend owner takes the first end of a cancelled claim as its cancellation taking effect,
/// so a second end of the same job is a failure nobody caused.
#[test]
fn a_cancelled_claim_that_fails_ends_once_and_leaves_later_claims_possible() -> TestResult {
    let mut harness = Harness::new()?;
    harness.initialize()?;
    let ticket = harness.resolve()?;
    let resource = harness.resource(1)?;
    let barrier = Arc::new(Barrier::default());
    *lock(&harness.fake.gate) = Some((Stage::Acquire, barrier.clone()));
    *lock(&harness.fake.failure) = Some(Stage::Acquire);
    observations(&mut harness.claims);
    let spec = harness.spec(CLAIM_OPERATION_BYTES)?;
    harness.claims.submit_backend_claim(
        &harness.client,
        &harness.scope,
        spec,
        resource,
        &ticket,
    )?;
    barrier.wait(1)?;
    harness.scope.cancel();
    barrier.release();
    harness.drain()?;
    let ended = observations(&mut harness.claims);
    assert!(
        matches!(ended.as_slice(), [ClaimObservation::Failed { target: ClaimTarget::Backend(key), .. }] if *key == resource),
        "{ended:?}"
    );
    *lock(&harness.fake.gate) = None;
    drop(harness.fresh_scope()?);
    let spec = harness.spec(CLAIM_OPERATION_BYTES)?;
    harness.claims.submit_backend_release(
        &harness.client,
        &harness.scope,
        spec,
        &harness.registry,
        resource,
    )?;
    harness.drain()?;
    let next = harness.resolve()?;
    assert!(harness.claims.resolved_configuration(&next).is_ok());
    harness.retire(&next)?;
    harness.close(0)
}

/// A claim that was acquired although its scope was cancelled is told as acquired, once: the
/// cleanup that cancelled it releases it.
#[test]
fn a_claim_acquired_while_cancelled_is_reported_as_acquired_only() -> TestResult {
    let mut harness = Harness::new()?;
    harness.initialize()?;
    let ticket = harness.resolve()?;
    let resource = harness.resource(1)?;
    let barrier = Arc::new(Barrier::default());
    *lock(&harness.fake.gate) = Some((Stage::Acquire, barrier.clone()));
    observations(&mut harness.claims);
    let spec = harness.spec(CLAIM_OPERATION_BYTES)?;
    harness.claims.submit_backend_claim(
        &harness.client,
        &harness.scope,
        spec,
        resource,
        &ticket,
    )?;
    barrier.wait(1)?;
    harness.scope.cancel();
    barrier.release();
    harness.drain()?;
    let ended = observations(&mut harness.claims);
    assert!(
        matches!(ended.as_slice(), [ClaimObservation::BackendClaimed(key)] if *key == resource),
        "{ended:?}"
    );
    drop(harness.fresh_scope()?);
    let spec = harness.spec(CLAIM_OPERATION_BYTES)?;
    harness.claims.submit_backend_release(
        &harness.client,
        &harness.scope,
        spec,
        &harness.registry,
        resource,
    )?;
    harness.drain()?;
    harness.close(0)
}

/// ComfyUI's folder or Python can be missing for one start and be back for the next.
#[test]
fn a_failed_resolution_leaves_the_next_one_possible() -> TestResult {
    let mut harness = Harness::new()?;
    harness.initialize()?;
    *lock(&harness.fake.failure) = Some(Stage::Resolve);
    let failed = harness.resolve()?;
    assert!(harness.claims.resolved_configuration(&failed).is_err());
    harness.retire(&failed)?;
    let next = harness.resolve()?;
    assert!(harness.claims.resolved_configuration(&next).is_ok());
    harness.retire(&next)?;
    harness.close(0)
}

/// A resolution cancelled before a worker took it has nothing to report but that it stopped.
#[test]
fn a_resolution_cancelled_before_it_began_is_reported_as_stopped_only() -> TestResult {
    let mut harness = Harness::new()?;
    harness.initialize()?;
    observations(&mut harness.claims);
    let barrier = Arc::new(Barrier::default());
    let mut workers = Vec::new();
    for _ in 0..2 {
        let gate = barrier.clone();
        let spec = harness.spec(4096)?;
        workers.push(harness.client.submit_blocking(&harness.scope, spec, move |_| gate.enter())?);
    }
    barrier.wait(2)?;
    let spec = harness.spec(CLAIM_OPERATION_BYTES)?;
    let ticket = harness.claims.submit_resolve_launch(
        &harness.client,
        &harness.scope,
        spec,
        configuration()?,
    )?;
    harness.scope.cancel();
    barrier.release();
    harness.drain()?;
    let ended = observations(&mut harness.claims);
    assert!(
        matches!(ended.as_slice(), [ClaimObservation::Stopped {
            target: ClaimTarget::Resolution(actual),
            kind: TerminalKind::Cancelled,
        }] if actual.same_resolution(&ticket)),
        "{ended:?}"
    );
    for worker in &mut workers {
        drop(harness.completion(worker)?);
    }
    drop(workers);
    drop(harness.fresh_scope()?);
    harness.retire(&ticket)?;
    harness.close(0)
}
