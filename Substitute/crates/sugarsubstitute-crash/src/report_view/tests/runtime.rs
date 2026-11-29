// SPDX-License-Identifier: AGPL-3.0-or-later
// Copyright (C) 2026 Artificial Sweetener and contributors
//! What a report says the run was, when the run kept a log and when it did not.
use super::*;

/// A run that left no log, as a background process that crashed with nothing left to collect
/// it, is described by what the reader vouches for; a kept log's facts come first.
#[test]
fn a_run_without_a_log_takes_the_version_and_windows_the_reader_vouches_for()
-> Result<(), Box<dyn Error>> {
    let unknown = view(&summary()?, ReportEvidence::default(), "en")?;
    assert!(unknown.text().contains("| Windows | unknown |"), "{}", unknown.text());
    let reader = FailureRuntime { version: "0.12.0".into(), windows: "10.0.26300".into() };
    let vouched = view(
        &summary()?,
        ReportEvidence { runtime: Some(&reader), ..ReportEvidence::default() },
        "en",
    )?;
    assert!(vouched.text().contains("| Version | 0.12.0 (build "), "{}", vouched.text());
    assert!(vouched.text().contains("| Windows | 10.0.26300 |"), "{}", vouched.text());
    let log = log("INFO start\n");
    let logged = view(
        &summary()?,
        ReportEvidence { log: Some(&log), runtime: Some(&reader), ..ReportEvidence::default() },
        "en",
    )?;
    assert!(logged.text().contains("| Windows | 10.0.26200 |"), "{}", logged.text());
    Ok(())
}
