// SPDX-License-Identifier: AGPL-3.0-or-later
// Copyright (C) 2026 Artificial Sweetener and contributors
//! Open a report's window, on its own or over the application's main window.
use super::{ReportOwner, ReportPresentation, lifetime};
use std::error::Error;
use sugarsubstitute_ui::report::ReportAction;

/// Show `presentation` until its owner closes it and has settled.
/// Must run on the main thread after any previous native window has retired, never from inside
/// another window's event callback.
/// # Errors
/// Preserves native window, rendering and owner failures.
pub fn show_report(
    presentation: ReportPresentation,
    owner: &mut dyn ReportOwner,
) -> Result<(), Box<dyn Error>> {
    show_report_over(presentation, owner, None)
}

/// [`show_report`] over the main window of `desktop` while that window is up, centred on it and
/// kept above it; without it the report opens on its own.
/// # Errors
/// Preserves native window, rendering and owner failures.
pub(super) fn show_report_over(
    presentation: ReportPresentation,
    owner: &mut dyn ReportOwner,
    desktop: Option<crate::report::ReportOwnerProcess>,
) -> Result<(), Box<dyn Error>> {
    let window = report_window(presentation.content.window_title.clone());
    let mut lifetime = lifetime::ReportLifetime::new(presentation, owner)?;
    #[cfg(windows)]
    if let Some(main) = desktop.and_then(main_window) {
        return crate::installer::native::run_over(window, main, &mut lifetime);
    }
    #[cfg(not(windows))]
    let _ = desktop;
    crate::installer::native::run(window, &mut lifetime)
}

/// The desktop's visible main window, or none once it is gone; a failed query is logged and the
/// report opens on its own.
#[cfg(windows)]
fn main_window(
    desktop: crate::report::ReportOwnerProcess,
) -> Option<crate::installer::native::FormOwner> {
    match crate::windows_activation::desktop_main_window(
        desktop.process_id.get(),
        desktop.creation_time_100ns,
    ) {
        Ok(window) => window.map(crate::installer::native::FormOwner),
        Err(cause) => {
            tracing::warn!(operation = "report_owner_window", error = %cause,
                "The report opens on its own: the main window could not be found");
            None
        }
    }
}

/// The report's window: fixed width, sized to its content once the first frame is measured.
pub(crate) fn report_window(title: String) -> crate::installer::native::Window {
    crate::installer::native::Window {
        title,
        visible: true,
        close: ReportAction::Dismiss.id(),
        size: [sugarsubstitute_ui::report::WIDTH.into(), 320.0],
        min_size: None,
        resizable: false,
    }
}
