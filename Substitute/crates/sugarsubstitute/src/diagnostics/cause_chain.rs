// SPDX-License-Identifier: AGPL-3.0-or-later
// Copyright (C) 2026 Artificial Sweetener and contributors
//! Keep every link of a fatal cause chain readable in routed diagnostics, scrubbed of the person.
use std::{error::Error, fmt};

/// Most links one chain shows; deeper causes are summarized by a count.
const LINKS: usize = 16;
/// Most bytes one chain emits, well inside the routed field limit, so it is never dropped whole.
const BYTES: usize = 1024;
const SEPARATOR: &str = "; caused by: ";
const REDACTED: &str = "[redacted]";

/// Whether `link` only repeats the end of the link before it, as a wrapper does that writes
/// `operation: cause` and also names that cause as its source. Such a link is left out; the chain
/// continues with its own source.
pub(crate) fn repeats(previous: &str, link: &str) -> bool {
    !link.is_empty() && previous.len() > link.len() && previous.ends_with(link)
}

/// Display an error and its sources for a `cause_chain` field.
///
/// Each link stays readable: the person's folder, account names, credentials and the login or
/// query of a web address are replaced in place, so a reader learns which owner failed, where
/// and why without receiving who the person is. A startup
/// configuration error ends the chain, because its sources quote configuration content.
pub(crate) struct CauseChain<'a>(pub(crate) &'a (dyn Error + 'static));

impl fmt::Display for CauseChain<'_> {
    fn fmt(&self, f: &mut fmt::Formatter<'_>) -> fmt::Result {
        let mut written = 0;
        let mut current = Some(self.0);
        let mut previous = String::new();
        let (mut depth, mut skipped) = (0, 0);
        while depth < LINKS {
            let Some(cause) = current else { return Ok(()) };
            let text = cause.to_string();
            if depth != 0 && skipped < LINKS && repeats(&previous, &text) {
                skipped += 1;
                current = cause.source();
                continue;
            }
            depth += 1;
            let scrubbed;
            let link = match super::fields::projection("cause_chain", &text) {
                super::fields::Projection::Keep => &text,
                super::fields::Projection::Scrub => {
                    scrubbed = super::scrubber().scrub(&text);
                    &scrubbed
                }
                super::fields::Projection::Withhold => REDACTED,
            };
            let separator = if depth == 1 { "" } else { SEPARATOR };
            let available = BYTES.saturating_sub(written + separator.len());
            if link.len() > available {
                let end = (0..=available.saturating_sub(3))
                    .rev()
                    .find(|index| link.is_char_boundary(*index))
                    .unwrap_or(0);
                return write!(f, "{separator}{}...", &link[..end]);
            }
            f.write_str(separator)?;
            f.write_str(link)?;
            written += separator.len() + link.len();
            if cause
                .downcast_ref::<sugarsubstitute_configuration::startup::StartupConfigurationError>()
                .is_some()
            {
                return Ok(());
            }
            previous = text;
            current = cause.source();
        }
        let mut deeper = 0_usize;
        while let Some(cause) = current.filter(|_| deeper < usize::from(u16::MAX)) {
            deeper += 1;
            current = cause.source();
        }
        if deeper == 0 { Ok(()) } else { write!(f, "{SEPARATOR}{deeper} deeper causes") }
    }
}

#[cfg(test)]
#[path = "cause_chain_tests.rs"]
mod tests;
