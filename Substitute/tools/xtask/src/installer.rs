// SPDX-License-Identifier: AGPL-3.0-or-later
// Copyright (C) 2026 Artificial Sweetener and contributors

//! Build the setup program's provisioning worker, typecheck its adapter and run its tests.

use std::path::{Path, PathBuf};

use crate::{
    error::{Failure, Result, require},
    node,
};

/// The worker is built from the pinned upstream sources, then checked against their types.
const STEPS: [&str; 2] = ["build.mjs", "typecheck.mjs"];

/// The worker's tests start it under the checksum-pinned runtime the setup program ships.
const RUNTIME: &str = "prepare-runtime.mjs";

/// The build applies patches with git, which applies them only outside a repository's tree.
fn build_directory() -> PathBuf {
    std::env::temp_dir().join("sugarsubstitute-installer-typecheck")
}

/// Typecheck the provisioning adapter where the setup program ships.
pub(crate) fn typecheck(root: &Path) -> Result<()> {
    if !cfg!(windows) {
        return Ok(());
    }
    let installer = root.join("installer");
    if !installer.join("node_modules").is_dir() {
        return Err(Failure::Policy(
            "run `npm ci` in Substitute/installer; the installer typecheck needs its pinned packages"
                .into(),
        ));
    }
    let build = build_directory();
    match std::fs::remove_dir_all(&build) {
        Err(error) if error.kind() != std::io::ErrorKind::NotFound => {
            return Err(Failure::external("clear the installer typecheck build", error));
        }
        _ => {}
    }
    for step in STEPS {
        node::run(&installer, &[step], Some(&build))?;
    }
    Ok(())
}

/// Run the installer's tests over the worker [`typecheck`] built, where the setup program ships.
pub(crate) fn test(root: &Path) -> Result<()> {
    if !cfg!(windows) {
        return Ok(());
    }
    let installer = root.join("installer");
    let manifest = std::fs::read_to_string(installer.join("package.json"))
        .map_err(|error| Failure::external("read the installer manifest", error))?;
    let tests = test_arguments(&manifest)?;
    let build = build_directory();
    node::run(&installer, &[RUNTIME], Some(&build))?;
    node::run(&installer, &tests, Some(&build))
}

/// The arguments `npm test` gives Node, so the manifest stays the one owner of what the tests are.
fn test_arguments(manifest: &str) -> Result<Vec<String>> {
    let manifest: serde_json::Value = serde_json::from_str(manifest)
        .map_err(|cause| Failure::external("parse the installer manifest", cause))?;
    let script = manifest
        .pointer("/scripts/test")
        .and_then(serde_json::Value::as_str)
        .ok_or_else(|| Failure::Policy("installer: package.json declares no test script".into()))?;
    let arguments: Vec<String> = script
        .strip_prefix("node ")
        .unwrap_or_default()
        .split_whitespace()
        .map(String::from)
        .collect();
    require(
        arguments.first().is_some_and(|first| first == "--test")
            && arguments.len() > 1
            && !script.contains(['&', '|', ';', '<', '>', '"', '\'', '$', '%']),
        "installer: the test script must be one `node --test <files>` invocation without shell syntax",
    )?;
    Ok(arguments)
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn the_installer_manifest_names_its_tests_as_one_node_invocation() -> Result<()> {
        let manifest = include_str!("../../../installer/package.json");
        let arguments = test_arguments(manifest)?;
        assert_eq!(arguments[0], "--test");
        assert!(arguments[1..].iter().all(|file| file.ends_with(".test.mjs")));
        Ok(())
    }

    #[test]
    fn a_test_script_that_is_not_one_plain_node_test_run_is_refused() {
        for script in [
            "node --test tests/*.test.mjs && node extra.mjs",
            "node --test tests/*.test.mjs | tee log",
            "node --test",
            "node tests/worker.test.mjs",
            "npm run other",
            "node --test \"tests/a b.test.mjs\"",
            "node --test tests/%NAME%.test.mjs",
            "",
        ] {
            let manifest = serde_json::json!({ "scripts": { "test": script } }).to_string();
            assert!(test_arguments(&manifest).is_err(), "accepted {script:?}");
        }
        for manifest in ["{}", r#"{"scripts":{}}"#, r#"{"scripts":{"test":7}}"#, "not json"] {
            assert!(test_arguments(manifest).is_err(), "accepted {manifest}");
        }
    }
}
