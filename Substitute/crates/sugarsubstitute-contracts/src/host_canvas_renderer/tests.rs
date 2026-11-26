// SPDX-License-Identifier: AGPL-3.0-or-later
// Copyright (C) 2026 Artificial Sweetener and contributors

use super::*;
use serde_json::{Value, json};

type TestResult = Result<(), Box<dyn Error>>;

const SESSION: &str = "session-12345678";
const SCHEMA: &str =
    include_str!("../../../../../Sugar/integrations/contracts/canvas-renderer.schema.json");
const GENERATED: &str =
    include_str!("../../../../../Sugar/integrations/contracts/CanvasRendererProtocol.generated.rs");

fn session() -> Result<PanelSession, PanelError> {
    PanelSession::new(SESSION.into())
}

fn envelope(extra: Value) -> Result<Vec<u8>, serde_json::Error> {
    let mut value =
        json!({"protocol": "sugarcubes.canvas-renderer", "version": 1, "session": SESSION});
    if let (Some(target), Some(source)) = (value.as_object_mut(), extra.as_object()) {
        target.extend(source.clone());
    }
    serde_json::to_vec(&value)
}

fn choice(value: &str, name: &str) -> CanvasRendererChoice {
    CanvasRendererChoice { value: value.into(), name: name.into() }
}

fn state(choices: Vec<CanvasRendererChoice>) -> CanvasRendererHostMessage {
    CanvasRendererHostMessage::State {
        revision: 7,
        active: SOFTWARE_RENDERER.into(),
        fallback: "adapter_unavailable".into(),
        choices,
    }
}

#[test]
fn a_state_encodes_every_schema_field() -> TestResult {
    let encoded = state(vec![
        choice(SOFTWARE_RENDERER, ""),
        choice("vulkan:10de:2b85", "NVIDIA GeForce RTX 5090"),
    ])
    .encode(&session()?)?;
    assert_eq!(
        serde_json::from_slice::<Value>(&encoded)?,
        json!({"protocol": "sugarcubes.canvas-renderer", "version": 1, "session": SESSION,
            "type": "state", "revision": 7, "active": "cpu", "fallback": "adapter_unavailable",
            "choices": [{"value": "cpu", "name": ""},
                {"value": "vulkan:10de:2b85", "name": "NVIDIA GeForce RTX 5090"}]})
    );
    Ok(())
}

#[test]
fn a_state_beyond_any_schema_bound_is_refused() -> TestResult {
    let session = session()?;
    let refused = [
        CanvasRendererHostMessage::State {
            revision: MAX_CANVAS_RENDERER_REVISION + 1,
            active: SOFTWARE_RENDERER.into(),
            fallback: String::new(),
            choices: Vec::new(),
        },
        CanvasRendererHostMessage::State {
            revision: 1,
            active: "x".repeat(MAX_CANVAS_RENDERER_VALUE + 1),
            fallback: String::new(),
            choices: Vec::new(),
        },
        state(vec![choice(SOFTWARE_RENDERER, &"n".repeat(MAX_CANVAS_RENDERER_NAME + 1))]),
        state(vec![choice(SOFTWARE_RENDERER, ""); MAX_CANVAS_RENDERER_CHOICES + 1]),
    ];
    for message in refused {
        assert!(matches!(message.encode(&session), Err(CanvasRendererError::Invalid)));
    }
    assert!(
        state(vec![choice(SOFTWARE_RENDERER, ""); MAX_CANVAS_RENDERER_CHOICES])
            .encode(&session)
            .is_ok()
    );
    Ok(())
}

#[test]
fn the_page_watches_and_states_its_bounded_preference() -> TestResult {
    assert_eq!(
        CanvasRendererClientMessage::decode(&envelope(json!({"type": "watch"}))?)?,
        CanvasRendererClientMessage::Watch { session: session()? }
    );
    for value in [HOST_CHOSEN_RENDERER, SOFTWARE_RENDERER, "vulkan:10de:2b85", "dx12:10de:2b85"] {
        let decoded = CanvasRendererClientMessage::decode(&envelope(
            json!({"type": "preference", "value": value}),
        )?)?;
        assert_eq!(
            decoded,
            CanvasRendererClientMessage::Preference { session: session()?, value: value.into() }
        );
        assert_eq!(decoded.session(), &session()?);
    }
    for refused in [
        json!({"type": "preference"}),
        json!({"type": "preference", "value": 7}),
        json!({"type": "preference", "value": "x".repeat(MAX_CANVAS_RENDERER_VALUE + 1)}),
        json!({"type": "preference", "value": "cpu", "restart": true}),
        json!({"type": "state", "revision": 1, "active": "cpu", "fallback": "", "choices": []}),
        json!({"type": "watch", "version": 2}),
        json!({"type": "watch", "protocol": "sugarcubes.memory"}),
        json!({"type": "watch", "session": "short"}),
    ] {
        assert!(CanvasRendererClientMessage::decode(&envelope(refused)?).is_err());
    }
    assert!(matches!(
        CanvasRendererClientMessage::decode(&vec![b' '; MAX_CANVAS_RENDERER_MESSAGE_BYTES + 1]),
        Err(CanvasRendererError::TooLarge)
    ));
    Ok(())
}

#[test]
fn the_bounds_are_the_shared_schema_s_and_the_wire_shapes_come_from_it() -> TestResult {
    let schema: Value = serde_json::from_str(SCHEMA)?;
    let state = &schema["$defs"]["CanvasRendererStateMessage"]["properties"];
    assert_eq!(state["revision"]["maximum"], json!(MAX_CANVAS_RENDERER_REVISION));
    assert_eq!(state["choices"]["maxItems"], json!(MAX_CANVAS_RENDERER_CHOICES));
    assert_eq!(state["active"]["maxLength"], json!(MAX_CANVAS_RENDERER_VALUE));
    assert_eq!(state["fallback"]["maxLength"], json!(MAX_CANVAS_RENDERER_VALUE));
    let choice = &schema["$defs"]["CanvasRendererChoice"]["properties"];
    assert_eq!(choice["value"]["maxLength"], json!(MAX_CANVAS_RENDERER_VALUE));
    assert_eq!(choice["name"]["maxLength"], json!(MAX_CANVAS_RENDERER_NAME));
    assert_eq!(
        schema["$defs"]["CanvasRendererPreferenceMessage"]["properties"]["value"]["maxLength"],
        json!(MAX_CANVAS_RENDERER_VALUE)
    );
    assert_eq!(
        schema["$defs"]["CanvasRendererStateMessage"]["properties"]["protocol"]["const"],
        PROTOCOL
    );
    assert!(GENERATED.contains("Generated from canvas-renderer.schema.json"));
    Ok(())
}
