// SPDX-License-Identifier: AGPL-3.0-or-later
// Copyright (C) 2026 Artificial Sweetener and contributors
//! Retire receivers before controllers and preserve parent ownership across failed native cleanup.

use super::*;
use crate::main_readiness_types::ReadinessFault;
use tao::platform::windows::WindowExtWindows;
use windows::Win32::{Foundation::HWND, UI::WindowsAndMessaging::DestroyWindow};

impl MainActor {
    /// Close all admission before any native teardown effect, without inferring settlement.
    pub(crate) fn close(&mut self, identity: crate::MainIdentity) -> Result<(), DesktopError> {
        if identity != self.identity() {
            return Err(DesktopError::message("retire_main", "main identity is stale or foreign"));
        }
        self.admission.close();
        self.placement.close();
        if let Some(session) = &mut self.session {
            session.close();
        }
        self.panel_transport.close();
        self.bulk.close();
        self.canvas_replies.clear();
        self.panel_messages.clear();
        self.recovery.close();
        #[cfg(feature = "native-composition")]
        if let Some(composition) = &self.composition {
            composition.suspend_input();
        }
        #[cfg(feature = "k1-native-qualification")]
        if let Some(preview) = &mut self.preview {
            preview.close();
        }
        if let Some(readiness) = &mut self.readiness {
            readiness.invalidate(ReadinessFault::Cancelled);
        }
        if let Some(events) = &self.events {
            events.close_admission();
        }
        if let Some(constructor) = &mut self.constructor {
            constructor.cancel();
        }
        Ok(())
    }

    /// Whether this lifetime's WebView2 browser process exited. Its document scripts, bindings
    /// and event subscriptions ended with it, and no WebView2 call can settle them any more.
    pub(super) fn browser_exited(&self) -> bool {
        self.events.as_ref().is_some_and(|events| events.browser_exited())
    }

    /// Tell this lifetime's webview owners that their browser process exited. WebView2 closed
    /// their objects with it, so their retirement settles the calls a closed webview refuses.
    pub(super) fn mark_closed_webview(&self) {
        if let Some(view) = &self.view {
            view.browser_process_exited();
        }
        if let Some(constructor) = &self.constructor {
            constructor.browser_process_exited();
        }
        if let Some(partial) = &self.partial {
            partial.browser_process_exited();
        }
    }

    /// Record each owner as it leaves, so a retirement that stops names the owner it waits on.
    fn retired_owner(&self, owner: &'static str) {
        tracing::info!(operation = "main_retirement_step", identity = ?self.identity(), owner,
            "Main lifetime owner retired");
    }

    /// A true result requires every native receiver, creation callback, controller and HWND retired.
    /// After the browser process exited, the bridges and receivers are released without their
    /// removals; callbacks the browser still holds keep their own references.
    pub(super) fn retire_step(
        &mut self,
    ) -> Result<Option<DesktopStartupObservation>, DesktopError> {
        // A window replaced before it was ever shown passes the frame it inherited on to its
        // own replacement, so the frame on screen stays until a page is shown in its place.
        if self.reload.pending() && !self.revealed && self.kept_frame.is_none() {
            self.kept_frame = self.inherited_frame.take();
        }
        // A frame still held for the lifetime before this one goes first.
        if let Some(frame) = &mut self.inherited_frame {
            if frame.retire_step()? {
                self.inherited_frame = None;
                self.retired_owner("inherited_frame");
            }
            return Ok(None);
        }
        let browser_ended = self.browser_exited();
        if browser_ended {
            self.mark_closed_webview();
        }
        // Never release an owner while one of its callbacks is still on this thread's stack.
        let release_without_removal =
            browser_ended && !self.events.as_ref().is_some_and(|events| events.in_callback());
        if let Some(session) = &mut self.session {
            if let Some(observation) = session.step()? {
                return Ok(Some(observation));
            }
            if release_without_removal || session.retire_step()? {
                self.session = None;
                self.retired_owner("session");
            }
            return Ok(None);
        }
        if let Some(bridge) = &mut self.panel_bridge {
            if release_without_removal || bridge.retire_step()? {
                self.panel_bridge = None;
                self.retired_owner("panel_bridge");
            }
            return Ok(None);
        }
        #[cfg(feature = "k1-native-qualification")]
        if let Some(preview) = &mut self.preview
            && !preview.retirement_ready()?
        {
            return Ok(None);
        }
        if let Some(receivers) = &mut self.receivers {
            if release_without_removal || receivers.retire_step()? {
                self.receivers = None;
                self.retired_owner("receivers");
            }
            return Ok(None);
        }
        if let Some(constructor) = &mut self.constructor {
            if constructor
                .checked_retire()
                .map_err(|cause| DesktopError::new("retire_main_constructor", cause))?
            {
                self.constructor = None;
                self.retired_owner("constructor");
            }
            return Ok(None);
        }
        if let Some(partial) = &mut self.partial {
            if partial
                .checked_retire()
                .map_err(|cause| DesktopError::new("retire_partial_main", cause))?
            {
                self.partial = None;
                self.retired_owner("partial");
            }
            return Ok(None);
        }
        #[cfg(feature = "native-composition")]
        if let Some(composition) = &mut self.composition {
            if composition.retire_step(browser_ended)? {
                self.composition = None;
                self.retired_owner("composition");
            }
            return Ok(None);
        }
        if let Some(focus) = &self.windowed_focus {
            focus.retire()?;
            self.windowed_focus = None;
            self.retired_owner("windowed_focus");
            return Ok(None);
        }
        if let Some(view) = &mut self.view {
            if view
                .checked_retire()
                .map_err(|cause| DesktopError::new("retire_main_view", cause))?
            {
                self.view = None;
                self.retired_owner("view");
            }
            return Ok(None);
        }
        // A reload this window asked for keeps its frame on screen for the window replacing it.
        // A window that owns another stays whole, because Windows destroys the two together.
        if self.reload.pending()
            && self.revealed
            && self.kept_frame.is_none()
            && !self.owned_window_open
            && let Some(window) = self.window.take()
        {
            #[cfg(feature = "k1-native-qualification")]
            {
                self.preview = None;
            }
            self.kept_frame = Some(kept_frame::KeptFrame::new(
                window,
                self.presenter.take(),
                self.controls.take(),
            ));
            return Ok(None);
        }
        if let Some(controls) = &mut self.controls {
            #[cfg(feature = "k1-native-qualification")]
            {
                self.preview = None;
            }
            controls.shutdown()?;
            if controls.retired() {
                self.controls = None;
                self.retired_owner("controls");
            }
            return Ok(None);
        }
        if let Some(presenter) = &mut self.presenter {
            presenter.shutdown()?;
            self.presenter = None;
            self.retired_owner("presenter");
            return Ok(None);
        }
        if let Some(window) = &self.window {
            if self.owned_window_open {
                return Ok(None);
            }
            let hwnd = HWND(window.hwnd() as *mut std::ffi::c_void);
            // SAFETY: All child interfaces and callback registrations have retired;
            // this creating thread retains the exact parent until actual destruction succeeds.
            unsafe { DestroyWindow(hwnd) }
                .map_err(|cause| DesktopError::new("destroy_main_window", cause))?;
            self.window = None;
            self.retired_owner("window");
            return Ok(None);
        }
        if self.events.as_ref().is_some_and(|events| events.in_callback()) {
            return Ok(None);
        }
        self.events = None;
        self.readiness = None;
        #[cfg(feature = "native-composition")]
        {
            self.reused_environment = None;
        }
        self.native_storage = None;
        self.request = None;
        self.retired = true;
        Ok(Some(DesktopStartupObservation::MainRetired(self.identity())))
    }
}

impl Drop for MainActor {
    /// Retain all unresolved native references and their credit before invoking a subscriber.
    fn drop(&mut self) {
        if !self.retired {
            #[cfg(feature = "k1-native-qualification")]
            std::mem::forget(self.preview.take());
            std::mem::forget(self.request.take());
            std::mem::forget(self.window.take());
            std::mem::forget(self.presenter.take());
            std::mem::forget(self.controls.take());
            std::mem::forget(self.constructor.take());
            std::mem::forget(self.partial.take());
            std::mem::forget(self.windowed_focus.take());
            std::mem::forget(self.view.take());
            #[cfg(feature = "native-composition")]
            std::mem::forget(self.composition.take());
            #[cfg(feature = "native-composition")]
            std::mem::forget(self.reused_environment.take());
            std::mem::forget(self.panel_bridge.take());
            std::mem::forget(self.session.take());
            std::mem::forget(self.receivers.take());
            std::mem::forget(self.events.take());
            std::mem::forget(self.native_storage.take());
            tracing::error!(
                operation = "main_actor_unresolved_drop",
                "Retaining UI-affine main lifetime until process termination"
            );
        }
    }
}
