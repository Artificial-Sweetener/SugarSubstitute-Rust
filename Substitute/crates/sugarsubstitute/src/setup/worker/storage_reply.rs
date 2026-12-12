// SPDX-License-Identifier: AGPL-3.0-or-later
// Copyright (C) 2026 Artificial Sweetener and contributors
//! Encode a native storage failure for the installed version-one worker.
//! Only the two cache operations may ask the host to relieve storage pressure.

use serde_json::{Value, json};
use std::io::{Error, ErrorKind};

/// The operation fixes the vocabulary of its paired Node consumer.
#[derive(Clone, Copy, Debug)]
pub(super) enum StorageReply {
    Records,
    Metadata,
    Downloads,
}

impl StorageReply {
    /// Keep the native error number, without serializing paths or record contents.
    pub(super) fn failure(self, cause: &Error) -> Value {
        let code = match cause.kind() {
            ErrorKind::NotFound => "ENOENT",
            ErrorKind::AlreadyExists => "EEXIST",
            ErrorKind::PermissionDenied => "EACCES",
            ErrorKind::WouldBlock => "EBUSY",
            ErrorKind::Interrupted => "EINTR",
            ErrorKind::TimedOut => "ETIMEDOUT",
            ErrorKind::StorageFull if matches!(self, Self::Metadata | Self::Downloads) => "ENOSPC",
            _ => "EIO",
        };
        json!({"ok":false, "error":{"code":code, "osCode":cause.raw_os_error()}})
    }
}

#[cfg(test)]
mod tests {
    use super::*;

    /// Prove all three service replies including the record channel's closed vocabulary.
    #[test]
    fn storage_failure_vocabulary_and_native_cause() {
        for service in [StorageReply::Records, StorageReply::Metadata, StorageReply::Downloads] {
            for (kind, expected) in [
                (ErrorKind::NotFound, "ENOENT"),
                (ErrorKind::AlreadyExists, "EEXIST"),
                (ErrorKind::PermissionDenied, "EACCES"),
                (ErrorKind::WouldBlock, "EBUSY"),
                (ErrorKind::Interrupted, "EINTR"),
                (ErrorKind::TimedOut, "ETIMEDOUT"),
                (ErrorKind::InvalidData, "EIO"),
                (
                    ErrorKind::StorageFull,
                    if matches!(service, StorageReply::Records) { "EIO" } else { "ENOSPC" },
                ),
            ] {
                assert_eq!(
                    service.failure(&Error::new(kind, "private")),
                    json!({"ok":false, "error":{"code":expected,"osCode":null}})
                );
            }
            assert_eq!(service.failure(&Error::from_raw_os_error(5))["error"]["osCode"], 5);
        }
    }
}
