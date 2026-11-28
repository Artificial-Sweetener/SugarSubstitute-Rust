// SPDX-License-Identifier: AGPL-3.0-or-later
// Copyright (C) 2026 Artificial Sweetener and contributors
//! Keep the recent log of the failing process and its coordinator with its incident, scrubbed of
//! the person.
//!
//! The log is what explains a failure: the cause chains, the panic record and what the
//! process was doing just before. It is kept as the process wrote it, with the person's
//! profile folder, account names, credentials and web logins replaced, and bounded so the
//! newest lines survive.
use super::IncidentStoreError;
use sugarsubstitute_contracts::{diagnostics::Scrubber, incident::IncidentError};

const HEADER: &str = "failure_log_v1";

/// What the failing run was: the application's version and the Windows it ran on.
#[derive(Clone, Debug, Default, Eq, PartialEq)]
pub struct FailureRuntime {
    /// The application version, as released (`0.11.1`).
    pub version: String,
    /// The Windows version (`10.0.26200`), empty when it could not be read.
    pub windows: String,
}

/// The most recent log lines of the failing process and its coordinator, oldest first, with what
/// the run was.
#[derive(Clone, Debug, Eq, PartialEq)]
pub struct FailureLog {
    text: String,
    dropped: u64,
    runtime: FailureRuntime,
}
impl FailureLog {
    /// Most encoded bytes, inside one storage chunk.
    pub const MAX_BYTES: usize = 64 * 1024 - 64;
    /// The name the window's lines carry in the text: `<time> [window] <record>`.
    pub const WINDOW: &'static str = "window";
    /// The name the coordinator's lines carry in the text: `<time> [coordinator] <record>`.
    pub const COORDINATOR: &'static str = "coordinator";

    /// Whether `line` of the text was written by the process named `name`. A line that names no
    /// process belongs to every process.
    pub fn written_by(line: &str, name: &str) -> bool {
        let tag = |rest: &str| {
            rest.strip_prefix('[').and_then(|rest| rest.split_once(']')).map(|(tag, _)| tag == name)
        };
        let named = tag(line).or_else(|| line.split_once(' ').and_then(|(_, rest)| tag(rest)));
        named.unwrap_or(true)
    }

    /// Keep `text` (complete lines, oldest first) scrubbed by `scrubber`; `dropped` older lines
    /// were already let go. The oldest lines go first when it does not fit.
    pub fn new(text: &str, dropped: u64, runtime: FailureRuntime, scrubber: &Scrubber) -> Self {
        let token = |value: &str| value.chars().filter(|ch| !ch.is_whitespace()).collect();
        let runtime =
            FailureRuntime { version: token(&runtime.version), windows: token(&runtime.windows) };
        let scrubbed = scrubber.scrub(text);
        let room =
            Self::MAX_BYTES - HEADER.len() - 64 - runtime.version.len() - runtime.windows.len();
        let mut dropped = dropped;
        let mut kept = scrubbed.as_str();
        while kept.len() > room {
            match kept.find('\n') {
                Some(end) => {
                    kept = &kept[end + 1..];
                    dropped += 1;
                }
                None => kept = "",
            }
        }
        let mut text = kept.to_owned();
        if !text.is_empty() && !text.ends_with('\n') {
            text.push('\n');
        }
        Self { text, dropped, runtime }
    }
    /// What the failing run was.
    pub const fn runtime(&self) -> &FailureRuntime {
        &self.runtime
    }
    /// The kept lines, oldest first, each ending in a newline.
    pub fn text(&self) -> &str {
        &self.text
    }
    /// How many older lines were let go before these.
    pub const fn dropped(&self) -> u64 {
        self.dropped
    }
    /// The stored form: a header line with the format, the dropped count and the run's
    /// versions, then the lines.
    pub fn encode(&self) -> String {
        format!(
            "{HEADER} dropped={} version={} windows={}\n{}",
            self.dropped, self.runtime.version, self.runtime.windows, self.text
        )
    }
    /// Read the stored form back.
    /// # Errors
    /// Rejects an oversized record, another version or a malformed header.
    pub fn decode(bytes: &[u8]) -> Result<Self, IncidentStoreError> {
        if bytes.len() > Self::MAX_BYTES {
            return Err(IncidentStoreError::RecordBound);
        }
        let invalid = || IncidentStoreError::Facts(IncidentError::InvalidEvidence);
        let source = std::str::from_utf8(bytes).map_err(|_| invalid())?;
        let (header, text) = source.split_once('\n').ok_or_else(invalid)?;
        let mut fields = header.split(' ');
        if fields.next() != Some(HEADER) {
            return Err(invalid());
        }
        let mut field = |name: &str| {
            fields.next().and_then(|field| field.strip_prefix(name)).ok_or_else(invalid)
        };
        let dropped = field("dropped=")?.parse::<u64>().map_err(|_| invalid())?;
        let version = field("version=")?.to_owned();
        let windows = field("windows=")?.to_owned();
        if !text.is_empty() && !text.ends_with('\n') {
            return Err(invalid());
        }
        Ok(Self { text: text.to_owned(), dropped, runtime: FailureRuntime { version, windows } })
    }
}

#[cfg(test)]
mod tests {
    use super::*;

    /// What is stored reads back the same, scrubbed of the person and bounded to the newest
    /// lines.
    #[test]
    fn a_failure_log_is_kept_scrubbed_bounded_and_read_back_whole() -> Result<(), IncidentStoreError>
    {
        let scrubber = Scrubber::new(Some(r"C:\Users\anna"));
        let log = FailureLog::new(
            "INFO start\nERROR application_frame_failed cause_chain=open C:\\Users\\anna\\x.json: denied\n",
            2,
            FailureRuntime { version: "0.11.1".into(), windows: "10.0.26200".into() },
            &scrubber,
        );
        assert_eq!(
            log.text(),
            "INFO start\nERROR application_frame_failed cause_chain=open <user-home>\\x.json: denied\n"
        );
        assert_eq!(FailureLog::decode(log.encode().as_bytes())?, log);
        assert_eq!(log.runtime().version, "0.11.1");
        let long = "x".repeat(1000) + "\n";
        let big = FailureLog::new(&long.repeat(200), 0, FailureRuntime::default(), &scrubber);
        assert!(big.encode().len() <= FailureLog::MAX_BYTES);
        assert!(big.dropped() > 0 && big.text().starts_with('x'));
        assert!(FailureLog::decode(b"other_v1\nx\n").is_err());
        Ok(())
    }
}
