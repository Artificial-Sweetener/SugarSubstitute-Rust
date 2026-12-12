// SPDX-License-Identifier: AGPL-3.0-or-later
// Copyright (C) 2026 Artificial Sweetener and contributors
//! Read the presentation language a release's saved settings choose.
//!
//! The launcher reports its own failures before the application has read any settings. It reads
//! only this language, so its report speaks the language the person chose.
use super::check;
use crate::durable_storage::files::{self, Directory};
use std::{io, path::Path};
use sugarsubstitute_configuration::startup::{
    MAX_STARTUP_CONFIGURATION_BYTES, parse_startup_configuration,
};
use sugarsubstitute_contracts::{
    configuration::LocaleId, execution::JobContext, installation::GenerationId,
};

/// The language saved in `<installation>\releases\<generation>\startup.local.toml`.
///
/// Runs on an admitted storage worker. The release folder is opened through its pinned
/// ancestors, so the folder cannot be replaced during the read.
/// # Errors
/// The settings file is absent, unreadable, larger than its bound or not a valid startup
/// document; the original cause is preserved.
pub fn saved_locale(
    installation: &Path,
    generation: &GenerationId,
    context: &JobContext,
) -> io::Result<LocaleId> {
    check(context)?;
    let release = Directory::open(&installation.join("releases").join(generation.as_str()), false)?;
    let mut settings = release.read(crate::setup_storage::generation_names::STARTUP)?;
    let bytes = files::read_bounded(&mut settings, MAX_STARTUP_CONFIGURATION_BYTES)?;
    check(context)?;
    let configuration = parse_startup_configuration(&bytes).map_err(io::Error::other)?;
    Ok(configuration.presentation().locale())
}

#[cfg(test)]
#[path = "saved_locale/tests.rs"]
mod tests;
