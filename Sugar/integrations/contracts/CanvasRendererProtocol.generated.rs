// SPDX-License-Identifier: AGPL-3.0-or-later
// Copyright (C) 2026 Artificial Sweetener and contributors
// Generated from canvas-renderer.schema.json by scripts/integrations/generate-canvas-renderer-contract.ts.
// Schema SHA-256 (LF): 9a533f2d01a1a4f6d8060ffbb61f1639e403ea96417ae321a1955e57c18df4c1

/// Schema-defined untrusted CanvasRendererChoice data; validation grants no host authority.
#[derive(Clone, Debug, PartialEq, serde::Serialize, serde::Deserialize)]
#[serde(deny_unknown_fields, rename_all = "camelCase")]
pub(super) struct CanvasRendererChoice {
    pub(super) value: String,
    pub(super) name: String,
}
impl CanvasRendererChoice {
    /// Reject values outside the exact schema-defined bounds.
    pub(super) fn valid(&self) -> bool {
        self.value.encode_utf16().count() <= 64 && self.name.encode_utf16().count() <= 128
    }
}

/// Schema-defined untrusted CanvasRendererStateMessage data; validation grants no host authority.
#[derive(Clone, Debug, PartialEq, serde::Serialize, serde::Deserialize)]
#[serde(deny_unknown_fields, rename_all = "camelCase")]
pub(super) struct CanvasRendererStateMessage {
    pub(super) protocol: String,
    pub(super) version: u64,
    pub(super) session: String,
    pub(super) r#type: String,
    pub(super) revision: u64,
    pub(super) active: String,
    pub(super) fallback: String,
    pub(super) choices: Vec<CanvasRendererChoice>,
}
impl CanvasRendererStateMessage {
    /// Reject values outside the exact schema-defined bounds.
    pub(super) fn valid(&self) -> bool {
        self.protocol == "sugarcubes.canvas-renderer"
            && self.version == 1
            && valid_panel_session(&self.session)
            && self.r#type == "state"
            && (0..=9007199254740991).contains(&self.revision)
            && self.active.encode_utf16().count() <= 64
            && self.fallback.encode_utf16().count() <= 64
            && self.choices.len() <= 33
            && self.choices.iter().all(CanvasRendererChoice::valid)
    }
}

/// Schema-defined untrusted CanvasRendererWatchMessage data; validation grants no host authority.
#[derive(Clone, Debug, PartialEq, serde::Serialize, serde::Deserialize)]
#[serde(deny_unknown_fields, rename_all = "camelCase")]
pub(super) struct CanvasRendererWatchMessage {
    pub(super) protocol: String,
    pub(super) version: u64,
    pub(super) session: String,
    pub(super) r#type: String,
}
impl CanvasRendererWatchMessage {
    /// Reject values outside the exact schema-defined bounds.
    pub(super) fn valid(&self) -> bool {
        self.protocol == "sugarcubes.canvas-renderer"
            && self.version == 1
            && valid_panel_session(&self.session)
            && self.r#type == "watch"
    }
}

/// Schema-defined untrusted CanvasRendererPreferenceMessage data; validation grants no host authority.
#[derive(Clone, Debug, PartialEq, serde::Serialize, serde::Deserialize)]
#[serde(deny_unknown_fields, rename_all = "camelCase")]
pub(super) struct CanvasRendererPreferenceMessage {
    pub(super) protocol: String,
    pub(super) version: u64,
    pub(super) session: String,
    pub(super) r#type: String,
    pub(super) value: String,
}
impl CanvasRendererPreferenceMessage {
    /// Reject values outside the exact schema-defined bounds.
    pub(super) fn valid(&self) -> bool {
        self.protocol == "sugarcubes.canvas-renderer"
            && self.version == 1
            && valid_panel_session(&self.session)
            && self.r#type == "preference"
            && self.value.encode_utf16().count() <= 64
    }
}

/// Schema-defined untrusted CanvasRendererClientMessage data; validation grants no host authority.
#[derive(Clone, Debug, PartialEq, serde::Serialize, serde::Deserialize)]
#[serde(untagged)]
pub(super) enum CanvasRendererClientMessage {
    Watch(CanvasRendererWatchMessage),
    Preference(CanvasRendererPreferenceMessage),
}
impl CanvasRendererClientMessage {
    /// Reject values outside the exact schema-defined bounds.
    pub(super) fn valid(&self) -> bool {
        match self {
            Self::Watch(value) => value.valid(),
            Self::Preference(value) => value.valid(),
        }
    }
}

pub(super) fn valid_panel_session(value: &str) -> bool {
    (16..=80).contains(&value.len())
        && value.bytes().all(|byte| byte.is_ascii_alphanumeric() || byte == b'-')
}
