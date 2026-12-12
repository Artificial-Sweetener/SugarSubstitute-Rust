// SPDX-License-Identifier: AGPL-3.0-or-later
// Copyright (C) 2026 Artificial Sweetener and contributors
//! Generation names reserved from package payloads. Only listed records and
//! interrupted stage names enter retirement. Capture has its own lifecycle.

use super::bundle::PAYLOAD_STAGE;
use crate::durable_storage::files;

/// Bundle inventory published during extraction.
pub(super) const BUNDLE_MANIFEST: &str = "setup-manifest.json";
/// Generation initialization proof, removed last.
pub(super) const MARKER: &str = "setup-generation.json";
/// Retained authenticated package inventory, removed after its payload.
pub(super) const INSTALLED_MANIFEST: &str = "application-package.json";
/// Completion of runtime preparation.
pub(super) const READY: &str = "installation-ready.json";
/// Signed update identity for the installed application.
pub(super) const APPLICATION_UPDATE: &str = "application-update-v1.record";
/// Selection's binding to the installation and directory.
pub(super) const AUTHORIZATION: &str = "installation-authorization-v1.record";
/// Startup configuration transferred by setup.
pub(super) const STARTUP: &str = "startup.local.toml";
/// Descriptor bound to that configuration.
pub(super) const LAUNCH: &str = "sugarsubstitute-launch.local.json";
/// Historical installation entry.
pub(super) const SHORTCUT: &str = "SugarSubstitute.lnk";
/// Protected offline receipt published by the trust writer.
pub(crate) const UPDATE_RECEIPT_FILE: &str = "update-receipt.record";
/// Offline receipt publication attempts.
pub(crate) const UPDATE_RECEIPT_STAGE: &str = ".update-receipt-stage-";
/// Entry publication attempts before the OS-generated suffix.
pub(super) const ENTRY_STAGE: &str = ".setup-entry-stage";
/// Identity-bound publication journal and stages.
pub(super) const PUBLICATION_PREFIX: &str = ".substitute-publication-";

/// Ordinary records may retire before the package inventory and marker.
pub(super) const RECORDS: [&str; 8] = [
    BUNDLE_MANIFEST,
    READY,
    APPLICATION_UPDATE,
    AUTHORIZATION,
    STARTUP,
    LAUNCH,
    SHORTCUT,
    UPDATE_RECEIPT_FILE,
];

/// Include the separator inserted by the durable storage attempt allocator.
pub(super) fn stage_prefixes() -> [String; 5] {
    [
        format!("{PAYLOAD_STAGE}-"),
        format!("{}-", files::IMMUTABLE_STAGE),
        format!("{ENTRY_STAGE}-"),
        PUBLICATION_PREFIX.to_owned(),
        UPDATE_RECEIPT_STAGE.to_owned(),
    ]
}

/// Refuse file or subtree collisions even when the payload only differs in case.
pub(super) fn reserved(first: &str) -> bool {
    RECORDS
        .into_iter()
        .chain([INSTALLED_MANIFEST, MARKER, "capture"])
        .any(|name| name.eq_ignore_ascii_case(first))
        || (first.starts_with('.')
            && stage_prefixes().iter().any(|prefix| first.to_ascii_lowercase().starts_with(prefix)))
}

#[cfg(test)]
mod tests {
    use super::*;

    /// Pin the separate authorization and cleanup roles for each writer.
    #[test]
    fn every_generation_writer_has_a_reserved_destination() {
        for name in RECORDS.into_iter().chain([INSTALLED_MANIFEST, MARKER, "capture"]) {
            assert!(reserved(&name.to_ascii_uppercase()));
            assert!(!reserved(&format!("{name}.bak")));
        }
        for prefix in stage_prefixes() {
            assert!(reserved(&format!("{prefix}attempt")));
        }
    }
}
