// SPDX-License-Identifier: AGPL-3.0-or-later
// Copyright (C) 2026 Artificial Sweetener and contributors
//! Install and retire one public panel binding on the original WebView apartment.

mod callback;
mod ledger;

use crate::{DesktopError, main_events::Events};
use ledger::{Action, Ledger, Next};
use std::rc::Rc;
use sugarsubstitute_contracts::execution::{MemoryClaim, MemoryLease};
use webview2_com::Microsoft::Web::WebView2::Win32::ICoreWebView2;

const PROTOCOL_SCRIPT: &str = include_str!("bridge_protocol.js");
const PROTOCOL_ADMISSION: &str = include_str!(concat!(
    env!("CARGO_MANIFEST_DIR"),
    "/../../../Sugar/integrations/contracts/BridgeAdmission.generated.json"
));
const BULK_SCRIPT: &str = include_str!("bridge_bulk.js");
const TRANSPORT_SCRIPT: &str = include_str!("bridge.js");
const SCRIPT_COUNT: usize = 3;

/// Compose the document-start scripts for one browser lifetime.
///
/// The protocol script consumes schema-generated message admission. The bulk script is a function expression
/// invoked with the endpoint's absolute reserved path, which it appends to the document's own
/// `location.origin`. Both install before the transport, which requires the policy and the bulk
/// channel helper. What the host serves reaches the page in its host description.
fn scripts(endpoint: &crate::main_bulk::Endpoint) -> Result<[String; SCRIPT_COUNT], DesktopError> {
    let path = serde_json::to_string(endpoint.path())
        .map_err(|cause| DesktopError::new("compose_panel_bridge", cause))?;
    let admission = serde_json::from_str::<serde_json::Value>(PROTOCOL_ADMISSION)
        .map_err(|cause| DesktopError::new("compose_panel_bridge", cause))?;
    Ok([
        format!("{}({admission});\n", PROTOCOL_SCRIPT.trim_end()),
        format!("{}({path});\n", BULK_SCRIPT.trim_end()),
        TRANSPORT_SCRIPT.to_owned(),
    ])
}

/// Own every setup callback, script identifier and registration until checked removal.
pub(in crate::main_actor) struct Bridge {
    core: ICoreWebView2,
    shared: Rc<callback::Shared>,
    ledger: Ledger,
    sources: [String; SCRIPT_COUNT],
    scripts: [Option<String>; SCRIPT_COUNT],
    _claim: MemoryClaim,
}

impl Bridge {
    /// Claim all callback/control storage before submitting a native registration.
    pub(in crate::main_actor) fn new(
        core: ICoreWebView2,
        events: Rc<Events>,
        lease: &MemoryLease,
        endpoint: &crate::main_bulk::Endpoint,
    ) -> Result<Self, DesktopError> {
        let claim = lease
            .claim(64 * 1024)
            .map_err(|cause| DesktopError::new("claim_panel_bridge", cause))?;
        Ok(Self {
            core,
            shared: callback::Shared::new(events)?,
            ledger: Ledger::new(SCRIPT_COUNT),
            sources: scripts(endpoint)?,
            scripts: std::array::from_fn(|_| None),
            _claim: claim,
        })
    }

    /// Borrow the browser this binding is installed on.
    pub(in crate::main_actor) const fn core(&self) -> &ICoreWebView2 {
        &self.core
    }

    /// Identify actual completed callbacks or the next nonblocking setup effect.
    pub(in crate::main_actor) fn needs_progress(&self) -> bool {
        self.shared.completed()
            || (!self.shared.waiting() && matches!(self.ledger.next(), Next::Effect(_)))
    }

    /// Complete installation before navigating the actual Comfy document.
    pub(in crate::main_actor) fn install_step(&mut self) -> Result<bool, DesktopError> {
        self.complete_callback()?;
        match self.ledger.next() {
            Next::Effect(action @ (Action::AddBinding | Action::AddScript(_))) => {
                self.submit(action)?;
                Ok(false)
            }
            Next::Await => Ok(false),
            Next::Ready => Ok(true),
            _ => Err(DesktopError::message(
                "install_panel_bridge",
                "registration is not installable",
            )),
        }
    }

    /// Fence setup and remove every known script before its binding; wait for actual callbacks.
    pub(in crate::main_actor) fn retire_step(&mut self) -> Result<bool, DesktopError> {
        self.ledger.close();
        self.complete_callback()?;
        match self.ledger.next() {
            Next::Effect(action @ (Action::RemoveScript(_) | Action::RemoveBinding)) => {
                self.submit(action)?;
                Ok(false)
            }
            Next::Await => Ok(false),
            Next::Retired => Ok(true),
            Next::Uncertain => Err(DesktopError::message(
                "retire_panel_bridge",
                "script registration remains uncertain",
            )),
            _ => Err(DesktopError::message("retire_panel_bridge", "registration cannot retire")),
        }
    }

    /// Transfer one callback result into its matching ledger transition.
    fn complete_callback(&mut self) -> Result<(), DesktopError> {
        let Some((action, result)) = self.shared.take() else { return Ok(()) };
        let success = result.is_ok();
        if !self.ledger.complete(action, success) {
            return Err(DesktopError::message(
                "complete_panel_bridge",
                "callback is stale or foreign",
            ));
        }
        let identifier = result?;
        match action {
            Action::AddScript(index) => self.scripts[index] = identifier,
            Action::RemoveScript(index) => self.scripts[index] = None,
            Action::AddBinding | Action::RemoveBinding => {}
        }
        Ok(())
    }

    /// Submit one fixed CDP operation after recording its potential native effect.
    fn submit(&mut self, action: Action) -> Result<(), DesktopError> {
        let (method, parameters) = match action {
            Action::AddBinding => (
                "Runtime.addBinding",
                serde_json::json!({"name": crate::main_panel_ingress::BINDING_NAME}),
            ),
            Action::AddScript(index) => (
                "Page.addScriptToEvaluateOnNewDocument",
                serde_json::json!({"source": self.sources[index]}),
            ),
            Action::RemoveScript(index) => (
                "Page.removeScriptToEvaluateOnNewDocument",
                serde_json::json!({"identifier": self.scripts[index].as_deref().ok_or_else(|| DesktopError::message("retire_panel_bridge", "script identifier absent"))?}),
            ),
            Action::RemoveBinding => (
                "Runtime.removeBinding",
                serde_json::json!({"name": crate::main_panel_ingress::BINDING_NAME}),
            ),
        };
        let parameters = serde_json::to_string(&parameters)
            .map_err(|cause| DesktopError::new("encode_panel_bridge", cause))?;
        if !self.ledger.begin(action) {
            return Err(DesktopError::message("submit_panel_bridge", "effect is out of order"));
        }
        let submitted = callback::submit(&self.core, &self.shared, action, method, &parameters);
        // A refused effect completes as failed now; no callback will ever report it.
        if submitted.is_err() && !self.shared.waiting() && !self.shared.completed() {
            self.ledger.complete(action, false);
        }
        submitted
    }
}

#[cfg(test)]
#[path = "bridge_tests.rs"]
mod tests;
