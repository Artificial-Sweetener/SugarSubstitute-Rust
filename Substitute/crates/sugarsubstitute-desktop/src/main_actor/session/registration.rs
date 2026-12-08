// SPDX-License-Identifier: AGPL-3.0-or-later
// Copyright (C) 2026 Artificial Sweetener and contributors
//! Retain one asynchronous document-start script obligation through actual native completion.
use super::queue;
use crate::{DesktopError, main_events::Events};
use std::{cell::RefCell, rc::Rc};
use sugarsubstitute_contracts::execution::{MemoryClaim, MemoryLease};
use webview2_com::Microsoft::Web::WebView2::Win32::*;
use windows::core::{HRESULT, HSTRING, PCWSTR, implement};
struct State {
    pending: bool,
    completed: bool,
    identifier: String,
    failure: Option<DesktopError>,
}
pub(super) struct Registration {
    state: Rc<Shared>,
    script: Option<String>,
    submitted: bool,
}
struct Shared {
    state: RefCell<State>,
    events: Rc<Events>,
    _memory: MemoryClaim,
}
impl Registration {
    pub(super) fn new(events: Rc<Events>, memory: &MemoryLease) -> Result<Self, DesktopError> {
        let claim =
            memory.claim(4096).map_err(|cause| DesktopError::new("claim_session_script", cause))?;
        let mut identifier = String::new();
        identifier
            .try_reserve_exact(128)
            .map_err(|cause| DesktopError::new("allocate_session_script", cause))?;
        Ok(Self {
            state: Rc::new(Shared {
                state: RefCell::new(State {
                    pending: false,
                    completed: false,
                    identifier,
                    failure: None,
                }),
                events,
                _memory: claim,
            }),
            script: None,
            submitted: false,
        })
    }
    pub(super) fn submit(
        &mut self,
        core: &ICoreWebView2,
        source: &str,
    ) -> Result<(), DesktopError> {
        self.submit_with(source, |source, handler| {
            // SAFETY: UI-affine core/source/handler stay live; pending custody is recorded before submission.
            unsafe { core.AddScriptToExecuteOnDocumentCreated(source, handler) }
        })
    }
    /// Record pending custody, then hand the completion handler to `add`.
    /// A refused submission never invokes its handler, so nothing stays pending after it.
    fn submit_with(
        &mut self,
        source: &str,
        add: impl FnOnce(
            &HSTRING,
            &ICoreWebView2AddScriptToExecuteOnDocumentCreatedCompletedHandler,
        ) -> windows::core::Result<()>,
    ) -> Result<(), DesktopError> {
        if self.submitted || self.state.events.in_callback() || source.len() > 64 * 1024 {
            return Err(DesktopError::message(
                "install_session_script",
                "script admission refused",
            ));
        }
        self.submitted = true;
        self.state.state.borrow_mut().pending = true;
        let handler: ICoreWebView2AddScriptToExecuteOnDocumentCreatedCompletedHandler =
            Completed { shared: self.state.clone() }.into();
        if let Err(cause) = add(&HSTRING::from(source), &handler) {
            self.state.state.borrow_mut().pending = false;
            return Err(DesktopError::new("install_session_script", cause));
        }
        Ok(())
    }
    pub(super) fn submitted(&self) -> bool {
        self.submitted
    }
    pub(super) fn pending(&self) -> bool {
        self.state.state.borrow().pending
    }
    pub(super) fn completed(&self) -> bool {
        self.state.state.borrow().completed
    }
    pub(super) fn observe(&mut self) -> Result<bool, DesktopError> {
        let mut state = self.state.state.borrow_mut();
        if !state.completed {
            return Ok(self.script.is_some());
        }
        state.completed = false;
        if !state.identifier.is_empty() {
            self.script = Some(std::mem::take(&mut state.identifier));
        }
        if let Some(cause) = state.failure.take() {
            return Err(cause);
        }
        if self.script.is_none() {
            return Err(DesktopError::message(
                "complete_session_script",
                "native script identifier missing",
            ));
        }
        Ok(true)
    }
    pub(super) fn retire(&mut self, core: &ICoreWebView2) -> Result<bool, DesktopError> {
        self.retire_with(|script| {
            // SAFETY: This exact observed native identifier belongs to the retained creating-thread core.
            unsafe { core.RemoveScriptToExecuteOnDocumentCreated(script) }
        })
    }
    /// Remove the known script once its completion has settled. A registration whose
    /// identifier is unknown, as when the browser process died before it completed, has
    /// nothing removable: its script ends with the controller, which retires after this bridge.
    fn retire_with(
        &mut self,
        remove: impl FnOnce(&HSTRING) -> windows::core::Result<()>,
    ) -> Result<bool, DesktopError> {
        if self.pending() {
            return Ok(false);
        }
        self.observe()?;
        if let Some(script) = &self.script {
            remove(&HSTRING::from(script))
                .map_err(|cause| DesktopError::new("remove_session_script", cause))?;
            self.script = None;
        }
        Ok(Rc::strong_count(&self.state) == 1)
    }
}
#[implement(ICoreWebView2AddScriptToExecuteOnDocumentCreatedCompletedHandler)]
struct Completed {
    shared: Rc<Shared>,
}
impl ICoreWebView2AddScriptToExecuteOnDocumentCreatedCompletedHandler_Impl for Completed_Impl {
    fn Invoke(&self, code: HRESULT, result: &PCWSTR) -> windows::core::Result<()> {
        let _callback = self.shared.events.callback();
        let mut state = self.shared.state.borrow_mut();
        if !state.pending || state.completed {
            DesktopError::retain_first(
                &mut state.failure,
                DesktopError::message(
                    "complete_session_script",
                    "duplicate or foreign native callback",
                ),
            );
        } else {
            if !result.is_null() {
                let copied = queue::copy(&mut state.identifier, 128, |index| {
                    // SAFETY: This callback owns the borrowed NUL-terminated native result until return.
                    unsafe { result.as_ptr().add(index).read() }
                });
                if let Err(cause) = copied {
                    DesktopError::retain_first(&mut state.failure, cause);
                }
            }
            if let Err(cause) = code.ok() {
                DesktopError::retain_first(
                    &mut state.failure,
                    DesktopError::new("complete_session_script", cause),
                );
            } else if result.is_null() {
                DesktopError::retain_first(
                    &mut state.failure,
                    DesktopError::message("complete_session_script", "null native identifier"),
                );
            }
        }
        state.pending = false;
        state.completed = true;
        drop(state);
        self.shared.events.wake();
        Ok(())
    }
}
#[cfg(test)]
mod tests;
