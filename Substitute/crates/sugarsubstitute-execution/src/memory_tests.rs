// SPDX-License-Identifier: AGPL-3.0-or-later
// Copyright (C) 2026 Artificial Sweetener and contributors
//! Observe which reservations hold the budget after their jobs finish.
use super::HeldMemory;
use crate::runtime_test_support::{Rig, TestResult, spec};
use sugarsubstitute_contracts::execution::*;

#[test]
fn a_claim_kept_past_its_job_holds_that_jobs_reservation_until_it_drops() -> TestResult {
    let rig = Rig::new()?;
    let mut job = rig.client.submit_blocking(
        &rig.scope,
        spec(7, JobClass::InfrastructureOrdinary, 4096)?,
        |context| context.memory().claim(1024),
    )?;
    let completion = rig.completion(&mut job)?;
    drop(completion.memory);
    let JobOutcome::Success(claim) = completion.outcome else {
        return Err("the claiming job did not succeed".into());
    };
    let holdings = rig.client.memory_holdings();
    assert_eq!(holdings.charged_bytes, 4096);
    assert_eq!(
        holdings.held,
        vec![HeldMemory {
            job: JobId::new(7)?,
            scope: ScopeId::new(1)?,
            operation: Operation::Infrastructure,
            bytes: 4096,
        }]
    );
    drop(claim);
    rig.reservation_settles_at(0);
    let holdings = rig.client.memory_holdings();
    assert_eq!((holdings.charged_bytes, holdings.held), (0, Vec::new()));
    Ok(())
}
