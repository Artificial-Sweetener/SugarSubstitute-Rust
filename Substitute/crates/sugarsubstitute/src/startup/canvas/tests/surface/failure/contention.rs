// SPDX-License-Identifier: AGPL-3.0-or-later
// Copyright (C) 2026 Artificial Sweetener and contributors
//! Take the newest selection at once, however long the workers that dispose of withdrawn ones
//! are busy.

use super::super::reattached_overview::Latch;
use super::*;
use sugarsubstitute_contracts::execution::{
    ExecutionPort, JobClass, JobOutcome, JobSpec, Operation, OwnedJob, Scope,
};
use sugarsubstitute_execution::ExecutionLimits;

/// The scope that holds the workers, beside the canvas's own.
const BUSY: u64 = 3;

/// Every infrastructure worker, held as saves waiting for the image cache hold them.
struct BusyWorkers {
    latch: Arc<Latch>,
    jobs: Vec<OwnedJob<(), std::io::Error>>,
    _scope: Scope,
}

impl BusyWorkers {
    fn hold(fixture: &Fixture) -> Result<Self, Box<dyn Error>> {
        let scope = fixture
            .client
            .create_scope(ScopeSpec { id: ScopeId::new(BUSY)?, deadline: None }, None)?;
        let mut busy = Self { latch: Arc::default(), jobs: Vec::new(), _scope: scope };
        for _ in 0..ExecutionLimits::INFRASTRUCTURE_WORKERS {
            let spec = JobSpec {
                id: fixture.canvas.jobs.allocate()?,
                operation: Operation::Infrastructure,
                class: JobClass::InfrastructureLifecycle,
                deadline: None,
                reservation_bytes: 0,
                replacement: None,
            };
            let latch = busy.latch.clone();
            let job = fixture.client.submit_blocking(&busy._scope, spec, move |_| latch.wait())?;
            busy.jobs.push(job);
        }
        Ok(busy)
    }

    /// Free the workers and require each one's own successful outcome.
    fn release(mut self, fixture: &Fixture) -> Result<(), Box<dyn Error>> {
        self.latch.open();
        for job in &mut self.jobs {
            let completion = fixture.wake.completion(&fixture.client, job)?;
            assert!(matches!(completion.outcome, JobOutcome::Success(())));
        }
        Ok(())
    }
}

impl Drop for BusyWorkers {
    fn drop(&mut self) {
        self.latch.open();
    }
}

#[test]
fn the_newest_selection_is_taken_while_withdrawn_ones_wait_for_busy_workers()
-> Result<(), Box<dyn Error>> {
    hosted(Host::new(0)?, |host| {
        commit_red(host)?;
        let busy = BusyWorkers::hold(&host.fixture)?;
        // Every gen that ends replaces the picture before it, whose load may not have begun.
        for id in 5..9 {
            host.gate("tall.png", true);
            host.send(1, id, "surface.select", select("tall.png"))?;
            assert_eq!(host.cancel(id)?.as_deref(), Some("cancelled"), "selection {id}");
        }
        host.send(1, 9, "surface.select", select("green.png"))?;
        assert!(host.fixture.canvas.take_command().is_none(), "the newest selection was refused");
        busy.release(&host.fixture)?;
        answers(&host.expect(9, "applied")?, Address::ORIGINAL, 9);
        host.quiesce()?;
        assert_eq!(host.shown(), Some(Shade::Green));
        idle(host)
    })
}
