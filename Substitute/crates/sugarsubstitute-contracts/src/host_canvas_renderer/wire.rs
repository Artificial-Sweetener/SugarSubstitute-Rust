// SPDX-License-Identifier: AGPL-3.0-or-later
// Copyright (C) 2026 Artificial Sweetener and contributors

// SugarCubes generates these wire shapes from its canvas-renderer.schema.json; the workspace
// compiles that single source directly so the host and the pack cannot drift apart.
include!("../../../../../Sugar/integrations/contracts/CanvasRendererProtocol.generated.rs");

use super::{CanvasRendererError, PROTOCOL, VERSION};

/// Form the generated host-direction value; the caller validates it before serializing.
pub(super) fn encode(
    message: &super::CanvasRendererHostMessage,
    session: &str,
) -> CanvasRendererStateMessage {
    let super::CanvasRendererHostMessage::State { revision, active, fallback, choices } = message;
    CanvasRendererStateMessage {
        protocol: PROTOCOL.to_owned(),
        version: VERSION,
        session: session.to_owned(),
        r#type: "state".into(),
        revision: *revision,
        active: active.clone(),
        fallback: fallback.clone(),
        choices: choices
            .iter()
            .map(|choice| CanvasRendererChoice {
                value: choice.value.clone(),
                name: choice.name.clone(),
            })
            .collect(),
    }
}

/// Translate a validated generated page-direction value into its owned message.
pub(super) fn decode(
    message: CanvasRendererClientMessage,
) -> Result<super::CanvasRendererClientMessage, CanvasRendererError> {
    let session = |value: String| {
        crate::panel::PanelSession::new(value).map_err(CanvasRendererError::Session)
    };
    Ok(match message {
        CanvasRendererClientMessage::Watch(watch) => {
            super::CanvasRendererClientMessage::Watch { session: session(watch.session)? }
        }
        CanvasRendererClientMessage::Preference(preference) => {
            super::CanvasRendererClientMessage::Preference {
                session: session(preference.session)?,
                value: preference.value,
            }
        }
    })
}
