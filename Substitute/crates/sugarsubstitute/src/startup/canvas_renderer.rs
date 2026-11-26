// SPDX-License-Identifier: AGPL-3.0-or-later
// Copyright (C) 2026 Artificial Sweetener and contributors
//! Hear the embedded page's canvas device preference and tell it what the canvas offers.
//!
//! The page keeps the person's choice and states it as its channel opens; the canvas owner
//! decides what that means. This link returns each control-lane credit, hands the stated
//! preference on, and sends the page the device state whenever a watching page has not seen it.

use std::{collections::VecDeque, error::Error};
use sugarsubstitute_contracts::{
    execution::{MemoryClaim, MemoryLease},
    host_canvas_renderer::{
        CanvasRendererChoice, CanvasRendererClientMessage, CanvasRendererHostMessage,
        MAX_CANVAS_RENDERER_CHOICES, MAX_CANVAS_RENDERER_NAME, SOFTWARE_RENDERER,
    },
    startup::MainIdentity,
};
use sugarsubstitute_desktop::{CanvasRendererCommand, DesktopStartupCommand, PanelIngressReceipt};

/// What the canvas draws with and what it could draw with, as its owner reports it.
#[derive(Clone, Debug, Eq, PartialEq)]
pub(super) struct RendererStatus {
    /// The device value in use: [`SOFTWARE_RENDERER`] or an adapter key.
    pub(super) active: String,
    /// Why software drawing replaced the device asked for; empty when it did not.
    pub(super) fallback: &'static str,
    /// Every adapter the canvas can draw on, as its key and its driver's name.
    pub(super) adapters: Vec<(String, String)>,
}

/// The current page navigation and the host-direction work it is owed.
#[derive(Default)]
pub(super) struct RendererPage {
    page: Option<(MainIdentity, MemoryLease)>,
    watching: bool,
    revision: u64,
    sent: Option<RendererStatus>,
    receipts: VecDeque<PanelIngressReceipt>,
    state: Option<CanvasRendererCommand>,
}

impl RendererPage {
    /// Consume one page message; returns the preference it states, if any.
    ///
    /// # Errors
    /// Rejects an allocation too small for the control-lane receipt.
    pub(super) fn observe(
        &mut self,
        identity: MainIdentity,
        message: CanvasRendererClientMessage,
        lease: MemoryLease,
        claim: MemoryClaim,
    ) -> Result<Option<String>, Box<dyn Error>> {
        // Consuming the message returns its control-lane credit to the page.
        self.receipts.push_back(PanelIngressReceipt::control(identity, claim)?);
        if self.page.as_ref().is_none_or(|(current, _)| *current != identity) {
            self.watching = false;
            self.sent = None;
            self.state = None;
        }
        self.page = Some((identity, lease));
        Ok(match message {
            CanvasRendererClientMessage::Watch { .. } => {
                // Every watch is answered, so a repeated one is owed the state again.
                self.watching = true;
                self.sent = None;
                None
            }
            CanvasRendererClientMessage::Preference { value, .. } => Some(value),
        })
    }

    /// Whether the current page asked what the canvas offers.
    pub(super) const fn watching(&self) -> bool {
        self.watching
    }

    /// Forget a page whose navigation retired; its pending work can no longer be delivered.
    pub(super) fn retire(&mut self, identity: MainIdentity) {
        if self.page.as_ref().is_some_and(|(current, _)| *current == identity) {
            *self = Self { revision: self.revision, ..Self::default() };
        }
    }

    /// Queue `status` for a watching page that has not been sent it.
    ///
    /// # Errors
    /// Rejects state storage the page's lease cannot fund, or an unencodable state.
    pub(super) fn present(&mut self, status: &RendererStatus) -> Result<(), Box<dyn Error>> {
        let Some((identity, lease)) = &self.page else {
            return Ok(());
        };
        if !self.watching || self.sent.as_ref() == Some(status) {
            return Ok(());
        }
        let software =
            CanvasRendererChoice { value: SOFTWARE_RENDERER.to_owned(), name: String::new() };
        let adapters =
            status.adapters.iter().take(MAX_CANVAS_RENDERER_CHOICES - 1).map(|(value, name)| {
                CanvasRendererChoice { value: value.clone(), name: bounded(name) }
            });
        self.revision += 1;
        let message = CanvasRendererHostMessage::State {
            revision: self.revision,
            active: status.active.clone(),
            fallback: status.fallback.to_owned(),
            choices: std::iter::once(software).chain(adapters).collect(),
        };
        self.state = Some(CanvasRendererCommand::new(*identity, &message, lease)?);
        self.sent = Some(status.clone());
        Ok(())
    }

    /// Move the next owed host-direction command: receipts first, then the newest state.
    pub(super) fn take_command(&mut self) -> Option<DesktopStartupCommand> {
        if let Some(receipt) = self.receipts.pop_front() {
            return Some(DesktopStartupCommand::CompletePanelIngress(receipt));
        }
        self.state.take().map(DesktopStartupCommand::SendCanvasRenderer)
    }
}

/// A driver's adapter name cut to what the shared schema carries, counted as the page counts it.
fn bounded(name: &str) -> String {
    let mut units = 0;
    name.chars()
        .take_while(|character| {
            units += character.len_utf16();
            units <= MAX_CANVAS_RENDERER_NAME
        })
        .collect()
}

#[cfg(test)]
mod tests;
