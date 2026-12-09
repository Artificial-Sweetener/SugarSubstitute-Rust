// SPDX-License-Identifier: AGPL-3.0-or-later
// Copyright (C) 2026 Artificial Sweetener and contributors

//! Build the setup program's provisioning worker and typecheck its adapter.

use std::{path::Path, process::Command};

use crate::error::{Failure, Result};

/// The worker is built from the pinned upstream sources, then checked against their types.
const STEPS: [&str; 2] = ["build.mjs", "typecheck.mjs"];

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
    // The build applies patches with git, which applies them only outside a repository's tree.
    let build = std::env::temp_dir().join("sugarsubstitute-installer-typecheck");
    match std::fs::remove_dir_all(&build) {
        Err(error) if error.kind() != std::io::ErrorKind::NotFound => {
            return Err(Failure::external("clear the installer typecheck build", error));
        }
        _ => {}
    }
    for step in STEPS {
        eprintln!("node installer/{step}");
        let status = Command::new("node")
            .current_dir(&installer)
            .arg(step)
            .env("SUBSTITUTE_INSTALLER_BUILD", &build)
            .status()
            .map_err(|error| Failure::external("launch node", error))?;
        if !status.success() {
            return Err(Failure::Process {
                command: format!("node installer/{step}"),
                code: status.code(),
            });
        }
    }
    Ok(())
}
