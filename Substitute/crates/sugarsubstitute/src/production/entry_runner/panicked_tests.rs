// SPDX-License-Identifier: AGPL-3.0-or-later
// Copyright (C) 2026 Artificial Sweetener and contributors
//! A caught coordinator panic is reported once, with what it knows.
use super::*;
use sugarsubstitute_contracts::lifecycle::{CoordinatorEpoch, NamespaceId};

type Result = std::result::Result<(), Box<dyn Error>>;

/// A coordinator watched by a custody witness leaves its whole report for the witness and
/// shows no dialog of its own, which the witness's watchdog would cut short; it exits as a
/// panic, which is when the witness shows that report.
#[test]
fn a_witnessed_panic_leaves_its_report_for_the_witness_and_exits_as_a_panic() -> Result {
    let installation = tempfile::tempdir()?;
    let owner = CoordinatorKey {
        namespace: NamespaceId::new([3; 32]),
        epoch: CoordinatorEpoch::new([4; 16])?,
    };
    let panic = EntryPanic {
        message: "index out of bounds".to_owned(),
        locale: localization::messages("en"),
        window_opened: true,
        witness: Some((installation.path().to_path_buf(), owner)),
    };
    let failure: Box<dyn Error> = Box::new(panic);
    assert_eq!(
        crate::production::failure_exit_status(failure.as_ref()),
        Some(sugarsubstitute_contracts::installation::PANIC_EXIT_CODE)
    );
    let mut shown = false;
    let returned = crate::production::entry_failure::report_failure::<
        super::super::tests::NoChild,
        fmt::Error,
    >(
        failure,
        |_, _, _, _| {
            shown = true;
            Ok(())
        },
        |_, _, _, _| Err(fmt::Error),
    );
    assert!(!shown);
    assert!(find_panic(returned.as_ref()).is_some_and(|panic| panic.witness().is_some()));
    let report =
        sugarsubstitute_supervision::coordinator_report::take(installation.path(), &owner)?
            .ok_or("No report was left for the witness")?;
    assert!(report.starts_with("## SugarSubstitute closed unexpectedly"), "{report}");
    assert!(report.contains("hit an internal error"), "{report}");
    assert!(report.contains("index out of bounds"), "{report}");
    // An ordinary failure exits as one.
    let ordinary: Box<dyn Error> = "Ordinary failure".into();
    assert_eq!(crate::production::failure_exit_status(ordinary.as_ref()), None);
    Ok(())
}
