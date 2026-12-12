// SPDX-License-Identifier: AGPL-3.0-or-later
// Copyright (C) 2026 Artificial Sweetener and contributors
//! Name the typed outcomes of the registry install format.
//!
//! The spellings are part of the format contract shared with SugarCubes' own Python
//! implementation through the install vectors, so they never change for a refactor.

use std::{fmt, io};

pub use sugarsubstitute_contracts::update::pack::ErrorCode;

/// A rejected archive, ownership record or install transaction, or the I/O that failed it.
#[derive(Debug)]
pub enum PackInstallError {
    /// The format refused the input.
    Format {
        /// The shared outcome code.
        code: ErrorCode,
        /// A diagnostic detail that names no user path.
        detail: &'static str,
    },
    /// A filesystem operation failed; its cause is preserved.
    Io(io::Error),
}

impl PackInstallError {
    /// Build one format refusal.
    pub(crate) fn format(code: ErrorCode, detail: &'static str) -> Self {
        Self::Format { code, detail }
    }

    /// Return the shared code of a format refusal.
    pub fn code(&self) -> Option<ErrorCode> {
        match self {
            Self::Format { code, .. } => Some(*code),
            Self::Io(_) => None,
        }
    }
}

impl fmt::Display for PackInstallError {
    fn fmt(&self, formatter: &mut fmt::Formatter<'_>) -> fmt::Result {
        match self {
            Self::Format { code, detail } => write!(formatter, "{}: {detail}", code.as_str()),
            Self::Io(cause) => write!(formatter, "pack install I/O failed: {cause}"),
        }
    }
}

impl std::error::Error for PackInstallError {
    fn source(&self) -> Option<&(dyn std::error::Error + 'static)> {
        match self {
            Self::Format { .. } => None,
            Self::Io(cause) => Some(cause),
        }
    }
}

impl From<io::Error> for PackInstallError {
    fn from(cause: io::Error) -> Self {
        Self::Io(cause)
    }
}

/// Results of the install format.
pub type Result<T> = std::result::Result<T, PackInstallError>;
