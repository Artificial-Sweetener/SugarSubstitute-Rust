// SPDX-License-Identifier: AGPL-3.0-or-later
// Copyright (C) 2026 Artificial Sweetener and contributors
//! Hear which device the person chose for the host's canvas, and tell the embedded SugarCubes
//! page what the host offers and is drawing with (`sugarcubes.canvas-renderer` v1).
//!
//! The page keeps the choice. It sends `preference` once the host description lists the
//! protocol, before it first uses the canvas, and again when the choice changes; it sends
//! `watch` to learn the host's devices. The host answers every watch with a state and sends a
//! new one, with a higher revision, whenever it changes. Decoding validates shape and bounds
//! only; which device draws is the host's decision.

use crate::panel::{PanelError, PanelSession};
use std::{error::Error, fmt};

mod wire;

#[cfg(test)]
mod tests;

/// Maximum encoded canvas renderer message admitted or produced, in UTF-8 bytes.
pub const MAX_CANVAS_RENDERER_MESSAGE_BYTES: usize = 16 * 1024;
/// Largest revision the page's number type carries exactly.
pub const MAX_CANVAS_RENDERER_REVISION: u64 = 9_007_199_254_740_991;
/// Most devices one state lists: software drawing and every adapter a discovery can report.
pub const MAX_CANVAS_RENDERER_CHOICES: usize = 33;
/// Longest device value or fallback reason, in UTF-16 code units.
pub const MAX_CANVAS_RENDERER_VALUE: usize = 64;
/// Longest device name shown to the person, in UTF-16 code units.
pub const MAX_CANVAS_RENDERER_NAME: usize = 128;
/// The preference value that leaves the device to the host.
pub const HOST_CHOSEN_RENDERER: &str = "default";
/// The device value of software drawing.
pub const SOFTWARE_RENDERER: &str = "cpu";
const PROTOCOL: &str = "sugarcubes.canvas-renderer";
const VERSION: u64 = 1;

/// One device the host can draw the canvas on.
#[derive(Clone, Debug, Eq, PartialEq)]
pub struct CanvasRendererChoice {
    /// The value a preference names this device by: [`SOFTWARE_RENDERER`] or an adapter key.
    pub value: String,
    /// The adapter's name as its driver reports it; empty for software drawing.
    pub name: String,
}

/// One host-direction canvas renderer message.
#[derive(Clone, Debug, Eq, PartialEq)]
pub enum CanvasRendererHostMessage {
    /// What the host offers and draws with as of `revision`, which grows with every change.
    State {
        /// Zero until the first change; at most [`MAX_CANVAS_RENDERER_REVISION`].
        revision: u64,
        /// The value of the device the canvas is drawing with now.
        active: String,
        /// The host's reason for drawing in software instead of the device asked for, or empty.
        fallback: String,
        /// Software drawing and every adapter the host can draw on.
        choices: Vec<CanvasRendererChoice>,
    },
}

impl CanvasRendererHostMessage {
    /// Encode this message addressed to `session`.
    ///
    /// # Errors
    /// Rejects a revision, text or list beyond its bound, generated-contract drift, encoding
    /// failure or an exceeded byte bound.
    pub fn encode(&self, session: &PanelSession) -> Result<Vec<u8>, CanvasRendererError> {
        let value = wire::encode(self, session.as_str());
        if !value.valid() {
            return Err(CanvasRendererError::Invalid);
        }
        let encoded = serde_json::to_vec(&value).map_err(CanvasRendererError::Malformed)?;
        if encoded.len() > MAX_CANVAS_RENDERER_MESSAGE_BYTES {
            return Err(CanvasRendererError::TooLarge);
        }
        Ok(encoded)
    }
}

/// One page-direction canvas renderer message.
#[derive(Clone, Debug, Eq, PartialEq)]
pub enum CanvasRendererClientMessage {
    /// The page shows the device choice and asks what the host offers.
    Watch {
        /// The current panel navigation.
        session: PanelSession,
    },
    /// The person's stored choice, at load and when it changes.
    Preference {
        /// The current panel navigation.
        session: PanelSession,
        /// [`HOST_CHOSEN_RENDERER`], [`SOFTWARE_RENDERER`] or the value of a listed adapter.
        /// The text is bounded but otherwise unvalidated: the host's device owner interprets it.
        value: String,
    },
}

impl CanvasRendererClientMessage {
    /// Borrow the identifier addressed by this message.
    pub fn session(&self) -> &PanelSession {
        match self {
            Self::Watch { session } | Self::Preference { session, .. } => session,
        }
    }

    /// Decode one page-direction message without authorizing its sender.
    ///
    /// # Errors
    /// Rejects oversized, malformed, extended or out-of-bounds messages and foreign protocols.
    pub fn decode(bytes: &[u8]) -> Result<Self, CanvasRendererError> {
        if bytes.len() > MAX_CANVAS_RENDERER_MESSAGE_BYTES {
            return Err(CanvasRendererError::TooLarge);
        }
        let message: wire::CanvasRendererClientMessage =
            serde_json::from_slice(bytes).map_err(CanvasRendererError::Malformed)?;
        if !message.valid() {
            return Err(CanvasRendererError::Invalid);
        }
        wire::decode(message)
    }
}

/// Identify a bounded wire failure while retaining actual JSON errors as causes.
#[derive(Debug)]
pub enum CanvasRendererError {
    /// The message exceeded its fixed byte bound.
    TooLarge,
    /// JSON does not match a closed message shape.
    Malformed(serde_json::Error),
    /// A field violates the shared schema.
    Invalid,
    /// The addressed panel session is invalid.
    Session(PanelError),
}

impl fmt::Display for CanvasRendererError {
    fn fmt(&self, formatter: &mut fmt::Formatter<'_>) -> fmt::Result {
        formatter.write_str(match self {
            Self::TooLarge => "Canvas renderer message exceeds its byte bound",
            Self::Malformed(_) => "Canvas renderer message is malformed",
            Self::Invalid => "Canvas renderer message violates its schema",
            Self::Session(_) => "Canvas renderer message names an invalid session",
        })
    }
}

impl Error for CanvasRendererError {
    fn source(&self) -> Option<&(dyn Error + 'static)> {
        match self {
            Self::Malformed(cause) => Some(cause),
            Self::Session(cause) => Some(cause),
            Self::TooLarge | Self::Invalid => None,
        }
    }
}
