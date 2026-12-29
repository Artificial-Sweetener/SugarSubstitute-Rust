// SPDX-License-Identifier: AGPL-3.0-or-later
// Copyright (C) 2026 Artificial Sweetener and contributors
//! Prove that cache work takes turns with another opened scope instead of failing beside it.
//!
//! The test thread stands in for another scope in the middle of an admission: it holds the
//! `writer` lock, the scanned entry's lease and one record. The job's wait is a kernel lock
//! request, so it resumes on release with its clock never advanced.
use super::*;
use crate::setup_storage::test_worker::driven::{Driver, Handoff, JOB_DEADLINE, run_driven};
use std::{fs::OpenOptions, os::windows::fs::OpenOptionsExt};

const NAMESPACE: Namespace = Namespace::ComfyOutputs;
const RESERVATION: u64 = 48 * 1024 * 1024;
/// The job's entries exist and the other scope may start.
const READY: u32 = 1;
/// The other scope holds its turn.
const HELD: u32 = 2;

/// Work one job does while another scope of the same cache has its turn.
#[derive(Clone, Copy, Debug, Eq, PartialEq)]
enum Work {
    /// Open the same cache again, as each workspace save does.
    Open,
    /// Look up a stored picture.
    Find,
    /// Reserve room for a new picture.
    Admit,
    /// Record a file of a picture being received.
    Write,
    /// Make a received picture available.
    Publish,
    /// Apply retention and budgets.
    Maintain,
}

/// What another scope keeps open while it examines the entries.
struct Turn {
    _writer: File,
    _lease: Option<File>,
    _record: File,
}
impl Turn {
    /// Hold the exclusion and the one stored entry, whose lease is free unless `pinned`.
    fn hold(root: &Path, pinned: bool) -> io::Result<Self> {
        let scope = root.join(DIRECTORY);
        let writer = OpenOptions::new()
            .read(true)
            .write(true)
            .share_mode(0x1 | 0x2)
            .open(scope.join("writer"))?;
        writer.try_lock().map_err(io::Error::other)?;
        let entry = std::fs::read_dir(scope.join(NAMESPACE.directory()))?
            .next()
            .ok_or_else(|| io::Error::other("Cache entry absent"))??
            .path();
        let mut lease = OpenOptions::new();
        lease.read(true).write(true).share_mode(0);
        Ok(Self {
            _writer: writer,
            _lease: if pinned { None } else { Some(lease.open(entry.join("lease"))?) },
            _record: OpenOptions::new().read(true).share_mode(0x1).open(entry.join("record"))?,
        })
    }
}

/// Run `work` while another scope has its turn, which ends by release or the job's cancellation.
fn beside(work: Work, cancel: bool) -> TestResult {
    let root = tempfile::tempdir()?;
    let path = root.path().to_path_buf();
    let receiving = matches!(work, Work::Write | Work::Publish);
    run_driven(
        RESERVATION,
        move |context, handoff: &Handoff| {
            let cache = open(&path, 4096, context)?;
            let key = storage_key(b"shown picture");
            let mut entry = cache.clone().fresh(NAMESPACE, &key, 16, 100, context)?;
            entry.write("picture", b"pixels", context)?;
            let mut entry = if receiving {
                Some(entry)
            } else {
                drop(entry.publish(context)?);
                None
            };
            handoff.reach(READY);
            handoff.wait(HELD);
            let done = match (work, entry.take()) {
                (Work::Write, Some(mut entry)) => entry.write("second", b"more", context),
                (Work::Publish, Some(entry)) => entry.publish(context).map(drop),
                (Work::Open, _) => open(&path, 4096, context).map(|_| ()),
                (Work::Find, _) => {
                    cache.clone().find(NAMESPACE, &key, 101, context).and_then(|found| {
                        found.map(drop).ok_or_else(|| io::ErrorKind::NotFound.into())
                    })
                }
                (Work::Admit, _) => cache
                    .clone()
                    .fresh(NAMESPACE, &storage_key(b"next picture"), 16, 101, context)
                    .map(|_| ()),
                (Work::Maintain, _) => cache.maintain(101, context).map(|_| ()),
                (Work::Write | Work::Publish, None) => Err(io::Error::other("Entry absent")),
            };
            match done {
                Ok(()) if !cancel => Ok(()),
                Err(cause) if cancel && cause.kind() == io::ErrorKind::Interrupted => Ok(()),
                other => Err(format!("{work:?} beside another scope ended with {other:?}").into()),
            }
        },
        |driver: &Driver<'_>| {
            driver.handoff.wait(READY);
            let turn = Turn::hold(root.path(), receiving);
            driver.handoff.reach(HELD);
            let turn = turn?;
            driver.paused(JOB_DEADLINE)?;
            if cancel {
                driver.cancel();
                driver.handoff.wait(u32::MAX);
            }
            drop(turn);
            Ok(())
        },
    )
}

#[test]
fn opening_the_cache_waits_for_another_scope() -> TestResult {
    beside(Work::Open, false)
}
#[test]
fn a_lookup_waits_for_another_scope() -> TestResult {
    beside(Work::Find, false)
}
#[test]
fn an_admission_waits_for_another_scope() -> TestResult {
    beside(Work::Admit, false)
}
#[test]
fn a_recorded_file_waits_for_another_scope() -> TestResult {
    beside(Work::Write, false)
}
#[test]
fn a_publication_waits_for_another_scope() -> TestResult {
    beside(Work::Publish, false)
}
#[test]
fn maintenance_waits_for_another_scope() -> TestResult {
    beside(Work::Maintain, false)
}
#[test]
fn cancelling_a_job_ends_its_wait_for_another_scope() -> TestResult {
    for work in [Work::Find, Work::Admit, Work::Publish] {
        beside(work, true)?;
    }
    Ok(())
}

/// A picture is received by one job while the workspace save looks up the same picture.
#[test]
fn a_published_picture_is_readable_from_another_scope_at_once() -> TestResult {
    worker::run_reserved(RESERVATION, |context, _| {
        let root = tempfile::tempdir()?;
        let key = storage_key(b"shown picture");
        let mut entry =
            open(root.path(), 4096, context)?.fresh(NAMESPACE, &key, 16, 100, context)?;
        entry.write("picture", b"pixels", context)?;
        let _reader = entry.publish(context)?;
        let found = open(root.path(), 4096, context)?
            .find(NAMESPACE, &key, 101, context)?
            .ok_or("Published picture absent")?;
        assert_eq!(found.read("picture", context)?.read_bounded(16)?, b"pixels");
        Ok(())
    })
}
