// SPDX-License-Identifier: AGPL-3.0-or-later
// Copyright (C) 2026 Artificial Sweetener and contributors
//! Shared inert native installation for signed installer and preparation-worker qualification.
use crate::{
    durable_storage::files::Directory,
    setup_storage::{
        existing::fixture,
        test_package::{self, repository::SignedPackage},
        test_worker::TestResult,
        *,
    },
};
use std::{
    path::{Path, PathBuf},
    sync::Arc,
};
use sugarsubstitute_contracts::execution::JobContext;
use sugarsubstitute_update::fixture::NOW;
type Failure = Box<dyn std::error::Error + Send + Sync>;

/// Supply a health result through the real native run owner for inert prepared test payloads.
/// This fixture boundary starts no process and does not qualify executable readiness.
pub(crate) fn accept_pending(root: &Path, context: &JobContext) -> TestResult {
    let store = Arc::new(SelectionStore::open(root, context)?);
    let mut run = InstallationRun::acquire(store.clone(), context)?;
    let trial = run.begin_trial(&store.load(context)?.ok_or("Selection missing")?, context)?;
    run.accept(&trial, context)?;
    Ok(())
}

/// Judge `times` trials of the signed release `sequence` bad through the real native run owner,
/// as a host crashing at startup would. The trials use inert generations that are never started.
pub(crate) fn strike_release(
    root: &Path,
    sequence: u64,
    times: u64,
    context: &JobContext,
) -> TestResult {
    use sugarsubstitute_contracts::installation::{
        BadTrial, Generation, GenerationId, PackageDigest, PreparationIntent, SignedRelease,
        TrialVerdict,
    };
    let store = Arc::new(SelectionStore::open(root, context)?);
    let mut record = store.load(context)?.ok_or("Selection missing")?;
    for attempt in 1..=times {
        let generation = Generation {
            id: GenerationId::new(format!("{:032x}", 0xbad0 + attempt))?,
            package: PackageDigest::new("d".repeat(64))?,
            release: SignedRelease::new(format!("{sequence}.0.0"), sequence)?,
        };
        let now = store.strike_clock().now()?;
        let staging = record.prepare(generation.clone(), PreparationIntent::Repair, now)?;
        store.compare_exchange(&record, &staging, context)?;
        let prepared = staging.prepared(&generation)?;
        store.compare_exchange(&staging, &prepared, context)?;
        let mut run = InstallationRun::acquire(store.clone(), context)?;
        let trial = run.begin_trial(&prepared, context)?;
        record = run.finish_trial(&trial, TrialVerdict::Bad(BadTrial::Crashed), context)?;
    }
    Ok(())
}

/// Existing native choices and exact package bytes; no payload in this fixture is executed.
pub(crate) struct Fixture {
    pub(crate) installation: tempfile::TempDir,
    pub(crate) workspace: tempfile::TempDir,
    pub(crate) source: PathBuf,
    pub(crate) original: PathBuf,
    pub(crate) archive: Vec<u8>,
}
impl Fixture {
    /// Create actual preserved startup choices and a complete inert application archive.
    pub(crate) fn new(context: &JobContext) -> Result<Self, Failure> {
        Self::with_distribution(test_package::distribution()?, context)
    }

    /// Install a caller-selected inert package through the same signed import boundary.
    pub(crate) fn with_distribution(
        distribution: (Vec<u8>, Vec<u8>),
        context: &JobContext,
    ) -> Result<Self, Failure> {
        let installation = tempfile::tempdir()?;
        let workspace = tempfile::tempdir()?;
        let directory = Directory::open(installation.path(), false)?;
        let original = fixture::installed(&directory, context)?;
        let (manifest, compressed) = distribution;
        let archive = test_package::seal(&manifest, &compressed);
        let source = workspace.path().join("setup.exe");
        std::fs::write(&source, [b"inert installer prefix".as_slice(), &archive].concat())?;
        Ok(Self { installation, workspace, source, original, archive })
    }

    /// Exercise the public signed offline import with this fixture's original paths.
    pub(crate) fn import(
        &self,
        signed: SignedPackage,
        context: &JobContext,
    ) -> Result<SignedInstallation, TrustFailure> {
        self.import_from(&self.source, signed, context)
    }

    /// Write an installer that carries `archive`, as a later release ships its own.
    pub(crate) fn installer(&self, name: &str, archive: &[u8]) -> std::io::Result<PathBuf> {
        let source = self.workspace.path().join(name);
        std::fs::write(&source, [b"inert installer prefix".as_slice(), archive].concat())?;
        Ok(source)
    }

    /// Exercise the public signed offline import of the installer at `executable`.
    pub(crate) fn import_from(
        &self,
        executable: &std::path::Path,
        signed: SignedPackage,
        context: &JobContext,
    ) -> Result<SignedInstallation, TrustFailure> {
        InstallationSession::maintain(self.installation.path(), context)?.import_installer(
            InstallerSource {
                repository: [92; 32],
                trusted_root: &signed.root,
                roots: &[],
                metadata: signed.metadata.metadata(),
                descriptor: &signed.descriptor,
                executable,
            },
            signed.request,
            crate::setup_storage::BundleSource::Extract(self.workspace.path()),
            || NOW,
            context,
        )
    }

    /// Check authored configuration and the absence of unexpected ComfyUI provisioning.
    pub(crate) fn preserved(&self) -> TestResult {
        assert_eq!(
            std::fs::read(self.original.join(crate::setup_storage::generation_names::STARTUP))?,
            b"schema_version = 1\r\n# User customization\r\n[backend]\r\nport = 9191\r\n"
        );
        assert!(!self.installation.path().join("external-comfy").exists());
        assert!(!self.installation.path().join("python.exe").exists());
        Ok(())
    }
}
