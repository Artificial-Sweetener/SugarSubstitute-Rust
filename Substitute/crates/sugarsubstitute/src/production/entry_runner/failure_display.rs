// SPDX-License-Identifier: AGPL-3.0-or-later
// Copyright (C) 2026 Artificial Sweetener and contributors
//! Format a failed entry's cause chain for its report, bounded and redacted.
use std::{error::Error, fmt};
use sugarsubstitute_execution::EntryTransportError;

/// Format at most sixteen borrowed causes, preserving configuration-source redaction. The
/// alternate form {:#?} puts each cause on its own line, as a report shows them.
pub(in crate::production) struct FailureDisplay<'a>(
    pub(in crate::production) &'a (dyn Error + 'static),
);
impl fmt::Debug for FailureDisplay<'_> {
    fn fmt(&self, f: &mut fmt::Formatter<'_>) -> fmt::Result {
        let mut cause = Some(self.0);
        let separator = if f.alternate() {
            "
caused by: "
        } else {
            "; caused by: "
        };
        for depth in 0..16 {
            let Some(current) = cause else { return Ok(()) };
            if depth != 0 {
                f.write_str(separator)?;
            }
            if let Some(transport) = current.downcast_ref::<EntryTransportError>()
                && matches!(
                    transport,
                    EntryTransportError::Closed
                        | EntryTransportError::Busy
                        | EntryTransportError::InvalidOperation
                        | EntryTransportError::InvalidDeadline
                        | EntryTransportError::InvalidPhase
                        | EntryTransportError::Authentication
                        | EntryTransportError::Malformed
                        | EntryTransportError::Capacity
                )
            {
                fmt::Debug::fmt(transport, f)?;
            } else {
                fmt::Display::fmt(current, f)?;
            }
            if current
                .downcast_ref::<sugarsubstitute_configuration::startup::StartupConfigurationError>()
                .is_some()
            {
                return Ok(());
            }
            cause = current.source();
        }
        if cause.is_some() {
            f.write_str("; further causes retained")?;
        }
        Ok(())
    }
}
