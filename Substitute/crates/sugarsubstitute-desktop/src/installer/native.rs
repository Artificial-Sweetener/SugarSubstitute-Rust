// SPDX-License-Identifier: AGPL-3.0-or-later
// Copyright (C) 2026 Artificial Sweetener and contributors
//! Native installer window contract. Application navigation and pixel preparation remain outside the adapter.
use std::{error::Error, sync::Arc, time::Duration};
use sugarsubstitute_contracts::{
    execution::CompletionWake,
    presentation::{FrameShape, PreparedFrame},
};
use sugarsubstitute_ui::{
    form::{Control, ControlId, Input},
    widgets::Bounds,
};

/// Initial native window identity; qualification keeps the same original window covered.
pub struct Window {
    /// Localized operating-system window title.
    pub title: String,
    /// Show the original window after its first complete native presentation.
    pub visible: bool,
    /// Stable close button in the application's retained native inventory.
    pub close: ControlId,
    /// Initial logical client size; a lifetime with a preferred size replaces it before reveal.
    pub size: [f64; 2],
    /// Smallest logical client size the user may resize to.
    pub min_size: Option<[f64; 2]>,
    /// Whether the user may resize the window.
    pub resizable: bool,
}
impl Window {
    /// The installer's window: 1180 by 760, resizable down to 720 by 560.
    pub fn installer(title: String, visible: bool, close: ControlId) -> Self {
        Self {
            title,
            visible,
            close,
            size: [1180.0, 760.0],
            min_size: Some([720.0, 560.0]),
            resizable: true,
        }
    }
}
/// One immutable prepared page, including the original native text revisions.
pub struct Page<'a> {
    /// Validated shared renderer output and its native storage admission.
    pub frame: &'a PreparedFrame,
    /// Whole-window peers.
    pub shell: &'a [Control],
    /// Page peers relative to the viewport, already displaced by the requested scroll position.
    pub controls: &'a [Control],
    /// Logical caption region supplied by the same surface layout as the prepared branding.
    pub drag_bounds: Bounds,
    /// Logical page viewport; native peers must obey the same clip as painted content.
    pub viewport: Bounds,
    /// Actual clamped page offset in logical pixels.
    pub scroll: f32,
    /// Full page height before viewport clipping.
    pub content_height: f32,
}
#[cfg(windows)]
impl Page<'_> {
    /// Caption hit testing consumes prepared layout instead of a second adapter-owned header size.
    fn draggable(&self, x: f64, y: f64) -> bool {
        let b = self.drag_bounds;
        x >= f64::from(b.x)
            && x < f64::from(b.x + b.width)
            && y >= f64::from(b.y)
            && y < f64::from(b.y + b.height)
    }
}
/// Native input observations; the application decides whether the current page admits them.
pub enum Event {
    /// Invoke or observe a value from its original peer.
    Control(ControlId, Input),
    /// Current pointer/focus presentation facts, independent of navigation authority.
    Interaction {
        /// Enabled peer under the pointer.
        hovered: Option<ControlId>,
        /// Original peer retaining the current press gesture.
        pressed: Option<ControlId>,
        /// Original native peer holding keyboard focus.
        focused: Option<ControlId>,
    },
    /// Requested logical page offset; composition clamps against measured content.
    Scroll(f32),
    /// Result of the exact originally requested modal picker; cancellation preserves the old value.
    Picked(Picker, Result<Option<String>, String>),
    /// The current system window theme, delivered before start and after each normal change.
    SystemTheme(sugarsubstitute_contracts::configuration::Theme),
    /// The operating-system accent, delivered before start and after each change.
    /// `None` means the platform reports no accent and the product palette applies.
    SystemAccent(Option<sugarsubstitute_contracts::appearance::AccentColor>),
}
/// Application lifetime polled on the native UI thread; no method waits for background work.
pub trait Lifetime {
    /// Stable peer inventory before native construction. Hidden peers retain their role and ID.
    fn inventory(&self) -> &[Control];
    /// Take one application-admitted path picker; the original request remains correlated until reply.
    fn picker(&mut self) -> Option<Picker>;
    /// Borrow prepared output from the shared native transcript owner.
    fn console(&self) -> Option<super::InstallerConsole<'_>>;
    /// Start admitted work with the adapter's completion wake.
    /// # Errors
    /// Retains partial execution ownership on failure; close/advance/settled/finish still apply.
    fn start(&mut self, wake: Arc<dyn CompletionWake>) -> Result<(), Box<dyn Error>>;
    /// Invalidate and coalesce a changed viewport before any old frame is accepted.
    /// # Errors
    /// Preserves geometry and execution admission failures.
    fn resize(&mut self, shape: FrameShape) -> Result<(), Box<dyn Error>>;
    /// Consume one typed native observation without starting work inside a window procedure.
    /// # Errors
    /// Preserves actual lifecycle failures; stale or unavailable user actions are handled by the flow.
    fn input(&mut self, event: Event) -> Result<(), Box<dyn Error>>;
    /// Drain actual backend/render work, including during close.
    /// # Errors
    /// Preserves the original execution or backend cause.
    fn advance(&mut self, elapsed: Duration) -> Result<(), Box<dyn Error>>;
    /// Borrow the latest accepted frame; its original metadata must remain stable for this borrow.
    fn page(&self) -> Option<Page<'_>>;
    /// Observe complete native presentation of the same immutable page.
    /// # Errors
    /// Preserves acknowledgement failures without granting process/storage authority.
    fn presented(&mut self) -> Result<(), Box<dyn Error>>;
    /// Receive the logical height of the work area the window opened on, before start.
    fn work_area(&mut self, height: f64) {
        let _ = height;
    }
    /// Physical client size the window should adopt. The adapter applies a change before
    /// presenting the next page, so a page prepared at this size appears at once.
    fn preferred_size(&self) -> Option<[u32; 2]> {
        None
    }
    /// Take text the user asked to copy; the adapter owns the clipboard transfer.
    fn clipboard(&mut self) -> Option<ClipboardTransfer> {
        None
    }
    /// Observe the outcome of the last clipboard transfer.
    /// # Errors
    /// Preserves application failures; a failed transfer itself is a value, not an error.
    fn copied(&mut self, result: Result<(), CopyFailure>) -> Result<(), Box<dyn Error>> {
        let _ = result;
        Ok(())
    }
    /// The user asked to close the window with Escape or the operating system's close command.
    /// Return true to close at once, or false when the lifetime decides and later reports
    /// [`Lifetime::close_requested`].
    /// # Errors
    /// Preserves application failures; the window then closes.
    fn close_request(&mut self) -> Result<bool, Box<dyn Error>> {
        Ok(true)
    }
    /// Lend an optional offscreen observer after actual native presentation has completed.
    #[cfg(any(test, feature = "boundary-fixtures"))]
    fn pixel_capture(&mut self) -> Option<&mut dyn crate::pixel_capture::PixelCapture> {
        None
    }
    /// Application-owned close request, such as successful launch of the installed application.
    fn close_requested(&self) -> bool;
    /// Seal admission and request bounded cleanup without joining active work.
    /// # Errors
    /// Retains partial ownership so subsequent advancement can settle it.
    fn close(&mut self) -> Result<(), Box<dyn Error>>;
    /// Actual worker/job settlement; cancellation alone is insufficient.
    ///
    /// Before the window retires an error is retained and settlement is asked again. After
    /// [`Lifetime::window_retired`] an error ends settlement, and [`Lifetime::finish`] then
    /// retains whatever has not retired.
    /// # Errors
    /// Preserves unresolved cleanup causes.
    fn settled(&mut self) -> Result<bool, Box<dyn Error>>;
    /// Whether the closing window may retire now. By default the window stays until
    /// [`Lifetime::settled`]; a lifetime whose work must observe the window's actual retirement
    /// releases it earlier and settles afterwards.
    /// # Errors
    /// Preserves unresolved cleanup causes.
    fn window_releasable(&mut self) -> Result<bool, Box<dyn Error>> {
        self.settled()
    }
    /// The native window, its peers and its presentation buffers have actually been destroyed.
    /// The event loop and the completion wake stay live until [`Lifetime::settled`] is true:
    /// [`Lifetime::advance`] keeps being called, and no page, input or picker is consumed.
    /// # Errors
    /// Preserves application failures; settlement still continues.
    fn window_retired(&mut self) -> Result<(), Box<dyn Error>> {
        Ok(())
    }
    /// Release final ownership after all native resources have retired on their creating thread
    /// and the completion wake has disconnected.
    /// # Errors
    /// Preserves original final cleanup failures.
    fn finish(&mut self) -> Result<(), Box<dyn Error>>;
}

#[cfg(windows)]
#[allow(unsafe_code)]
mod windows;
#[cfg(windows)]
pub(crate) use windows::{FormInput, FormOwner, FormTurn, FormWindow};
#[cfg(windows)]
mod hosted;
#[cfg(windows)]
pub(crate) use hosted::HostedForm;

/// Reserve the native backing image, bounded field documents/providers, and copied peer values.
/// Raster preparation and application metadata require their own original reservations.
/// # Errors
/// Rejects an inventory larger than the shared native form bound.
pub fn storage_bytes(shape: FrameShape, fields: usize) -> Result<u64, Box<dyn Error>> {
    if fields > 64 {
        return Err("Native field inventory exceeds its bound".into());
    }
    let line = (19.0 * shape.scale()).ceil() as u64 + 2;
    let gutter = (f64::from(sugarsubstitute_ui::form::SCROLL_GUTTER) * shape.scale()).ceil() as u64;
    Ok(2 * gutter * u64::from(shape.height()) * 4
        + shape.byte_len() as u64
        + fields as u64
            * (2 * u64::from(shape.width()) * line * 4
                + 2 * 1024 * 1024
                + sugarsubstitute_contracts::presentation::NATIVE_CONSOLE_ACCESSIBILITY_BYTES)
        + 2 * 1024 * 1024)
}

/// Run the original native installer window through checked presentation and retirement.
/// # Errors
/// Preserves unsupported-platform, construction, application and native retirement failures.
pub fn run(options: Window, lifetime: &mut impl Lifetime) -> Result<(), Box<dyn Error>> {
    #[cfg(windows)]
    {
        windows::run(options, lifetime)
    }
    #[cfg(not(windows))]
    {
        let _ = (options, lifetime);
        Err("Native installer window is unavailable on this platform".into())
    }
}

/// Run a native window centred over, and kept above, the window `owner` names.
/// # Errors
/// Preserves construction, application and native retirement failures.
#[cfg(windows)]
pub(crate) fn run_over(
    options: Window,
    owner: FormOwner,
    lifetime: &mut impl Lifetime,
) -> Result<(), Box<dyn Error>> {
    windows::run_owned(options, Some(owner), lifetime)
}

/// Text to place on the clipboard, optionally only before an original performance-counter
/// deadline that the adapter checks immediately before native clipboard entry.
#[derive(Clone, Debug, Eq, PartialEq)]
pub struct ClipboardTransfer {
    /// Complete text; text containing NUL is rejected by the transfer.
    pub text: String,
    /// Absolute counter cutoff on the window's thread; `None` copies unconditionally.
    pub before: Option<sugarsubstitute_contracts::execution::CounterDeadline>,
}
/// Why a clipboard transfer did not happen.
#[derive(Clone, Debug, Eq, PartialEq)]
pub enum CopyFailure {
    /// The transfer's counter deadline had passed when the clipboard would have been entered.
    Expired,
    /// The native transfer failed; the description is for diagnostics only.
    Transfer(String),
}
/// Original modal picker request, independent of display strings and filesystem authority.
#[derive(Clone, Debug, PartialEq, Eq)]
pub struct Picker {
    /// Target path peer, never the Browse button itself.
    pub control: ControlId,
    /// Surface-local monotonically increasing request identity.
    pub request: u64,
    /// Native chooser semantics.
    pub kind: crate::SelectionKind,
}
