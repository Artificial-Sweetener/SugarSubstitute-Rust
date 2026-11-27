// SPDX-License-Identifier: AGPL-3.0-or-later
// Copyright (C) 2026 Artificial Sweetener and contributors
//! Exercise the real application canvas alongside another scope of its execution owner.

use super::*;
use crate::completion_wake::Wake;
use std::num::{NonZeroU64, NonZeroUsize};
use sugarsubstitute_contracts::execution::{
    ExecutionPort, JobClass, JobId, JobOutcome, JobSpec, Operation, ScopeId, WaitFuture,
};
use sugarsubstitute_execution::ExecutionOwner;

#[cfg(feature = "native-composition")]
mod surface;

struct TestClock;
impl Clock for TestClock {
    fn now(&self) -> Moment {
        Moment::from_nanos(0)
    }
    fn sleep_until(&self, _: Moment) -> WaitFuture {
        Box::pin(std::future::pending())
    }
}

/// Fund a small canvas whose retained documents fit the default test execution capacity.
fn funding() -> Result<CanvasFunding, Box<dyn Error>> {
    Ok(CanvasFunding {
        maximum_extent: Extent::new(64, 64)?,
        retained_document_bytes: 16 * 1024 * 1024,
    })
}

fn spec(id: JobId, bytes: u64) -> JobSpec {
    JobSpec {
        id,
        operation: Operation::Infrastructure,
        class: JobClass::InfrastructureOrdinary,
        deadline: Some(Moment::from_nanos(30_000_000_000)),
        reservation_bytes: bytes,
        replacement: None,
    }
}

#[test]
fn embedded_canvas_shares_capacity_and_retires_without_stopping_startup_scope()
-> Result<(), Box<dyn Error>> {
    let directory = tempfile::tempdir()?;
    let clock = Arc::new(TestClock);
    let wake = Arc::new(Wake::default());
    let mut owner = ExecutionOwner::with_memory_capacity(
        clock.clone(),
        wake.clone(),
        NonZeroU64::new(512 * 1024 * 1024).ok_or("Capacity absent")?,
    )?;
    let client = owner.client();
    let other = client.create_scope(ScopeSpec { id: ScopeId::new(1)?, deadline: None }, None)?;
    let jobs = JobSequence::new();
    let mut startup =
        client.submit_blocking(&other, spec(jobs.allocate()?, 256 * 1024 * 1024), |_| {
            Ok::<_, std::io::Error>(())
        })?;
    let startup_result = wake.completion(&client, &mut startup)?;
    assert!(matches!(startup_result.outcome, JobOutcome::Success(())));

    let mut canvas = EmbeddedCanvas::new(
        directory.path().to_path_buf(),
        DiagnosticHealth::fixture(),
        clock,
        jobs.clone(),
        ScopeSpec { id: ScopeId::new(2)?, deadline: None },
        funding()?,
    );
    canvas.start(client.clone(), "en", crate::native_canvas::gpu_policy::EmbeddedGpuPolicy::Cpu)?;
    loop {
        let revision = wake.revision();
        client.drain_completions(NonZeroUsize::MIN.saturating_add(31))?;
        canvas.poll()?;
        if canvas.reported_ready {
            break;
        }
        wake.wait_after(revision);
    }
    let session = canvas.session.as_mut().ok_or("Canvas session absent")?;
    assert!(session.frame().is_none());
    assert!(!session.take_picker_request());
    canvas.start(client.clone(), "en", crate::native_canvas::gpu_policy::EmbeddedGpuPolicy::Cpu)?;

    let mut import =
        client.submit_blocking(&other, spec(jobs.allocate()?, 48 * 1024 * 1024), |_| {
            Ok::<_, std::io::Error>(())
        })?;
    let import_result = wake.completion(&client, &mut import)?;
    assert!(matches!(import_result.outcome, JobOutcome::Success(())));
    let cutoff = Moment::from_nanos(15_000_000_000);
    canvas.close_until(cutoff)?;
    canvas.close_until(Moment::from_nanos(20_000_000_000))?;
    assert_eq!(canvas.cutoff, Some(cutoff));
    loop {
        let revision = wake.revision();
        client.drain_completions(NonZeroUsize::MIN.saturating_add(31))?;
        if canvas.settled()? {
            break;
        }
        wake.wait_after(revision);
    }
    canvas.finish()?;
    assert!(!other.snapshot().cancellation_requested);
    let mut later = client
        .submit_blocking(&other, spec(jobs.allocate()?, 1024), |_| Ok::<_, std::io::Error>(7))?;
    assert!(matches!(wake.completion(&client, &mut later)?.outcome, JobOutcome::Success(7)));
    drop((startup_result, import_result, startup, import, later, other));
    wake.finish_shutdown(&mut owner, &client, cutoff)?;
    Ok(())
}

#[test]
fn closing_before_start_never_admits_a_new_canvas_scope() -> Result<(), Box<dyn Error>> {
    let directory = tempfile::tempdir()?;
    let clock = Arc::new(TestClock);
    let owner = ExecutionOwner::new(clock.clone(), Arc::new(Wake::default()))?;
    let mut canvas = EmbeddedCanvas::new(
        directory.path().to_path_buf(),
        DiagnosticHealth::fixture(),
        clock,
        JobSequence::new(),
        ScopeSpec { id: ScopeId::new(1)?, deadline: None },
        funding()?,
    );
    canvas.close_until(Moment::from_nanos(10))?;
    assert!(
        canvas
            .start(owner.client(), "en", crate::native_canvas::gpu_policy::EmbeddedGpuPolicy::Cpu)
            .is_err()
    );
    assert!(canvas.settled()?);
    canvas.finish()?;
    Ok(())
}

/// The session's renderer is fixed when it is created, so a composition-hosted canvas waits for
/// its page to state the person's device before it starts.
#[cfg(windows)]
#[test]
fn an_armed_canvas_starts_with_the_device_its_page_states_and_keeps_it()
-> Result<(), Box<dyn Error>> {
    use crate::native_canvas::gpu_policy::EmbeddedGpuPolicy;
    let waits = cfg!(feature = "native-composition");
    let card = EmbeddedGpuPolicy::Adapter("vulkan:10de:2b85".parse()?);
    for stated in [Some(EmbeddedGpuPolicy::Cpu), Some(card), None] {
        let directory = tempfile::tempdir()?;
        let clock = Arc::new(TestClock);
        let wake = Arc::new(Wake::default());
        // A session that asks for a graphics card reserves more than the default test capacity.
        let mut owner = ExecutionOwner::with_memory_capacity(
            clock.clone(),
            wake.clone(),
            NonZeroU64::new(1024 * 1024 * 1024).ok_or("Capacity absent")?,
        )?;
        let client = owner.client();
        let mut canvas = EmbeddedCanvas::new(
            directory.path().to_path_buf(),
            DiagnosticHealth::fixture(),
            clock,
            JobSequence::new(),
            ScopeSpec { id: ScopeId::new(1)?, deadline: None },
            funding()?,
        );
        // The stored preference is the other device, so the stated one is what decides.
        let stored = if stated == Some(card) { EmbeddedGpuPolicy::Cpu } else { card };
        canvas.arm(client.clone(), "en", stored)?;
        assert_eq!(canvas.session.is_none(), waits);
        // Before the session exists the status is the device it will start with.
        if waits {
            assert_eq!(canvas.renderer_status().active, stored.value());
        }
        canvas.prefer_renderer(stated)?;
        let requested =
            canvas.session.as_ref().ok_or("Canvas session absent")?.requested_renderer();
        if waits {
            assert_eq!(requested, stated.unwrap_or(stored));
        }
        // A device stated after the session exists, a second reveal and a second statement
        // change nothing: the page states its device again at the next start.
        canvas.prefer_renderer(Some(stored))?;
        canvas.arm(client.clone(), "en", stored)?;
        assert!(canvas.armed.is_none());
        let session = canvas.session.as_ref().ok_or("Canvas session absent")?;
        assert_eq!(session.requested_renderer(), requested);
        let cutoff = Moment::from_nanos(15_000_000_000);
        canvas.close_until(cutoff)?;
        loop {
            let revision = wake.revision();
            client.drain_completions(NonZeroUsize::MIN.saturating_add(31))?;
            if canvas.settled()? {
                break;
            }
            wake.wait_after(revision);
        }
        canvas.finish()?;
        wake.finish_shutdown(&mut owner, &client, cutoff)?;
    }
    Ok(())
}

/// A page that states no device does not keep the canvas from starting: its first canvas message
/// starts it with the stored preference. A closing application starts nothing.
#[cfg(windows)]
/// A page can state its device before the window is revealed. The canvas keeps the statement,
/// owes the page nothing until the reveal, and starts with the stated device at the reveal.
#[test]
fn a_device_stated_before_the_reveal_is_kept_and_starts_the_canvas_at_the_reveal()
-> Result<(), Box<dyn Error>> {
    use crate::native_canvas::gpu_policy::EmbeddedGpuPolicy;
    let directory = tempfile::tempdir()?;
    let clock = Arc::new(TestClock);
    let wake = Arc::new(Wake::default());
    let mut owner = ExecutionOwner::with_memory_capacity(
        clock.clone(),
        wake.clone(),
        NonZeroU64::new(1024 * 1024 * 1024).ok_or("Capacity absent")?,
    )?;
    let mut canvas = EmbeddedCanvas::new(
        directory.path().to_path_buf(),
        DiagnosticHealth::fixture(),
        clock,
        JobSequence::new(),
        ScopeSpec { id: ScopeId::new(1)?, deadline: None },
        funding()?,
    );
    assert!(!canvas.revealed());
    canvas.prefer_renderer(Some(EmbeddedGpuPolicy::Cpu))?;
    assert!(!canvas.revealed());
    assert!(canvas.session.is_none());
    let card = EmbeddedGpuPolicy::Adapter("vulkan:10de:2b85".parse()?);
    canvas.arm(owner.client(), "en", card)?;
    assert!(canvas.revealed());
    let session = canvas.session.as_ref().ok_or("The stated device did not start the canvas")?;
    if cfg!(feature = "native-composition") {
        assert_eq!(session.requested_renderer(), EmbeddedGpuPolicy::Cpu);
    }
    assert_eq!(canvas.renderer_status().active, EmbeddedGpuPolicy::Cpu.value());
    let client = owner.client();
    let cutoff = Moment::from_nanos(15_000_000_000);
    canvas.close_until(cutoff)?;
    loop {
        let revision = wake.revision();
        client.drain_completions(NonZeroUsize::MIN.saturating_add(31))?;
        if canvas.settled()? {
            break;
        }
        wake.wait_after(revision);
    }
    canvas.finish()?;
    wake.finish_shutdown(&mut owner, &client, cutoff)?;
    Ok(())
}

#[test]
fn an_armed_canvas_starts_with_the_stored_device_when_first_used_and_never_after_close()
-> Result<(), Box<dyn Error>> {
    use crate::native_canvas::gpu_policy::EmbeddedGpuPolicy;
    let card = EmbeddedGpuPolicy::Adapter("vulkan:10de:2b85".parse()?);
    let directory = tempfile::tempdir()?;
    let clock = Arc::new(TestClock);
    let owner = ExecutionOwner::new(clock.clone(), Arc::new(Wake::default()))?;
    let mut canvas = EmbeddedCanvas::new(
        directory.path().to_path_buf(),
        DiagnosticHealth::fixture(),
        clock,
        JobSequence::new(),
        ScopeSpec { id: ScopeId::new(1)?, deadline: None },
        funding()?,
    );
    canvas.arm(owner.client(), "en", card)?;
    if cfg!(feature = "native-composition") {
        assert!(canvas.session.is_none());
        canvas.close_until(Moment::from_nanos(10))?;
        canvas.start_armed()?;
        assert!(canvas.session.is_none() && canvas.armed.is_none());
        assert!(canvas.arm(owner.client(), "en", card).is_err());
    }
    assert!(canvas.prefer_renderer(Some(card)).is_ok());
    Ok(())
}
