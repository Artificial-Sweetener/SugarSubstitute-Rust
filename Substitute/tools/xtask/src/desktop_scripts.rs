// SPDX-License-Identifier: AGPL-3.0-or-later
// Copyright (C) 2026 Artificial Sweetener and contributors

//! Run the Node harnesses over the scripts the desktop host puts into the page.

use std::path::Path;

use crate::{error::Result, node};

/// Where the harnesses live, from the workspace root.
const CRATE: &str = "crates/sugarsubstitute-desktop";

/// Each harness executes the production script with only the browser and native boundaries
/// faked; the conformance harness plays the SugarCubes kit against the host's recorded answers.
const HARNESSES: [&[&str]; 4] = [
    &["--test", "tests/panel_bridge.mjs"],
    &["--test", "tests/session_bridge.mjs"],
    &["--experimental-vm-modules", "--no-warnings", "--test", "tests/frontend_startup_probe.mjs"],
    &[
        "--experimental-transform-types",
        "--no-warnings",
        "--import",
        "./tests/typescript_resolution.mjs",
        "--test",
        "tests/host_conformance.mjs",
    ],
];

/// Run every harness where verification has Node: on Windows, beside the installer's tests.
pub(crate) fn test(root: &Path) -> Result<()> {
    if !cfg!(windows) {
        return Ok(());
    }
    let desktop = root.join(CRATE);
    for harness in HARNESSES {
        node::run(&desktop, harness, None)?;
    }
    Ok(())
}

#[cfg(test)]
mod tests {
    use super::*;
    use crate::error::Failure;

    /// A harness nobody runs proves nothing, so every Node test file beside the crate is listed.
    #[test]
    fn every_node_test_of_the_desktop_crate_is_run() -> Result<()> {
        let tests = Path::new(env!("CARGO_MANIFEST_DIR")).join("../..").join(CRATE).join("tests");
        let mut found = Vec::new();
        for entry in std::fs::read_dir(&tests)
            .map_err(|error| Failure::external("list the desktop harnesses", error))?
        {
            let path =
                entry.map_err(|error| Failure::external("read a desktop harness", error))?.path();
            if path.extension().is_none_or(|extension| extension != "mjs") {
                continue;
            }
            let source = std::fs::read_to_string(&path)
                .map_err(|error| Failure::external("read a desktop harness", error))?;
            if source.contains("from 'node:test'") {
                found.push(format!(
                    "tests/{}",
                    path.file_name().and_then(|name| name.to_str()).unwrap_or_default()
                ));
            }
        }
        found.sort();
        let mut run: Vec<String> = HARNESSES
            .iter()
            .filter_map(|harness| harness.last().map(|file| (*file).to_owned()))
            .collect();
        run.sort();
        assert_eq!(found, run);
        for harness in HARNESSES {
            assert!(harness.contains(&"--test"));
        }
        Ok(())
    }
}
