// SPDX-License-Identifier: AGPL-3.0-or-later
// Copyright (C) 2026 Artificial Sweetener and contributors
//! Reject malformed restart presentation and rejection data before any action privilege.
use super::{super::*, support::*};
use sugarsubstitute_contracts::incident::*;
#[test]
fn restart_availability_and_occasion_are_canonical_authenticated_schema3_data() -> TestResult {
    let session = binding()?.session();
    for (restart, occasion) in [
        (ReportRestartAvailability::Unavailable, ReportOccasion::Current),
        (ReportRestartAvailability::Available, ReportOccasion::Current),
        (ReportRestartAvailability::Unavailable, ReportOccasion::PreviousRun),
    ] {
        let frame = reporter(
            1,
            DiagnosticCommand::BeginView { session, restart, occasion, total: 1, sha256: [7; 32] },
            true,
        )?;
        let bytes = encoded(frame)?;
        assert_eq!(decode(&bytes)?, frame);
        for schema in [1, 2] {
            let mut old = bytes.clone();
            old[4] = schema;
            assert_eq!(decode(&old), Err(DiagnosticWireError::Schema));
        }
        // Restart, occasion, total and digest end the frame.
        for at in [bytes.len() - 42, bytes.len() - 41] {
            let mut bad = bytes.clone();
            bad[at] = 2;
            assert_eq!(decode(&bad), Err(DiagnosticWireError::Schema));
        }
    }
    Ok(())
}
/// An earlier run's failure never offers a restart, on either side of the wire.
#[test]
fn an_earlier_runs_view_never_offers_a_restart() -> TestResult {
    let session = binding()?.session();
    let frame = reporter(
        1,
        DiagnosticCommand::BeginView {
            session,
            restart: ReportRestartAvailability::Available,
            occasion: ReportOccasion::PreviousRun,
            total: 1,
            sha256: [7; 32],
        },
        true,
    )?;
    let mut output = [0xa5; MAX_HEADER_BYTES];
    assert_eq!(encode(frame, &mut output), Err(DiagnosticWireError::Shape));
    assert!(output.iter().all(|v| *v == 0xa5));
    let allowed = reporter(
        1,
        DiagnosticCommand::BeginView {
            session,
            restart: ReportRestartAvailability::Available,
            occasion: ReportOccasion::Current,
            total: 1,
            sha256: [7; 32],
        },
        true,
    )?;
    let mut bytes = encoded(allowed)?;
    let at = bytes.len() - 41;
    bytes[at] = 1;
    assert_eq!(decode(&bytes), Err(DiagnosticWireError::Shape));
    Ok(())
}
#[test]
fn restart_rejection_preserves_exact_request_and_view_without_acknowledgement_fields() -> TestResult
{
    let frame =
        reporter(9, DiagnosticCommand::RestartUnavailable { session: binding()?.session() }, true)?;
    let bytes = encoded(frame)?;
    assert_eq!(decode(&bytes)?, frame);
    assert_eq!(DiagnosticRequestKind::of(frame.command)?, DiagnosticRequestKind::from_code(32)?);
    let mut wrong = frame;
    wrong.key = key(DiagnosticRole::Storage)?;
    let mut output = [0xa5; MAX_HEADER_BYTES];
    assert_eq!(encode(wrong, &mut output), Err(DiagnosticWireError::Role));
    assert!(output.iter().all(|v| *v == 0xa5));
    wrong = frame;
    wrong.context.deadline = None;
    assert_eq!(encode(wrong, &mut output), Err(DiagnosticWireError::Shape));
    wrong = frame;
    wrong.context.incident = None;
    assert_eq!(encode(wrong, &mut output), Err(DiagnosticWireError::Shape));
    let mut trailing = bytes;
    trailing.push(0);
    assert_eq!(decode(&trailing), Err(DiagnosticWireError::Shape));
    Ok(())
}
