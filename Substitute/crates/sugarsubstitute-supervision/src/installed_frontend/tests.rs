// SPDX-License-Identifier: AGPL-3.0-or-later
// Copyright (C) 2026 Artificial Sweetener and contributors
//! Reject ambiguous installed claims, hostile paths and incomplete inventories without filesystem effects.
use super::*;
mod ownership;
type TestResult = Result<(), Box<dyn std::error::Error>>;
#[test]
fn metadata_requires_exact_distribution_and_single_version() -> TestResult {
    assert_eq!(
        manifest::distribution_version(b"Name: comfyui_frontend_package\nVersion: 1.47.11\n\n")?,
        "1.47.11"
    );
    for bytes in [
        b"Name: other\nVersion: 1\n".as_slice(),
        b"Name: comfyui_frontend_package\nVersion: 1\nVersion: 2\n",
        b"Name: comfyui_frontend_package\nName: comfyui_frontend_package\nVersion: 1\n",
        b"Name: comfyui_frontend_package\nVersion: \n",
    ] {
        assert!(manifest::distribution_version(bytes).is_err());
    }
    Ok(())
}
#[test]
fn cube_metadata_uses_complete_toml_duplicate_rejection() -> TestResult {
    assert_eq!(
        manifest::cube_version(b"[project]\nname='SugarCubes'\nversion='0.15.0'\n")?,
        "0.15.0"
    );
    for text in [
        "[project]\nname='SugarCubes'\nversion='1'\nversion='2'\n",
        "[project]\nname='other'\nversion='1'\n",
        "[project]\nname='SugarCubes'\nversion=1\n",
    ] {
        assert!(manifest::cube_version(text.as_bytes()).is_err());
    }
    Ok(())
}
#[test]
fn cube_web_directory_is_literal_and_has_one_supported_declaration() -> TestResult {
    manifest::cube_web_directory(b"WEB_DIRECTORY = \"web\"\n")?;
    for text in [
        "WEB_DIRECTORY = other()",
        "WEB_DIRECTORY = '../web'",
        "WEB_DIRECTORY = 'web'\nWEB_DIRECTORY = 'web'",
        "xWEB_DIRECTORY = 'web'",
    ] {
        assert!(manifest::cube_web_directory(text.as_bytes()).is_err());
    }
    Ok(())
}
#[test]
fn asset_urls_reject_traversal_and_escape_literal_unicode() -> TestResult {
    assert_eq!(manifest::asset_url("assets/糖 image.png", false)?, "/assets/%E7%B3%96%20image.png");
    assert_eq!(manifest::asset_url("lib/index.js", true)?, "/extensions/SugarCubes/lib/index.js");
    for path in ["../x", "a/../x", "a\\x", "a?x", "a%2fx", "a//x", "a:x", "a\nx"] {
        assert!(manifest::asset_url(path, false).is_err());
    }
    Ok(())
}
fn inventory() -> FrontendSourceManifest {
    FrontendSourceManifest {
        frontend: "1".into(),
        cube: "1".into(),
        assets: Vec::new(),
        cube_paths: Vec::new(),
        script: "E:\\fixture\\main.py".into(),
        script_hash: [1; 32],
    }
}
fn asset(path: &str, id: u8, bytes: u64) -> FrontendAsset {
    FrontendAsset { path: path.into(), bytes, hash: [1; 32], identity: [id; 24] }
}
#[test]
fn duplicate_paths_and_file_identity_aliases_cannot_double_count_sources() -> TestResult {
    let mut value = inventory();
    manifest::enroll(&mut value, asset("/a.js", 1, 1), false)?;
    assert!(manifest::enroll(&mut value, asset("/a.js", 2, 1), false).is_err());
    assert!(manifest::enroll(&mut value, asset("/b.js", 1, 1), false).is_err());
    assert_eq!(value.assets.len(), 1);
    Ok(())
}
#[test]
fn an_installation_of_any_size_is_enrolled() -> TestResult {
    let mut value = inventory();
    // Far larger than any frontend: 200 files of 64 GiB each.
    for id in 1..=200 {
        manifest::enroll(&mut value, asset(&format!("/{id}"), id, 64 * 1024 * 1024 * 1024), false)?;
    }
    assert_eq!(value.assets.len(), 200);
    Ok(())
}
#[test]
fn only_enrolled_cube_javascript_is_required_in_extensions() -> TestResult {
    let mut value = inventory();
    manifest::enroll(&mut value, asset("/extensions/SugarCubes/a.js", 1, 1), true)?;
    manifest::enroll(&mut value, asset("/extensions/SugarCubes/a.png", 2, 1), true)?;
    manifest::enroll(&mut value, asset("/assets/b.js", 3, 1), false)?;
    assert_eq!(value.cube_paths, ["/extensions/SugarCubes/a.js"]);
    Ok(())
}
#[test]
fn source_locations_reject_relative_nul_and_excess_retained_capacity() {
    use std::path::PathBuf;
    let valid = || PathBuf::from("E:\\fixture");
    for invalid in
        [PathBuf::from("relative"), PathBuf::from("E:\\x\0y"), PathBuf::with_capacity(256 * 1024)]
    {
        assert!(FrontendInstallationInput::new(invalid, valid(), valid(), valid()).is_err());
    }
}

#[test]
fn exact_selection_checks_each_path_without_qualifying_an_inspection() -> TestResult {
    fn selection(paths: [&str; 4]) -> Result<FrontendInstallationInput, FrontendSourceError> {
        FrontendInstallationInput::new(
            paths[0].into(),
            paths[1].into(),
            paths[2].into(),
            paths[3].into(),
        )
    }
    let paths = [
        r"E:\selection\Package",
        r"E:\selection\METADATA",
        r"E:\selection\SugarCubes",
        r"E:\selection\backend.py",
    ];
    let original = selection(paths)?;
    let reissued = original.try_reissue()?;
    assert!(original.same_selection(&reissued));
    assert!(reissued.same_selection(&original));
    let mut owner = InstalledFrontendOwner::new(original);
    assert!(owner.matches_selection(&reissued));
    assert!(owner.take_inspection()?.is_none());
    for (index, different) in [
        r"E:\selection\PACKAGE",
        r"E:\selection\OTHER-METADATA",
        r"E:\selection\OtherCube",
        r"E:\selection\other.py",
    ]
    .into_iter()
    .enumerate()
    {
        let mut changed = paths;
        changed[index] = different;
        let changed = selection(changed)?;
        assert!(!reissued.same_selection(&changed));
        assert!(!changed.same_selection(&reissued));
        assert!(!owner.matches_selection(&changed));
    }
    for package in [r"E:/selection/Package", r"E:\selection\.\Package"] {
        let mut changed = paths;
        changed[0] = package;
        let changed = selection(changed)?;
        assert!(!reissued.same_selection(&changed));
        assert!(!owner.matches_selection(&changed));
    }
    assert!(owner.matches_selection(&reissued));
    assert!(owner.take_inspection()?.is_none());
    assert!(crate::registry::lock(&owner.shared.retained).is_none());
    Ok(())
}

/// The installed labels must survive both lifecycle transport and page readiness.
#[test]
fn installed_labels_match_readiness_admission() {
    for label in ["1.2.3-rc_2+cpu", &"a".repeat(64), &"a".repeat(65), "1.2 β", "1/2", ""] {
        let admitted = sugarsubstitute_contracts::startup::validate_frontend_version(label).is_ok();
        let metadata = format!("Name: comfyui-frontend-package\nVersion: {label}\n");
        let project = format!("[project]\nname='SugarCubes'\nversion='{label}'\n");
        assert_eq!(manifest::distribution_version(metadata.as_bytes()).is_ok(), admitted);
        assert_eq!(manifest::cube_version(project.as_bytes()).is_ok(), admitted);
    }
}
