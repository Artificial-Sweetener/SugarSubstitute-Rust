// SPDX-License-Identifier: AGPL-3.0-or-later
// Copyright (C) 2026 Artificial Sweetener and contributors
//! Find the two console lines that say the required extension did not start.
//!
//! ComfyUI writes them itself. Everything else a page logs, of any length and shape, is read past
//! without being kept: it says nothing about readiness.
use crate::{
    main_page_report::PageReport,
    main_readiness_types::{ConsoleReport, DISABLED, SETUP_FAILED, StartFailure},
};
use serde::{
    Deserialize, Deserializer,
    de::{IgnoredAny, MapAccess, SeqAccess, Visitor},
};
use std::fmt;

#[derive(Deserialize)]
#[serde(rename_all = "camelCase")]
struct Console {
    execution_context_id: i64,
    #[serde(rename = "type")]
    level: Level,
    args: Arguments,
}

#[derive(Deserialize)]
#[serde(rename_all = "lowercase")]
enum Level {
    Error,
    Warning,
    #[serde(other)]
    Other,
}

#[derive(Deserialize)]
struct Argument {
    #[serde(rename = "type")]
    kind: ArgumentKind,
    value: Option<Message>,
}

#[derive(Deserialize, Eq, PartialEq)]
#[serde(rename_all = "lowercase")]
enum ArgumentKind {
    String,
    #[serde(other)]
    Other,
}

/// Whether any text argument of one call is one of ComfyUI's two lines.
#[derive(Default)]
struct Arguments {
    setup_failed: bool,
    disabled: bool,
}
impl<'de> Deserialize<'de> for Arguments {
    fn deserialize<D: Deserializer<'de>>(decoder: D) -> Result<Self, D::Error> {
        struct ArgumentsVisitor;
        impl<'de> Visitor<'de> for ArgumentsVisitor {
            type Value = Arguments;
            fn expecting(&self, f: &mut fmt::Formatter<'_>) -> fmt::Result {
                f.write_str("native console arguments")
            }
            fn visit_seq<A: SeqAccess<'de>>(self, mut values: A) -> Result<Arguments, A::Error> {
                let mut said = Arguments::default();
                while let Some(argument) = values.next_element::<Argument>()? {
                    if argument.kind == ArgumentKind::String
                        && let Some(Message(Some(failure))) = argument.value
                    {
                        said.setup_failed |= failure == StartFailure::SetupFailed;
                        said.disabled |= failure == StartFailure::Disabled;
                    }
                }
                Ok(said)
            }
        }
        decoder.deserialize_seq(ArgumentsVisitor)
    }
}

/// A console value, compared as it is read; only its meaning is kept.
struct Message(Option<StartFailure>);
impl<'de> Deserialize<'de> for Message {
    fn deserialize<D: Deserializer<'de>>(decoder: D) -> Result<Self, D::Error> {
        struct MessageVisitor;
        impl<'de> Visitor<'de> for MessageVisitor {
            type Value = Message;
            fn expecting(&self, f: &mut fmt::Formatter<'_>) -> fmt::Result {
                f.write_str("a native console value")
            }
            fn visit_str<E: serde::de::Error>(self, value: &str) -> Result<Message, E> {
                Ok(Message(match value {
                    SETUP_FAILED => Some(StartFailure::SetupFailed),
                    DISABLED => Some(StartFailure::Disabled),
                    _ => None,
                }))
            }
            fn visit_bool<E: serde::de::Error>(self, _: bool) -> Result<Message, E> {
                Ok(Message(None))
            }
            fn visit_i64<E: serde::de::Error>(self, _: i64) -> Result<Message, E> {
                Ok(Message(None))
            }
            fn visit_u64<E: serde::de::Error>(self, _: u64) -> Result<Message, E> {
                Ok(Message(None))
            }
            fn visit_f64<E: serde::de::Error>(self, _: f64) -> Result<Message, E> {
                Ok(Message(None))
            }
            fn visit_unit<E: serde::de::Error>(self) -> Result<Message, E> {
                Ok(Message(None))
            }
            fn visit_seq<A: SeqAccess<'de>>(self, mut values: A) -> Result<Message, A::Error> {
                while values.next_element::<IgnoredAny>()?.is_some() {}
                Ok(Message(None))
            }
            fn visit_map<A: MapAccess<'de>>(self, mut values: A) -> Result<Message, A::Error> {
                while values.next_entry::<IgnoredAny, IgnoredAny>()?.is_some() {}
                Ok(Message(None))
            }
        }
        decoder.deserialize_any(MessageVisitor)
    }
}

/// Read one console call from its native units.
/// # Errors
/// Reports a call that is not the browser's JSON; it says nothing about the page.
pub(crate) fn read(
    units: impl Iterator<Item = u16>,
) -> Result<Option<ConsoleReport>, serde_json::Error> {
    let call: Console = serde_json::from_reader(PageReport::new(units))?;
    let failure = match call.level {
        Level::Error if call.args.setup_failed => StartFailure::SetupFailed,
        Level::Warning if call.args.disabled => StartFailure::Disabled,
        _ => return Ok(None),
    };
    Ok(Some(ConsoleReport { context: call.execution_context_id, failure }))
}

#[cfg(test)]
#[path = "main_console_tests.rs"]
mod tests;
