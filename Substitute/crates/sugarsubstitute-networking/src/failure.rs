// SPDX-License-Identifier: AGPL-3.0-or-later
// Copyright (C) 2026 Artificial Sweetener and contributors
//! Preserve native causes and operation identities without formatting private request data.
/// Original transport failure.
#[derive(Debug)]
pub struct Failure {
    pub(crate) stage: &'static str,
    pub(crate) cause: Cause,
}
/// Original failure category, retained for feature-owned retry classification.
#[derive(Debug)]
pub enum Cause {
    /// Exact native HRESULT, without a formatted replacement.
    Native(windows::core::Error),
    /// Invalid policy input, cancellation or finite deadline failure.
    Io(std::io::Error),
}
impl Failure {
    /// Consume operation identity and original cause; no request/response bytes are exposed.
    pub fn into_parts(self) -> (&'static str, Cause) {
        (self.stage, self.cause)
    }
    /// Whether the connection ended before the peer delivered what was asked for.
    pub fn connection_ended(&self) -> bool {
        matches!(&self.cause, Cause::Native(cause) if connection_ended(cause))
    }
    pub(crate) fn native(stage: &'static str, cause: windows::core::Error) -> Self {
        Self { stage, cause: Cause::Native(cause) }
    }
    pub(crate) fn invalid(stage: &'static str) -> Self {
        Self {
            stage,
            cause: Cause::Io(std::io::Error::new(std::io::ErrorKind::InvalidData, stage)),
        }
    }
}
/// Whether a native request failed only because its connection ended: CONNECTION_ERROR=12030 when
/// the peer closed or reset it, INVALID_SERVER_RESPONSE=12152 when it closed it instead of
/// answering. Either end may do so at any time; it says nothing about the peer or its content.
pub fn connection_ended(cause: &windows::core::Error) -> bool {
    [12030, 12152].into_iter().any(|code| cause.code() == windows::core::HRESULT::from_win32(code))
}
impl std::fmt::Display for Failure {
    fn fmt(&self, f: &mut std::fmt::Formatter<'_>) -> std::fmt::Result {
        write!(f, "HTTP transport {} failed", self.stage)
    }
}
impl std::error::Error for Failure {
    fn source(&self) -> Option<&(dyn std::error::Error + 'static)> {
        Some(match &self.cause {
            Cause::Native(cause) => cause,
            Cause::Io(cause) => cause,
        })
    }
}

impl From<Failure> for std::io::Error {
    fn from(cause: Failure) -> Self {
        let kind = match &cause.cause {
            Cause::Io(error) => error.kind(),
            Cause::Native(_) => std::io::ErrorKind::Other,
        };
        Self::new(kind, cause)
    }
}
