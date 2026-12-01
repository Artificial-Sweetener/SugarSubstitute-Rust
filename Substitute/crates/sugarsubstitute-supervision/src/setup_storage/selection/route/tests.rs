// SPDX-License-Identifier: AGPL-3.0-or-later
// Copyright (C) 2026 Artificial Sweetener and contributors
//! Only the generation that should run keeps startup; others redirect once or run accepted only.
use super::*;
use sugarsubstitute_contracts::installation::{
    InstallationId, PackageDigest, PreparationIntent, SignedRelease,
};

type Result<T = ()> = std::result::Result<T, Box<dyn std::error::Error>>;

fn generation(number: u64) -> Result<Generation> {
    Ok(Generation {
        id: GenerationId::new(format!("{number:032x}"))?,
        package: PackageDigest::new(format!("{number:064x}"))?,
        release: SignedRelease::new(format!("1.0.{number}"), number)?,
    })
}

/// Accepted `a`, with `b` staging, prepared or on trial as requested.
fn records() -> Result<[InstallationRecord; 4]> {
    let a = generation(1)?;
    let b = generation(2)?;
    let empty = InstallationRecord::empty(InstallationId::new("9".repeat(32))?);
    let staged = empty.prepare(a.clone(), PreparationIntent::Automatic, 1)?;
    let trial = staged.prepared(&a)?.begin_trial()?;
    let Some(Candidate::Trial { attempt }) = trial.candidate() else {
        return Err("Expected a trial".into());
    };
    let accepted = trial.accept(&attempt.clone())?;
    let staging = accepted.prepare(b.clone(), PreparationIntent::Automatic, 1)?;
    let prepared = staging.prepared(&b)?;
    let on_trial = prepared.begin_trial()?;
    Ok([accepted, staging, prepared, on_trial])
}

#[test]
fn the_selected_generation_keeps_startup_and_others_redirect_to_it_once() -> Result {
    let a = generation(1)?.id;
    let b = generation(2)?.id;
    let [accepted, staging, prepared, on_trial] = records()?;
    for record in [&accepted, &staging] {
        assert_eq!(decide(record, &a, 0)?, Decision::Run(Route::Own));
        assert!(matches!(decide(record, &b, 0)?, Decision::Redirect { target, fallback }
            if target.id == a && fallback == &b));
    }
    for record in [&prepared, &on_trial] {
        assert_eq!(decide(record, &b, 0)?, Decision::Run(Route::Own));
        assert!(matches!(decide(record, &a, 0)?, Decision::Redirect { target, fallback }
            if target.id == b && fallback == &a));
    }
    Ok(())
}

#[test]
fn a_last_hop_engine_never_redirects_and_runs_only_its_accepted_release() -> Result {
    let a = generation(1)?.id;
    let b = generation(2)?.id;
    let stale = generation(3)?.id;
    let [accepted, _, prepared, on_trial] = records()?;
    for record in [&prepared, &on_trial] {
        assert_eq!(decide(record, &a, MAX_ENGINE_HOPS)?, Decision::Run(Route::AcceptedOnly));
    }
    assert!(matches!(decide(&accepted, &stale, MAX_ENGINE_HOPS), Err(RouteFailure::Foreign)));
    assert!(matches!(decide(&prepared, &stale, MAX_ENGINE_HOPS), Err(RouteFailure::Foreign)));
    assert_eq!(decide(&on_trial, &b, MAX_ENGINE_HOPS)?, Decision::Run(Route::Own));
    Ok(())
}

#[test]
fn a_fresh_installation_starts_its_first_prepared_release_itself() -> Result {
    let a = generation(1)?;
    let other = generation(2)?.id;
    let empty = InstallationRecord::empty(InstallationId::new("9".repeat(32))?);
    let staging = empty.prepare(a.clone(), PreparationIntent::Automatic, 1)?;
    let prepared = staging.prepared(&a)?;
    let on_trial = prepared.begin_trial()?;
    for record in [&prepared, &on_trial] {
        assert!(record.accepted().is_none());
        for hops in [0, MAX_ENGINE_HOPS] {
            assert_eq!(decide(record, &a.id, hops)?, Decision::Run(Route::Own));
        }
        assert!(matches!(decide(record, &other, 0), Err(RouteFailure::Foreign)));
    }
    assert!(matches!(decide(&staging, &a.id, 0), Err(RouteFailure::NeedsInstallation)));
    Ok(())
}

#[test]
fn an_installation_without_an_accepted_release_needs_setup() -> Result {
    let empty = InstallationRecord::empty(InstallationId::new("9".repeat(32))?);
    assert!(matches!(decide(&empty, &generation(1)?.id, 0), Err(RouteFailure::NeedsInstallation)));
    Ok(())
}

#[test]
fn the_previous_release_as_fallback_returns_to_being_accepted() -> Result {
    let a = generation(1)?.id;
    let b = generation(2)?;
    let [_, _, _, on_trial] = records()?;
    let Some(Candidate::Trial { attempt }) = on_trial.candidate() else {
        return Err("Expected a trial".into());
    };
    let upgraded = on_trial.accept(&attempt.clone())?;
    assert_eq!(upgraded.retained().map(|retained| &retained.id), Some(&a));
    assert_eq!(decide(&upgraded, &a, MAX_ENGINE_HOPS)?, Decision::FallBack { failed: &b });
    assert!(matches!(decide(&upgraded, &a, 0)?, Decision::Redirect { target, .. } if target == &b));
    assert_eq!(decide(&upgraded, &b.id, MAX_ENGINE_HOPS)?, Decision::Run(Route::Own));
    Ok(())
}

/// Antivirus removes the candidate's engine during its trial, and the trial was written by a
/// later release that added fields. The accepted release's fallback engine still reads the
/// record and starts only the accepted release, never the reinstall report.
#[test]
fn a_fallback_reads_a_later_releases_trial_and_starts_the_accepted_release() -> Result {
    let a = generation(1)?.id;
    let [_, _, _, on_trial] = records()?;
    let mut later: serde_json::Value = serde_json::from_slice(&on_trial.encode()?)?;
    later["candidate"]["attempt"]["handoff"] = serde_json::json!({"slot": 3});
    later["candidate"]["attempt"]["generation"]["channel"] = "beta".into();
    later["candidate"]["note"] = "added later".into();
    let read = InstallationRecord::decode(&serde_json::to_vec(&later)?)?;
    assert_eq!(read, on_trial);
    assert_eq!(decide(&read, &a, MAX_ENGINE_HOPS)?, Decision::Run(Route::AcceptedOnly));
    Ok(())
}

/// A route that failed on storage keeps what the storage failure was caused by, so a launcher
/// report shows the operating-system cause and not only "selection storage failed".
#[test]
fn a_storage_failure_keeps_its_cause_in_the_chain() {
    let failure =
        RouteFailure::from(io::Error::new(io::ErrorKind::PermissionDenied, "record denied"));
    assert_eq!(failure.to_string(), "Installation selection storage failed");
    assert_eq!(
        std::error::Error::source(&failure).map(ToString::to_string).as_deref(),
        Some("record denied")
    );
    assert!(std::error::Error::source(&RouteFailure::Foreign).is_none());
}
