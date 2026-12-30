// SPDX-License-Identifier: AGPL-3.0-or-later
// Copyright (C) 2026 Artificial Sweetener and contributors
//! Guard actual top navigation, route browser downloads through their retained owner, and keep
//! new windows out of the embedded browser.

use super::page_requests::{answer_permission, clear_saved_clipboard_refusal, hide_inspection};
use super::*;
use crate::main_navigation::TopNavigation;
use std::cell::Cell;
use sugarsubstitute_contracts::configuration::LoopbackOrigin;
#[cfg(feature = "k1-native-qualification")]
use webview2_com::ContentLoadingEventHandler;
use webview2_com::{
    ContextMenuRequestedEventHandler, DownloadStartingEventHandler,
    NavigationCompletedEventHandler, NavigationStartingEventHandler,
    NewWindowRequestedEventHandler, PermissionRequestedEventHandler, ProcessFailedEventHandler,
};

const EVENT_COUNT: usize = if cfg!(feature = "k1-native-qualification") { 8 } else { 7 };

struct State {
    origin: LoopbackOrigin,
    active: Cell<bool>,
    revealed: Cell<bool>,
    reload_requested: Cell<bool>,
    reload_after_reveal: Cell<bool>,
    navigation: Cell<Option<u64>>,
    #[cfg(feature = "k1-native-qualification")]
    content: Cell<Option<(u64, bool)>>,
    #[cfg(feature = "k1-native-qualification")]
    completed: Cell<Option<u64>>,
    #[cfg(feature = "k1-native-qualification")]
    content_failure: Cell<Option<i32>>,
}
/// What the browser does with one top navigation.
#[derive(Clone, Copy, Debug, Eq, PartialEq)]
enum Passage {
    Proceed,
    Stay,
    /// The page stays and the application is asked to load it again.
    Reload,
    /// The page stays and its link goes to the person's browser.
    OpenLink,
}
impl State {
    /// Read and decide one top navigation. An address too long to be ComfyUI's leads elsewhere,
    /// and no browser is asked to open it.
    fn admit(
        &self,
        text: &mut String,
        address: &NativeString,
        id: u64,
    ) -> Result<Passage, DesktopError> {
        let read = crate::main_events::copy_utf16(text, |index| {
            // SAFETY: Successful native getter supplies valid NUL-terminated storage.
            unsafe { address.0.as_ptr().add(index).read() }
        });
        match read {
            Ok(()) => self.decide(text, id),
            Err(cause) if self.revealed.get() => {
                tracing::warn!(operation = "native_navigation_input", %cause,
                    "The page tried to leave for an address that cannot be read");
                Ok(Passage::Stay)
            }
            Err(cause) => Err(cause),
        }
    }
    /// Apply one top navigation's decision. A reload asked for before the page is shown waits
    /// for the reveal.
    fn decide(&self, url: &str, id: u64) -> Result<Passage, DesktopError> {
        let (active, current) = (self.active.get(), self.navigation.get());
        match crate::main_navigation::top_navigation(
            self.origin,
            url,
            id,
            current,
            active,
            self.revealed.get(),
        ) {
            TopNavigation::Admit => {
                if active {
                    self.navigation.set(Some(id));
                }
                Ok(Passage::Proceed)
            }
            TopNavigation::Reload if self.reload_requested.replace(true) => Ok(Passage::Stay),
            TopNavigation::Reload => Ok(Passage::Reload),
            TopNavigation::ReloadAfterReveal => {
                self.reload_after_reveal.set(true);
                Ok(Passage::Stay)
            }
            TopNavigation::Leave => Ok(Passage::OpenLink),
            TopNavigation::Refuse => Err(DesktopError::message(
                "native_navigation_input",
                "unadmitted native navigation",
            )),
        }
    }
}
/// Queue one link of the page for the person's browser.
fn record_link(events: &Events, link: &NativeString) {
    events.record(Kind::OpenLink, |text| {
        crate::main_events::copy_utf16(text, |index| {
            // SAFETY: Successful native getter supplies valid NUL-terminated storage.
            unsafe { link.0.as_ptr().add(index).read() }
        })
    });
}
pub(super) struct Navigation {
    tokens: [Option<i64>; EVENT_COUNT],
    uncertain: bool,
    installed: usize,
    state: Rc<State>,
}
impl Navigation {
    pub(super) fn new(origin: LoopbackOrigin) -> Self {
        Self {
            tokens: [None; EVENT_COUNT],
            uncertain: false,
            installed: 0,
            state: Rc::new(State {
                origin,
                active: Cell::new(false),
                revealed: Cell::new(false),
                reload_requested: Cell::new(false),
                reload_after_reveal: Cell::new(false),
                navigation: Cell::new(None),
                #[cfg(feature = "k1-native-qualification")]
                content: Cell::new(None),
                #[cfg(feature = "k1-native-qualification")]
                completed: Cell::new(None),
                #[cfg(feature = "k1-native-qualification")]
                content_failure: Cell::new(None),
            }),
        }
    }
    pub(super) fn begin(&self) -> Result<(), DesktopError> {
        if self.installed != self.tokens.len() || self.uncertain || self.state.active.get() {
            return Err(DesktopError::message(
                "begin_native_navigation",
                "navigation receivers are not current",
            ));
        }
        self.state.active.set(true);
        Ok(())
    }
    pub(super) fn revealed(&self) {
        self.state.revealed.set(true);
    }
    /// Take a reload the page asked for before it was shown, once it is shown. It coalesces
    /// with any later reload of the same page.
    pub(super) fn take_reload_after_reveal(&self) -> bool {
        self.state.revealed.get()
            && self.state.reload_after_reveal.replace(false)
            && !self.state.reload_requested.replace(true)
    }
    pub(super) fn install(
        &mut self,
        core: &ICoreWebView2,
        events: &Rc<Events>,
        downloads: &Rc<super::downloads::Owner>,
    ) -> Result<bool, DesktopError> {
        if self.installed == self.tokens.len() {
            return Ok(true);
        }
        let captured = events.clone();
        let state = self.state.clone();
        let downloads = downloads.clone();
        let mut token = 0;
        // SAFETY: Each callback retains only UI-affine metadata/storage; install token is
        // captured before status interpretation, and native getters precede queue borrowing.
        let result = unsafe {
            match self.installed {
                0 => core.add_NavigationStarting(
                    &NavigationStartingEventHandler::create(Box::new(move |_, args| {
                        let _callback = captured.callback();
                        let mut pointer = PWSTR::null();
                        let mut id = 0;
                        let mut passage = Passage::Stay;
                        if let Some(args) = args {
                            let status = args.Uri(&mut pointer);
                            let returned = NativeString(pointer);
                            let result = status.and_then(|()| args.NavigationId(&mut id));
                            if let Err(cause) = result {
                                captured.fail(DesktopError::new("native_navigation_input", cause));
                            } else if returned.0.is_null() {
                                captured.fail(DesktopError::new(
                                    "native_navigation_input",
                                    windows::core::Error::from(E_POINTER),
                                ));
                            } else {
                                captured.record(Kind::NavigationStarting, |text| {
                                    passage = state.admit(text, &returned, id)?;
                                    text.clear();
                                    Ok(())
                                });
                                match passage {
                                    Passage::Proceed | Passage::Stay => {}
                                    Passage::Reload => {
                                        captured.record(Kind::ReloadRequested, |_| Ok(()));
                                    }
                                    Passage::OpenLink => record_link(&captured, &returned),
                                }
                            }
                            if let Err(cause) = args.SetCancel(passage != Passage::Proceed) {
                                captured.fail(DesktopError::new("cancel_native_navigation", cause));
                            }
                        } else {
                            captured.fail(DesktopError::new(
                                "native_navigation_input",
                                windows::core::Error::from(E_POINTER),
                            ));
                        }
                        Ok(())
                    })),
                    &mut token,
                ),
                1 => core.add_NavigationCompleted(
                    &NavigationCompletedEventHandler::create(Box::new(move |_, args| {
                        let _callback = captured.callback();
                        if let Some(args) = args {
                            let mut id = 0;
                            let mut success = windows::core::BOOL::default();
                            let result = args
                                .NavigationId(&mut id)
                                .and_then(|()| args.IsSuccess(&mut success));
                            if let Err(cause) = result {
                                captured
                                    .fail(DesktopError::new("native_navigation_completion", cause));
                            } else if state.active.get() && state.navigation.get() == Some(id) {
                                #[cfg(feature = "k1-native-qualification")]
                                state.completed.set(success.as_bool().then_some(id));
                                captured.record(
                                    Kind::Navigation { succeeded: success.as_bool() },
                                    |_| Ok(()),
                                );
                            }
                        } else {
                            captured.fail(DesktopError::new(
                                "native_navigation_completion",
                                windows::core::Error::from(E_POINTER),
                            ));
                        }
                        Ok(())
                    })),
                    &mut token,
                ),
                2 => core.add_ProcessFailed(
                    &ProcessFailedEventHandler::create(Box::new(move |_, args| {
                        let _callback = captured.callback();
                        if let Err(cause) = super::processes::observe(&captured, args.as_ref()) {
                            captured.fail(DesktopError::new("native_browser_failure", cause));
                        }
                        Ok(())
                    })),
                    &mut token,
                ),
                // A clipboard read the person asked for on the application's own page is allowed,
                // so the prompt menu's Paste works; every other permission stays denied. No answer
                // is saved in the profile, and a refusal an older build saved is cleared first.
                3 => {
                    clear_saved_clipboard_refusal(core, state.origin);
                    core.add_PermissionRequested(
                        &PermissionRequestedEventHandler::create(Box::new(move |_, args| {
                            let _callback = captured.callback();
                            let result = match args {
                                Some(args) => answer_permission(&args, state.origin),
                                None => Err(windows::core::Error::from(E_POINTER)),
                            };
                            if let Err(cause) = result {
                                captured.fail(DesktopError::new(
                                    "deny_unowned_device_permission",
                                    cause,
                                ));
                            }
                            Ok(())
                        })),
                        &mut token,
                    )
                }
                4 => core.cast::<ICoreWebView2_4>().and_then(|core| {
                    core.add_DownloadStarting(
                        &DownloadStartingEventHandler::create(Box::new(move |sender, args| {
                            let _callback = captured.callback();
                            if let Err(cause) = downloads.starting(
                                sender.as_ref(),
                                args.as_ref(),
                                state.revealed.get(),
                                &captured,
                            ) {
                                captured.fail(cause);
                            }
                            Ok(())
                        })),
                        &mut token,
                    )
                }),
                // A new window never opens inside the app; its link is queued for the browser,
                // which the evidence owner asks the shell to open between callbacks.
                5 => core.add_NewWindowRequested(
                    &NewWindowRequestedEventHandler::create(Box::new(move |_, args| {
                        let _callback = captured.callback();
                        let Some(args) = args else {
                            captured.fail(DesktopError::new(
                                "native_new_window_input",
                                windows::core::Error::from(E_POINTER),
                            ));
                            return Ok(());
                        };
                        if let Err(cause) =
                            args.SetHandled(!crate::windows_open_link::EMBEDDED_WINDOWS)
                        {
                            captured.fail(DesktopError::new("cancel_native_new_window", cause));
                            return Ok(());
                        }
                        let mut pointer = PWSTR::null();
                        let status = args.Uri(&mut pointer);
                        let returned = NativeString(pointer);
                        match status {
                            Ok(()) if !returned.0.is_null() => record_link(&captured, &returned),
                            Ok(()) => tracing::warn!(
                                operation = "native_new_window_input",
                                "A new-window request named no link"
                            ),
                            Err(cause) => tracing::warn!(operation = "native_new_window_input",
                                %cause, "A new-window request's link could not be read"),
                        }
                        Ok(())
                    })),
                    &mut token,
                ),
                // The browser's own menu keeps its editing rows but never offers page inspection.
                6 => core.cast::<ICoreWebView2_11>().and_then(|core| {
                    core.add_ContextMenuRequested(
                        &ContextMenuRequestedEventHandler::create(Box::new(move |_, args| {
                            let _callback = captured.callback();
                            let result = match args {
                                Some(args) => {
                                    args.MenuItems().and_then(|items| hide_inspection(&items))
                                }
                                None => Err(windows::core::Error::from(E_POINTER)),
                            };
                            if let Err(cause) = result {
                                tracing::warn!(operation = "browser_context_menu", %cause,
                                    "The browser menu could not be trimmed");
                            }
                            Ok(())
                        })),
                        &mut token,
                    )
                }),
                #[cfg(feature = "k1-native-qualification")]
                7 => core.add_ContentLoading(
                    &ContentLoadingEventHandler::create(Box::new(move |_, args| {
                        let _callback = captured.callback();
                        let mut id = 0;
                        let mut error_page = windows::core::BOOL::default();
                        let observed = match args {
                            Some(args) => args
                                .NavigationId(&mut id)
                                .and_then(|()| args.IsErrorPage(&mut error_page)),
                            None => Err(windows::core::Error::from(E_POINTER)),
                        };
                        match observed {
                            Ok(()) if state.active.get() && state.navigation.get() == Some(id) => {
                                state.content.set(Some((id, error_page.as_bool())))
                            }
                            Ok(()) => {}
                            Err(cause) if state.content_failure.get().is_none() => {
                                state.content_failure.set(Some(cause.code().0))
                            }
                            Err(_) => {}
                        }
                        Ok(())
                    })),
                    &mut token,
                ),
                _ => {
                    return Err(DesktopError::message(
                        "install_main_browser_events",
                        "invalid event index",
                    ));
                }
            }
        };
        if result.is_ok() || token != 0 {
            self.tokens[self.installed] = Some(token);
        } else {
            self.uncertain = true;
        }
        result.map_err(|cause| DesktopError::new("install_main_browser_events", cause))?;
        self.installed += 1;
        Ok(false)
    }

    /// Bind qualification to actual current top content, never an outgoing document capture.
    #[cfg(feature = "k1-native-qualification")]
    pub(super) fn preview_navigation(&self) -> Result<u64, DesktopError> {
        if let Some(status) = self.state.content_failure.get() {
            return Err(DesktopError::new(
                "observe_preview_content",
                windows::core::Error::from(windows::core::HRESULT(status)),
            ));
        }
        match self.state.content.get() {
            Some((id, false))
                if self.state.active.get()
                    && self.state.navigation.get() == Some(id)
                    && self.state.completed.get() == Some(id) =>
            {
                Ok(id)
            }
            _ => Err(DesktopError::message(
                "observe_preview_content",
                "current native content is not eligible",
            )),
        }
    }
    pub(super) fn retire_step(&mut self, core: &ICoreWebView2) -> Result<bool, DesktopError> {
        if self.uncertain {
            return Ok(false);
        }
        let Some(index) = self.tokens.iter().rposition(Option::is_some) else {
            return Ok(true);
        };
        let token = self.tokens[index].ok_or_else(|| {
            DesktopError::message("remove_main_browser_events", "missing event token")
        })?;
        // SAFETY: Every exact token belongs to this retained native core and current UI thread.
        unsafe {
            match index {
                0 => core.remove_NavigationStarting(token),
                1 => core.remove_NavigationCompleted(token),
                2 => core.remove_ProcessFailed(token),
                3 => core.remove_PermissionRequested(token),
                4 => core
                    .cast::<ICoreWebView2_4>()
                    .and_then(|core| core.remove_DownloadStarting(token)),
                5 => core.remove_NewWindowRequested(token),
                6 => core
                    .cast::<ICoreWebView2_11>()
                    .and_then(|core| core.remove_ContextMenuRequested(token)),
                #[cfg(feature = "k1-native-qualification")]
                7 => core.remove_ContentLoading(token),
                _ => {
                    return Err(DesktopError::message(
                        "remove_main_browser_events",
                        "invalid token index",
                    ));
                }
            }
        }
        .map_err(|cause| DesktopError::new("remove_main_browser_events", cause))?;
        self.tokens[index] = None;
        Ok(false)
    }
}
