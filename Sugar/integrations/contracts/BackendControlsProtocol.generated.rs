// SPDX-License-Identifier: AGPL-3.0-or-later
// Copyright (C) 2026 Artificial Sweetener and contributors
// Generated from backend-v2.schema.json by scripts/integrations/generate-backend-contract.ts.
// Schema SHA-256 (LF): 49f75cef349d27df85bff5355c03f2fce98244ec1d8fbbf36e9286ed9de9801f

/// Schema-defined untrusted BackendReloadMessage data; validation grants no host authority.
#[derive(Clone, Debug, PartialEq, serde::Serialize, serde::Deserialize)]
#[serde(deny_unknown_fields, rename_all = "camelCase")]
pub(super) struct BackendReloadMessage {
    pub(super) protocol: String,
    pub(super) version: u64,
    pub(super) session: String,
    pub(super) r#type: String,
    pub(super) revision: u64,
}
impl BackendReloadMessage {
    /// Reject values outside the exact schema-defined bounds.
    pub(super) fn valid(&self) -> bool {
        self.protocol == "sugarcubes.backend"
            && self.version == 2
            && valid_panel_session(&self.session)
            && self.r#type == "reload"
            && (0..=9007199254740991).contains(&self.revision)
    }
}

/// Schema-defined untrusted BackendRestartMessage data; validation grants no host authority.
#[derive(Clone, Debug, PartialEq, serde::Serialize, serde::Deserialize)]
#[serde(deny_unknown_fields, rename_all = "camelCase")]
pub(super) struct BackendRestartMessage {
    pub(super) protocol: String,
    pub(super) version: u64,
    pub(super) session: String,
    pub(super) r#type: String,
    pub(super) revision: u64,
    pub(super) scope: String,
}
impl BackendRestartMessage {
    /// Reject values outside the exact schema-defined bounds.
    pub(super) fn valid(&self) -> bool {
        self.protocol == "sugarcubes.backend"
            && self.version == 2
            && valid_panel_session(&self.session)
            && self.r#type == "restart"
            && (0..=9007199254740991).contains(&self.revision)
            && self.scope == "owned"
    }
}

/// Schema-defined untrusted BackendControlMessage data; validation grants no host authority.
#[derive(Clone, Debug, PartialEq, serde::Serialize, serde::Deserialize)]
#[serde(untagged)]
pub(super) enum BackendControlMessage {
    Reload(BackendReloadMessage),
    Restart(BackendRestartMessage),
}
impl BackendControlMessage {
    /// Reject values outside the exact schema-defined bounds.
    pub(super) fn valid(&self) -> bool {
        match self {
            Self::Reload(value) => value.valid(),
            Self::Restart(value) => value.valid(),
        }
    }
}

pub(super) fn valid_panel_session(value: &str) -> bool {
    (16..=80).contains(&value.len())
        && value.bytes().all(|byte| byte.is_ascii_alphanumeric() || byte == b'-')
}
