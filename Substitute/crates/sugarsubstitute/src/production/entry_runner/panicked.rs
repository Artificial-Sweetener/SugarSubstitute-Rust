// SPDX-License-Identifier: AGPL-3.0-or-later
// Copyright (C) 2026 Artificial Sweetener and contributors
//! Turn a panic of the coordinator into a reported failure of the application.
use super::{EntryActivation, EntryRunner};
use std::{any::Any, error::Error, fmt};
use sugarsubstitute_contracts::localization::{self, Messages};

/// A coordinator whose turn panicked. Its lifetime is already gone: nothing of a panicked owner
/// is used again except what its failure report needs, taken before it was released.
pub(in crate::production) struct EntryPanic {
    message: String,
    locale: &'static Messages,
    window_opened: bool,
    witnessed: bool,
}
impl EntryPanic {
    /// Take what the report needs from the panicked lifetime, then release it. Releasing it
    /// ends every process it owns, so no window of the application outlives its coordinator
    /// while the failure is shown. A second panic while releasing is contained: the first
    /// one is what gets reported.
    pub(super) fn retire<C: EntryActivation + 'static>(
        payload: Box<dyn Any + Send>,
        lifetime: Box<EntryRunner<C>>,
    ) -> Self {
        let message = payload
            .downcast_ref::<&'static str>()
            .copied()
            .or_else(|| payload.downcast_ref::<String>().map(String::as_str))
            .unwrap_or("")
            .chars()
            .take(240)
            .collect();
        let facts = std::panic::catch_unwind(std::panic::AssertUnwindSafe(|| {
            (
                lifetime
                    .child
                    .presentation_locale()
                    .map_or("en", |locale| locale.as_str())
                    .to_owned(),
                lifetime.authority.as_ref().is_some_and(
                    crate::production::coordinator_authority::CoordinatorAuthority::window_opened,
                ),
                lifetime.child.custody_witnessed(),
            )
        }));
        let (locale, window_opened, witnessed) =
            facts.unwrap_or_else(|_| ("en".to_owned(), false, false));
        if std::panic::catch_unwind(std::panic::AssertUnwindSafe(move || drop(lifetime))).is_err() {
            tracing::error!(
                operation = "production_entry_release_panicked",
                "Releasing the panicked coordinator lifetime panicked again"
            );
        }
        tracing::error!(
            operation = "production_entry_panicked",
            window_opened,
            witnessed,
            "The coordinator panicked; its failure is reported"
        );
        Self { message, locale: localization::messages(&locale), window_opened, witnessed }
    }
    /// The locale the panicked lifetime had selected.
    pub(super) const fn locale(&self) -> &'static Messages {
        self.locale
    }
    /// Whether a custody witness watched the panicked coordinator. It reports the panic once
    /// this process has ended with the panic status; a dialog here would only be cut short when
    /// the witness's watchdog ends a coordinator that no longer answers it.
    pub(in crate::production) const fn witnessed(&self) -> bool {
        self.witnessed
    }
    /// Whether the panicked lifetime had opened its window.
    pub(super) const fn window_opened(&self) -> bool {
        self.window_opened
    }
}
impl fmt::Debug for EntryPanic {
    fn fmt(&self, f: &mut fmt::Formatter<'_>) -> fmt::Result {
        f.debug_struct("EntryPanic")
            .field("message", &self.message)
            .field("locale", &self.locale.id)
            .field("window_opened", &self.window_opened)
            .field("witnessed", &self.witnessed)
            .finish()
    }
}
impl fmt::Display for EntryPanic {
    fn fmt(&self, f: &mut fmt::Formatter<'_>) -> fmt::Result {
        write!(f, "SugarSubstitute hit an internal error: {}", self.message)
    }
}
impl Error for EntryPanic {}

/// Exit status of a process whose failure was a panic: the custody witness reads it as a crash.
pub(crate) const PANIC_EXIT_STATUS: u8 = 101;

/// Find a caught coordinator panic in a failure's cause chain.
pub(in crate::production) fn find_panic<'a>(
    cause: &'a (dyn Error + 'static),
) -> Option<&'a EntryPanic> {
    let mut current = Some(cause);
    for _ in 0..16 {
        let cause = current?;
        if let Some(panic) = cause.downcast_ref::<EntryPanic>() {
            return Some(panic);
        }
        current = cause.source();
    }
    None
}

#[cfg(test)]
mod tests {
    use super::*;

    /// A coordinator watched by a custody witness leaves the report to the witness: it shows no
    /// dialog of its own, which the witness's watchdog would cut short, and it exits as a panic,
    /// which is what the witness reports.
    #[test]
    fn a_witnessed_panic_shows_nothing_here_and_exits_as_a_panic() {
        let panic = EntryPanic {
            message: "index out of bounds".to_owned(),
            locale: localization::messages("en"),
            window_opened: true,
            witnessed: true,
        };
        let failure: Box<dyn Error> = Box::new(panic);
        assert_eq!(
            crate::production::failure_exit_status(failure.as_ref()),
            Some(PANIC_EXIT_STATUS)
        );
        let returned =
            crate::production::entry_failure::report_failure::<
                super::super::tests::NoChild,
                fmt::Error,
            >(failure, |_, _, _, _| Err(fmt::Error), |_, _, _, _| Err(fmt::Error));
        assert!(find_panic(returned.as_ref()).is_some_and(EntryPanic::witnessed));
        // An ordinary failure exits as one.
        let ordinary: Box<dyn Error> = "Ordinary failure".into();
        assert_eq!(crate::production::failure_exit_status(ordinary.as_ref()), None);
    }
}
