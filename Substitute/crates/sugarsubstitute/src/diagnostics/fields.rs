// SPDX-License-Identifier: AGPL-3.0-or-later
// Copyright (C) 2026 Artificial Sweetener and contributors
//! Bound formatting before allocation and redact copies at the supported routing boundary.
use std::fmt::{self, Write as _};
use sugarsubstitute_contracts::diagnostics::{
    Correlation, CorrelationKind, DIAGNOSTIC_CLOSED_CODE_FIELDS, DIAGNOSTIC_CREDENTIAL_WORDS,
    DIAGNOSTIC_EVENT_BYTES, DIAGNOSTIC_FIELD_BYTES, DIAGNOSTIC_SENSITIVE_FIELD_NAMES,
    DIAGNOSTIC_SENSITIVE_FIELD_PATTERNS, DIAGNOSTIC_SENSITIVE_TEXT, DiagnosticOperation,
};
use tracing::field::{Field, Visit};
use tracing_subscriber::fmt::{FormatFields, format::Writer};

/// Format structured fields without accepting arbitrary credential or filesystem detail.
pub(super) struct Fields;
impl<'writer> FormatFields<'writer> for Fields {
    fn format_fields<R: tracing_subscriber::field::RecordFields>(
        &self,
        writer: Writer<'writer>,
        fields: R,
    ) -> fmt::Result {
        let mut visitor =
            Visitor { writer, first: true, remaining: DIAGNOSTIC_EVENT_BYTES, result: Ok(()) };
        fields.record(&mut visitor);
        visitor.result
    }
}
/// Apply the same bounded privacy projection to every structured field representation.
struct Visitor<'a> {
    writer: Writer<'a>,
    first: bool,
    remaining: usize,
    result: fmt::Result,
}
impl Visitor<'_> {
    /// Bound formatter output before allocation and reject sensitive or malformed copies.
    fn value(&mut self, field: &Field, value: impl fmt::Display) {
        if self.result.is_err() || self.remaining == 0 {
            return;
        }
        let mut text =
            Bounded { text: String::new(), limit: self.remaining.min(DIAGNOSTIC_FIELD_BYTES) };
        let complete = if projection(field.name(), "") == Projection::Withhold {
            text.text.push_str("[redacted]");
            true
        } else {
            write!(text, "{value}").is_ok()
        };
        let canonical = text.text.trim_matches('"');
        let invalid_identity = CorrelationKind::from_field(field.name())
            .is_some_and(|kind| Correlation::label(kind, canonical).is_err());
        let invalid_code = DIAGNOSTIC_CLOSED_CODE_FIELDS.contains(&field.name())
            && DiagnosticOperation::new(canonical).is_err();
        let scrubbed;
        let value = if !complete || invalid_identity || invalid_code {
            "[redacted]"
        } else {
            match projection(field.name(), &text.text) {
                Projection::Withhold => "[redacted]",
                Projection::Scrub => {
                    scrubbed = super::scrubber().scrub(&text.text);
                    &scrubbed
                }
                Projection::Keep => &text.text,
            }
        };
        if !self.first {
            self.result = self.writer.write_char(' ');
        }
        self.first = false;
        if self.result.is_ok() {
            self.result = if field.name() == "message" {
                self.writer.write_str(value)
            } else {
                write!(self.writer, "{}={value}", field.name())
            };
        }
        self.remaining = self.remaining.saturating_sub(value.len() + field.name().len() + 2);
    }
}
impl Visit for Visitor<'_> {
    fn record_debug(&mut self, field: &Field, value: &dyn fmt::Debug) {
        self.value(field, format_args!("{value:?}"));
    }
    fn record_str(&mut self, field: &Field, value: &str) {
        if field.name() == "operation" && DiagnosticOperation::new(value).is_err() {
            self.value(field, "[invalid operation]");
            return;
        }
        if let Some(kind) = CorrelationKind::from_field(field.name()) {
            match Correlation::label(kind, value) {
                Ok(identity) => self.value(field, format_args!("\"{identity}\"")),
                Err(_) => self.value(field, "[invalid identity]"),
            }
            return;
        }
        self.value(field, format_args!("{value:?}"));
    }
    fn record_u64(&mut self, field: &Field, value: u64) {
        if let Some(kind) = CorrelationKind::from_field(field.name()) {
            match Correlation::sequence(kind, value) {
                Ok(identity) => self.value(field, identity),
                Err(_) => self.value(field, "[invalid identity]"),
            }
            return;
        }
        self.value(field, value);
    }
    fn record_i64(&mut self, field: &Field, value: i64) {
        self.value(field, value);
    }
    fn record_bool(&mut self, field: &Field, value: bool) {
        self.value(field, value);
    }
}
/// Refuse overlong values while their formatter is running, before retaining its output.
struct Bounded {
    text: String,
    limit: usize,
}
impl fmt::Write for Bounded {
    fn write_str(&mut self, value: &str) -> fmt::Result {
        if value.len() > self.limit.saturating_sub(self.text.len()) {
            return Err(fmt::Error);
        }
        self.text.extend(value.chars().map(|ch| if ch.is_control() { ' ' } else { ch }));
        Ok(())
    }
}
/// How a routed copy of one field is written.
#[derive(Clone, Copy, Debug, Eq, PartialEq)]
pub(super) enum Projection {
    /// Written as it is.
    Keep,
    /// Written with the person's folder, account names, credentials and web logins and
    /// queries replaced, so the failure it explains stays readable.
    Scrub,
    /// Not written at all: the field holds a credential, an environment, arguments or a payload.
    Withhold,
}
/// Field-name patterns whose whole value is withheld. Path and directory fields are scrubbed
/// instead: where a failure happened is what explains it.
fn withheld(name: &str) -> bool {
    DIAGNOSTIC_CREDENTIAL_WORDS.contains(&name)
        || DIAGNOSTIC_SENSITIVE_FIELD_PATTERNS
            .iter()
            .filter(|needle| !matches!(**needle, "path" | "directory"))
            .chain(
                DIAGNOSTIC_CREDENTIAL_WORDS
                    .iter()
                    .filter(|word| !matches!(**word, "sig" | "auth" | "session" | "signature")),
            )
            .any(|needle| name.contains(needle))
}
/// Decide how one field is routed. Credentials, environments, arguments and payloads are
/// withheld; errors, causes, paths, addresses and any text that names one are scrubbed;
/// everything else is kept.
pub(super) fn projection(field: &str, text: &str) -> Projection {
    if DIAGNOSTIC_CLOSED_CODE_FIELDS.contains(&field)
        && DiagnosticOperation::new(text.trim_matches('"')).is_ok()
    {
        return Projection::Keep;
    }
    let name = field.to_ascii_lowercase();
    if withheld(&name) {
        return Projection::Withhold;
    }
    let value: String = text
        .chars()
        .map(|ch| if ch.is_control() { ' ' } else { ch.to_ascii_lowercase() })
        .collect();
    if DIAGNOSTIC_SENSITIVE_FIELD_NAMES.contains(&field)
        || name.contains("path")
        || name.contains("directory")
        || DIAGNOSTIC_SENSITIVE_TEXT
            .iter()
            .chain(DIAGNOSTIC_CREDENTIAL_WORDS)
            .any(|needle| value.contains(needle))
    {
        Projection::Scrub
    } else {
        Projection::Keep
    }
}

#[cfg(test)]
mod tests {
    use super::*;
    /// Credentials, environments and payloads are withheld; errors, causes and anything naming
    /// a path or address are kept readable and scrubbed; closed codes and plain values are kept.
    #[test]
    fn credentials_are_withheld_and_failures_are_scrubbed_not_erased() {
        for word in DIAGNOSTIC_CREDENTIAL_WORDS {
            assert_eq!(projection(word, "private"), Projection::Withhold);
            assert_eq!(projection("message", &format!("failed {word}=private")), Projection::Scrub);
        }

        for (field, value) in [
            ("access_token", "abc"),
            ("password", "x"),
            ("environment", "PATH=x"),
            ("arguments", "--x"),
            ("payload", "{}"),
        ] {
            assert_eq!(projection(field, value), Projection::Withhold, "{field}");
        }
        for (field, value) in [
            ("cause", "original cause"),
            ("message", r"C:\Users\private"),
            ("message", "Bearer abc"),
            ("url", "host"),
            ("installation_path", "D:/x"),
        ] {
            assert_eq!(projection(field, value), Projection::Scrub, "{field}");
        }
        assert_eq!(projection("operation", "startup_readiness_acknowledged"), Projection::Keep);
        assert_eq!(projection("native_stage", "pipe_open_message_token"), Projection::Keep);
        assert_eq!(projection("operation", "verify_primary_token"), Projection::Keep);
        assert_eq!(projection("request_id", "42"), Projection::Keep);
    }
    #[test]
    fn formatter_stops_before_retaining_oversized_output_and_controls() {
        let mut value = Bounded { text: String::new(), limit: 8 };
        assert!(write!(value, "{}", "x".repeat(9)).is_err());
        assert!(value.text.is_empty());
        assert!(write!(value, "a\nb").is_ok());
        assert_eq!(value.text, "a b");
    }
}
