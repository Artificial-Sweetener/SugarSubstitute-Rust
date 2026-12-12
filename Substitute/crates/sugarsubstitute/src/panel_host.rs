// SPDX-License-Identifier: AGPL-3.0-or-later
// Copyright (C) 2026 Artificial Sweetener and contributors
//! Decide what SugarSubstitute serves and declares to the embedded SugarCubes page, and the
//! presentation it configures.
//!
//! The production panel owner answers every page `ready` from these decisions, and the host
//! conformance proof composes its answers from the same functions, so the recorded host profile
//! cannot drift from what ships. Nothing here reads native state: the browser's hosting and the
//! operating-system accent are facts the caller already observed.

use sugarsubstitute_contracts::{
    appearance::AccentColor,
    host::{HostCapability, HostDescription, HostProtocol},
    panel::{PanelError, PanelPresentation, PanelStyle},
};
use sugarsubstitute_desktop::MainHosting;

/// The protocols this host answers on every main browser's panel channel.
///
/// The page's memory budget arrives as `sugarcubes.memory` allowances, so the protocol is
/// always declared; the host never reports a budget any other way. The startup host answers
/// `sugarcubes.updates` and `sugarcubes.release-notes` for every navigation, so they are
/// declared too. Updates is declared at version 1 so every released SugarCubes page finds it;
/// [`HostCapability::NAMED_UPDATES`] tells a newer page that version 2 is answered as well.
/// The desktop tells every page how the ComfyUI it talks to stands (`sugarcubes.backend`).
/// It tells every page whether it has its own report of an update to show
/// (`sugarcubes.update-report`).
/// It shows its operating system's file dialog for a page that asks (`sugarcubes.file-choice`).
const PROTOCOLS: [HostProtocol; 9] = [
    HostProtocol::PANEL,
    HostProtocol::CANVAS,
    HostProtocol::MEMORY,
    HostProtocol::UPDATES,
    HostProtocol::RELEASE_NOTES,
    HostProtocol::SESSION_NOTICE,
    HostProtocol::BACKEND,
    HostProtocol::UPDATE_REPORT,
    HostProtocol::FILE_CHOICE,
];

/// What this host serves and declares to a page in a browser with `hosting`.
///
/// The page keeps the user's saved appearance, so `presentation.host-styles` is never declared.
/// The configured accent is the operating-system accent, offered beside a custom one. Only a
/// composition-hosted browser can show output on the native canvas; a windowed browser presents
/// output images itself, so it is not told the host presents them. The native canvas blurs every
/// acrylic region a geometry message admits, which the page learns from `canvas.backdrop-regions`.
/// A drag over a composition-hosted browser passes through the host, which can therefore name
/// its files; a windowed browser takes its drags itself, so `sugarcubes.file-drag` is not served.
/// The canvas's device can be chosen only where the host draws the canvas, so
/// `sugarcubes.canvas-renderer` is served to a composition-hosted browser alone.
///
/// # Errors
/// Rejects a description the shared schema bounds refuse, which would be a defect here.
pub(crate) fn description(
    hosting: MainHosting,
    managed: bool,
) -> Result<HostDescription, PanelError> {
    let mut capabilities = vec![HostCapability::SYSTEM_ACCENT];
    if hosting.presents_native_canvas() {
        capabilities.push(HostCapability::HOST_OUTPUT_SURFACE);
        capabilities.push(HostCapability::BACKDROP_REGIONS);
        capabilities.push(HostCapability::PACKED_OVERVIEW);
    }
    capabilities.push(HostCapability::NAMED_UPDATES);
    capabilities.push(HostCapability::NOTICE_LINES);
    capabilities.push(HostCapability::TEXT_MENUS);
    capabilities.push(HostCapability::CHECKPOINT_SCROLL);
    capabilities.push(HostCapability::RELOAD_FRONTEND);
    if managed {
        capabilities.push(HostCapability::RESTART_BACKEND);
    }
    let mut protocols = PROTOCOLS.to_vec();
    if hosting == MainHosting::Composition {
        protocols.push(HostProtocol::FILE_DRAG);
    }
    if hosting.presents_native_canvas() {
        protocols.push(HostProtocol::CANVAS_RENDERER);
    }
    HostDescription::new(protocols, capabilities)
}

/// The SugarCubes presentation this host configures; the accent is the operating-system accent,
/// or `null` while the system reports none.
///
/// The host does not offer the PhotoPro style, so it sends no PhotoPro palette.
///
/// # Errors
/// Rejects a presentation the shared schema bounds refuse, which would be a defect here.
pub(crate) fn presentation(accent: Option<AccentColor>) -> Result<PanelPresentation, PanelError> {
    PanelPresentation::new(false, PanelStyle::Comfy, None, accent.map(AccentColor::css_hex), 0)
}

#[cfg(test)]
mod tests;
