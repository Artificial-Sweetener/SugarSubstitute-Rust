// SPDX-License-Identifier: AGPL-3.0-or-later
// Copyright (C) 2026 Artificial Sweetener and contributors
//! A release's saved language is read through its pinned folder.
use super::*;
use crate::setup_storage::test_worker::{self, TestResult};

/// The release's saved language is read; a release without valid settings reports why.
#[test]
fn a_releases_saved_language_is_read_and_damaged_settings_are_reported() -> TestResult {
    test_worker::run(|context, _| {
        let temporary = tempfile::tempdir()?;
        let installed = "a".repeat(32);
        let release = temporary.path().join("releases").join(&installed);
        let _directory = Directory::open(&release, true)?;
        let document = sugarsubstitute_configuration::initial::external(
            &temporary.path().join("comfy"),
            &temporary.path().join("comfy").join("python.exe"),
            &temporary.path().join("outputs"),
            "ja",
        )?;
        files::write_new(&release.join("startup.local.toml"), document.as_bytes())?;
        let generation = GenerationId::new(installed)?;
        assert_eq!(saved_locale(temporary.path(), &generation, context)?.as_str(), "ja");
        let absent = GenerationId::new("b".repeat(32))?;
        assert!(saved_locale(temporary.path(), &absent, context).is_err());
        let damaged = temporary.path().join("releases").join("c".repeat(32));
        let _damaged = Directory::open(&damaged, true)?;
        files::write_new(&damaged.join("startup.local.toml"), b"schema_version = 99")?;
        let damaged = GenerationId::new("c".repeat(32))?;
        assert!(saved_locale(temporary.path(), &damaged, context).is_err());
        Ok(())
    })
}
