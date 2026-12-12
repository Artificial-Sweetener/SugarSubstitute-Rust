// SPDX-License-Identifier: AGPL-3.0-or-later
// Copyright (C) 2026 Artificial Sweetener and contributors
//! Publish desktop startup contracts after SugarCubes configures its model-root owner.
use super::*;
pub(super) fn write(
    root: &Path,
    selection: &Selection,
    runtime: &RuntimePaths,
    cube: &Path,
) -> io::Result<()> {
    let configuration = root.join(crate::setup_storage::generation_names::STARTUP);
    let startup = match (selection.mode.as_str(), &selection.python_preferences) {
        ("managed", None) => sugarsubstitute_configuration::initial::installation_owned(
            &runtime.directory,
            &runtime.python,
            &sugarsubstitute_configuration::layout::InstallationLayout::new(
                &selection.install_root,
            )
            .comfy_data(),
            &selection.outputs,
            &selection.locale,
        ),
        ("attached", Some(preferences)) => {
            preferences.startup(&runtime.directory, &runtime.python, &selection.outputs)
        }
        ("attached", None) => sugarsubstitute_configuration::initial::external(
            &runtime.directory,
            &runtime.python,
            &selection.outputs,
            &selection.locale,
        ),
        _ => return Err(super::invalid("Unsupported installer backend selection")),
    }?;
    files::write_immutable(
        crate::durable_storage::write_port::UpdateFile::Payload,
        &configuration,
        startup.as_bytes(),
        files::create_new,
    )?;
    let paths = sugarsubstitute_configuration::paths::StartupPaths::new([
        configuration,
        runtime.frontend.clone(),
        runtime.metadata.clone(),
        cube.to_owned(),
        runtime.directory.join("main.py"),
        sugarsubstitute_configuration::layout::InstallationLayout::new(&selection.install_root)
            .webview_profile(),
    ])
    .map_err(io::Error::other)?;
    files::write_immutable(
        crate::durable_storage::write_port::UpdateFile::Payload,
        &root.join(crate::setup_storage::generation_names::LAUNCH),
        &sugarsubstitute_configuration::descriptor::LaunchDescriptor::encode(paths)?,
        files::create_new,
    )
}

#[cfg(test)]
mod tests;
