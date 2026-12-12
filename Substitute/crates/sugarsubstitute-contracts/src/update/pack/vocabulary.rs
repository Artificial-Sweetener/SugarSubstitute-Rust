// SPDX-License-Identifier: AGPL-3.0-or-later
// Copyright (C) 2026 Artificial Sweetener and contributors
//! Wire vocabulary for the version-one startup update report and durable trial records.
use serde::{Deserialize, Serialize};

/// One reason the install format rejects an archive, folder, record or transaction.
#[derive(Clone, Copy, Debug, Deserialize, Eq, PartialEq, Serialize)]
#[serde(rename_all = "kebab-case")]
pub enum ErrorCode {
    /// The download is not a readable zip.
    NotAZip,
    /// The archive holds no files.
    EmptyArchive,
    /// An archive member is encrypted.
    EncryptedMember,
    /// An archive member is a link, device or of a type its name contradicts.
    LinkMember,
    /// An entry name is absolute, escapes its root or is not portable.
    UnsafePath,
    /// An entry is Git metadata, a Windows device name or an ownership record.
    ReservedName,
    /// Two entries name the same path on a case-insensitive volume.
    DuplicateEntry,
    /// An entry sits inside a file entry.
    EntryConflict,
    /// A listing holds more entries than allowed.
    TooManyEntries,
    /// An archive expands beyond its bounds.
    TooLarge,
    /// The `.tracking` record is unreadable.
    TrackingUnreadable,
    /// The `.tracking` record exceeds its size bound.
    TrackingTooLarge,
    /// The folder or archive is not the expected node pack.
    PackIdentity,
    /// A transaction record is unreadable.
    StagedCorrupt,
    /// The installed folder changed since the update was planned.
    TargetChanged,
    /// An earlier update has not been settled.
    Busy,
}

impl ErrorCode {
    /// Return the shared spelling of this code.
    pub fn as_str(self) -> &'static str {
        match self {
            Self::NotAZip => "not-a-zip",
            Self::EmptyArchive => "empty-archive",
            Self::EncryptedMember => "encrypted-member",
            Self::LinkMember => "link-member",
            Self::UnsafePath => "unsafe-path",
            Self::ReservedName => "reserved-name",
            Self::DuplicateEntry => "duplicate-entry",
            Self::EntryConflict => "entry-conflict",
            Self::TooManyEntries => "too-many-entries",
            Self::TooLarge => "too-large",
            Self::TrackingUnreadable => "tracking-unreadable",
            Self::TrackingTooLarge => "tracking-too-large",
            Self::PackIdentity => "pack-identity",
            Self::StagedCorrupt => "staged-corrupt",
            Self::TargetChanged => "target-changed",
            Self::Busy => "busy",
        }
    }
}

/// Why a pack folder is left alone; spelled as in the shared vectors.
#[derive(Clone, Copy, Debug, Deserialize, Eq, PartialEq, Serialize)]
#[serde(rename_all = "kebab-case")]
pub enum NotOwnedReason {
    /// The folder does not exist.
    Missing,
    /// The folder is a Git checkout or worktree.
    GitCheckout,
    /// The folder has no `.tracking` or no pack metadata.
    NotRegistryInstall,
    /// The `.tracking` record is invalid.
    InvalidTracking,
    /// A tracked file differs from the published release.
    ChangedFiles,
}

impl NotOwnedReason {
    /// Return the shared spelling.
    pub fn as_str(self) -> &'static str {
        match self {
            Self::Missing => "missing",
            Self::GitCheckout => "git-checkout",
            Self::NotRegistryInstall => "not-registry-install",
            Self::InvalidTracking => "invalid-tracking",
            Self::ChangedFiles => "changed-files",
        }
    }
}

/// Why a previous version was restored; spelled as in the shared vectors.
#[derive(Clone, Copy, Debug, Deserialize, Eq, PartialEq, Serialize)]
#[serde(rename_all = "kebab-case")]
pub enum RestoreReason {
    /// The new version's backend never became ready.
    DidNotStart,
    /// The new version's first page failed.
    PageDidNotLoad,
    /// The replacement was interrupted.
    Interrupted,
}

impl RestoreReason {
    /// Return the shared spelling.
    pub fn as_str(self) -> &'static str {
        match self {
            Self::DidNotStart => "did-not-start",
            Self::PageDidNotLoad => "page-did-not-load",
            Self::Interrupted => "interrupted",
        }
    }

    /// Read the shared spelling.
    pub fn parse(spelling: &str) -> Option<Self> {
        [Self::DidNotStart, Self::PageDidNotLoad, Self::Interrupted]
            .into_iter()
            .find(|reason| reason.as_str() == spelling)
    }
}

/// The step of a startup update that failed; spelled for the update report.
#[derive(Clone, Copy, Debug, Deserialize, Eq, PartialEq, Serialize)]
#[serde(rename_all = "kebab-case")]
pub enum StartupStep {
    /// Deciding what to install.
    Checking,
    /// Downloading and verifying the archive.
    Downloading,
    /// Replacing the tracked files.
    Installing,
}

impl StartupStep {
    /// Return the report's spelling.
    pub fn as_str(self) -> &'static str {
        match self {
            Self::Checking => "checking",
            Self::Downloading => "downloading",
            Self::Installing => "installing",
        }
    }
}

impl StartupStep {
    /// The localized report line for this stage.
    pub fn label(
        self,
        words: &crate::localization::pack_updates::PackUpdateMessages,
    ) -> &'static str {
        words.steps[match self {
            Self::Checking => 0,
            Self::Downloading => 1,
            Self::Installing => 2,
        }]
    }
}

/// Restore and ownership use different reason sets on the same wire field.
#[derive(Clone, Debug, Deserialize, Eq, PartialEq, Serialize)]
#[serde(untagged)]
pub enum PackReason {
    /// A failed or interrupted trial.
    Restore(RestoreReason),
    /// A folder this updater cannot change.
    Ownership(NotOwnedReason),
    /// A newer producer's reason, retained without guessing its meaning.
    Unknown(String),
}

impl PackReason {
    /// Diagnostic spelling before redaction.
    pub fn as_str(&self) -> &str {
        match self {
            Self::Restore(reason) => reason.as_str(),
            Self::Ownership(reason) => reason.as_str(),
            Self::Unknown(text) => text,
        }
    }
}

/// A version-one refusal. Only positive version evidence identifies a legacy pack.
#[derive(Clone, Debug, Deserialize, Eq, PartialEq, Serialize)]
#[serde(rename_all = "kebab-case")]
pub enum PackCode {
    /// Storage failed.
    Io,
    /// The check could not run.
    Job,
    /// Download failed.
    Source,
    /// The archive differs from the offer.
    DigestMismatch,
    /// A pack predating release support has no description.
    OutdatedPack,
    /// The installed description is unavailable or malformed.
    ReleaseSource,
    /// The host could not initialize the described release sources.
    ReleaseSourceSetup,
    /// An installation refusal.
    #[serde(untagged)]
    Refused(ErrorCode),
    /// A future diagnostic, bounded by the report reader.
    #[serde(untagged)]
    Unknown(String),
}
impl PackCode {
    /// Diagnostic spelling before redaction.
    pub fn as_str(&self) -> &str {
        match self {
            Self::Io => "io",
            Self::Job => "job",
            Self::Source => "source",
            Self::DigestMismatch => "digest-mismatch",
            Self::OutdatedPack => "outdated-pack",
            Self::ReleaseSource => "release-source",
            Self::ReleaseSourceSetup => "release-source-setup",
            Self::Refused(code) => code.as_str(),
            Self::Unknown(value) => value,
        }
    }
}
