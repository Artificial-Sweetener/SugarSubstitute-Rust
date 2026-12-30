// SPDX-License-Identifier: AGPL-3.0-or-later
// Copyright (C) 2026 Artificial Sweetener and contributors
//! Tell a browser process whose end takes the page with it from one the browser replaces itself.

use super::*;

/// Take in the browser's word that one of its processes failed.
///
/// The browser starts its network, storage and other helpers again by itself, an embedded frame
/// that lost its process says so in its own place, and a page that does not answer for a while may
/// still be working. The page and everything on it outlive all of these.
pub(super) fn observe(
    events: &Events,
    args: Option<&ICoreWebView2ProcessFailedEventArgs>,
) -> windows::core::Result<()> {
    let args = args.ok_or_else(|| windows::core::Error::from(E_POINTER))?;
    let mut kind = COREWEBVIEW2_PROCESS_FAILED_KIND::default();
    // SAFETY: The live event arguments belong to this callback; the getter writes one owned scalar.
    unsafe { args.ProcessFailedKind(&mut kind) }?;
    if ends_page(kind) {
        let browser_exited = kind == COREWEBVIEW2_PROCESS_FAILED_KIND_BROWSER_PROCESS_EXITED;
        events.record(Kind::ProcessFailed { kind: kind.0, browser_exited }, |_| Ok(()));
    } else {
        tracing::warn!(
            operation = "browser_helper_failed",
            kind = kind.0,
            "A browser process failed that the page outlives"
        );
    }
    Ok(())
}

/// The graphics process holds what every canvas of the page shows. The browser starts it again, but
/// the graph, a 3D view or a drawing stays blank until something happens to draw it once more, so
/// the page is loaded again.
fn ends_page(kind: COREWEBVIEW2_PROCESS_FAILED_KIND) -> bool {
    [
        COREWEBVIEW2_PROCESS_FAILED_KIND_BROWSER_PROCESS_EXITED,
        COREWEBVIEW2_PROCESS_FAILED_KIND_RENDER_PROCESS_EXITED,
        COREWEBVIEW2_PROCESS_FAILED_KIND_GPU_PROCESS_EXITED,
    ]
    .contains(&kind)
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn only_the_end_of_a_process_that_holds_the_page_ends_the_page() {
        for (kind, ends) in [
            (COREWEBVIEW2_PROCESS_FAILED_KIND_BROWSER_PROCESS_EXITED, true),
            (COREWEBVIEW2_PROCESS_FAILED_KIND_RENDER_PROCESS_EXITED, true),
            (COREWEBVIEW2_PROCESS_FAILED_KIND_RENDER_PROCESS_UNRESPONSIVE, false),
            (COREWEBVIEW2_PROCESS_FAILED_KIND_FRAME_RENDER_PROCESS_EXITED, false),
            (COREWEBVIEW2_PROCESS_FAILED_KIND_UTILITY_PROCESS_EXITED, false),
            (COREWEBVIEW2_PROCESS_FAILED_KIND_SANDBOX_HELPER_PROCESS_EXITED, false),
            (COREWEBVIEW2_PROCESS_FAILED_KIND_GPU_PROCESS_EXITED, true),
            (COREWEBVIEW2_PROCESS_FAILED_KIND_PPAPI_PLUGIN_PROCESS_EXITED, false),
            (COREWEBVIEW2_PROCESS_FAILED_KIND_PPAPI_BROKER_PROCESS_EXITED, false),
            (COREWEBVIEW2_PROCESS_FAILED_KIND_UNKNOWN_PROCESS_EXITED, false),
        ] {
            assert_eq!(ends_page(kind), ends, "{}", kind.0);
        }
    }
}
