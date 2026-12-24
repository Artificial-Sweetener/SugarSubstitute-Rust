// SPDX-License-Identifier: AGPL-3.0-or-later
// Copyright (C) 2026 Artificial Sweetener and contributors

//! Run repository scripts under Node and preserve their failure status.

use std::{path::Path, process::Command};

use crate::error::{Failure, Result};

/// Invoke Node in `directory` through an argument list. `build` is the installer's artifact
/// directory, given to the scripts that read or fill it.
pub(crate) fn run<S: AsRef<str>>(
    directory: &Path,
    arguments: &[S],
    build: Option<&Path>,
) -> Result<()> {
    let arguments: Vec<&str> = arguments.iter().map(AsRef::as_ref).collect();
    let command = format!(
        "node {} (in {})",
        arguments.join(" "),
        directory.file_name().and_then(|name| name.to_str()).unwrap_or_default()
    );
    eprintln!("{command}");
    let mut node = Command::new("node");
    node.current_dir(directory).args(&arguments);
    if let Some(build) = build {
        node.env("SUBSTITUTE_INSTALLER_BUILD", build);
    }
    let status = node.status().map_err(|error| Failure::external("launch node", error))?;
    if status.success() { Ok(()) } else { Err(Failure::Process { command, code: status.code() }) }
}
