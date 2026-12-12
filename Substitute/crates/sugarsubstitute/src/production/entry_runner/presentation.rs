// SPDX-License-Identifier: AGPL-3.0-or-later
// Copyright (C) 2026 Artificial Sweetener and contributors

//! Borrow presentation from the retained original lifetime without a second configuration read.
use super::{EntryActivation, RunFailure};
use std::error::Error;
use sugarsubstitute_contracts::localization::{self, Messages};

/// Use the exact failed activation's selection, falling back before configuration was authenticated.
pub(in crate::production) fn locale<C: EntryActivation + 'static>(
    cause: &(dyn Error + 'static),
) -> &'static Messages {
    let mut current = Some(cause);
    for _ in 0..16 {
        let Some(cause) = current else {
            break;
        };
        if let Some(failure) = cause.downcast_ref::<RunFailure<C>>() {
            return localization::messages(
                failure.lifetime.child.presentation_locale().map_or("en", |locale| locale.as_str()),
            );
        }
        if let Some(panic) = cause.downcast_ref::<super::EntryPanic>() {
            return panic.locale();
        }
        current = cause.source();
    }
    localization::messages("en")
}

/// Whether the failed lifetime had opened its window before it failed: its coordinator observed
/// authenticated main, browser and backend readiness. A failure before that is a startup failure.
pub(in crate::production) fn window_opened<C: EntryActivation + 'static>(
    cause: &(dyn Error + 'static),
) -> bool {
    let mut current = Some(cause);
    for _ in 0..16 {
        let Some(cause) = current else {
            break;
        };
        if let Some(failure) = cause.downcast_ref::<RunFailure<C>>() {
            return failure.lifetime.authority.as_ref().is_some_and(
                crate::production::coordinator_authority::CoordinatorAuthority::window_opened,
            );
        }
        if let Some(panic) = cause.downcast_ref::<super::EntryPanic>() {
            return panic.window_opened();
        }
        current = cause.source();
    }
    false
}

#[cfg(test)]
mod tests {
    use super::*;
    use crate::production::{
        dispatch::ProductionCommand,
        entry_runner::{
            EntryRunner,
            tests::{NoChild, unopened_paths},
        },
    };
    use std::path::PathBuf;

    #[test]
    fn retained_failure_uses_its_own_authenticated_locale_and_preserves_original_cause()
    -> Result<(), Box<dyn Error>> {
        assert_eq!(locale::<NoChild>(&std::io::Error::other("Before configuration")).id, "en");
        for selected in localization::LOCALES {
            let path = PathBuf::from("unopened-input");
            let command = ProductionCommand {
                launch_selection: None,
                installation: path.clone(),
                diagnostics: Default::default(),
                options: unopened_paths()?.into(),
            };
            let child = NoChild(
                Some(sugarsubstitute_contracts::configuration::LocaleId::new(selected.id)?),
                false,
                false,
                false,
            );
            let lifetime = Box::new(EntryRunner::new(
                command,
                path,
                Box::new(child),
                crate::diagnostics::DiagnosticHealth::fixture(),
            ));
            let failure: Box<dyn Error> =
                Box::new(RunFailure { pump: "Original failure".into(), lifetime });
            assert_eq!(locale::<NoChild>(failure.as_ref()).id, selected.id);
            let mut shown = false;
            let original = failure.as_ref() as *const dyn Error;
            let returned =
                crate::production::entry_failure::report_failure::<NoChild, std::io::Error>(
                    failure,
                    |_, _, summary, details| {
                        assert_eq!(summary, selected.report.startup_failed);
                        assert!(details.to_string().contains("Original failure"));
                        shown = true;
                        Ok(())
                    },
                    // No window had opened, so this failure is never reported as a running one.
                    |_, _, _, _| Err(std::io::Error::other("Reported as a running failure")),
                );
            assert!(shown);
            assert!(std::ptr::eq(original, returned.as_ref() as *const dyn Error));
        }
        Ok(())
    }

    /// A coordinator that panicked is reported like any other failed lifetime, in its own
    /// locale, with what the panic said; it is never taken for a deliberate shutdown.
    #[test]
    fn a_panicked_coordinator_is_reported_in_its_locale_with_its_message()
    -> Result<(), Box<dyn Error>> {
        let path = PathBuf::from("unopened-input");
        let command = ProductionCommand {
            launch_selection: None,
            installation: path.clone(),
            diagnostics: Default::default(),
            options: unopened_paths()?.into(),
        };
        let child = NoChild(
            Some(sugarsubstitute_contracts::configuration::LocaleId::new("ja")?),
            false,
            false,
            false,
        );
        let lifetime = Box::new(EntryRunner::new(
            command,
            path,
            Box::new(child),
            crate::diagnostics::DiagnosticHealth::fixture(),
        ));
        let failure: Box<dyn Error> =
            Box::new(crate::production::entry_runner::EntryPanic::retire(
                Box::new("index out of bounds"),
                lifetime,
            ));
        assert_eq!(locale::<NoChild>(failure.as_ref()).id, "ja");
        assert!(!window_opened::<NoChild>(failure.as_ref()));
        assert!(!crate::production::entry_runner::is_normal_shutdown_failure::<NoChild>(
            failure.as_ref()
        ));
        let mut shown = false;
        crate::production::entry_failure::report_failure::<NoChild, std::io::Error>(
            failure,
            |copy, _, summary, details| {
                assert_eq!(copy.id, "ja");
                assert_eq!(summary, copy.report.startup_failed);
                assert!(details.to_string().contains("index out of bounds"));
                shown = true;
                Ok(())
            },
            |_, _, _, _| Err(std::io::Error::other("Reported as a running failure")),
        );
        assert!(shown);
        Ok(())
    }

    #[test]
    fn a_failed_fallback_keeps_the_original_native_failure_as_its_source()
    -> Result<(), Box<dyn Error>> {
        let cause = std::io::Error::other("native activity rejected");
        let returned = crate::production::entry_failure::report_failure::<NoChild, std::io::Error>(
            Box::new(cause),
            |_, _, _, details| {
                assert!(details.to_string().contains("native activity rejected"));
                Err(std::io::Error::from_raw_os_error(1400))
            },
            |_, _, _, _| Err(std::io::Error::other("unexpected running report")),
        );
        assert_eq!(
            returned.source().ok_or("primary missing")?.to_string(),
            "native activity rejected"
        );
        Ok(())
    }
}
