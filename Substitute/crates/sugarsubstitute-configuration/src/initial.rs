// SPDX-License-Identifier: AGPL-3.0-or-later
// Copyright (C) 2026 Artificial Sweetener and contributors
//! Initial installed startup values; existing settings are preserved by the storage owner.
use crate::startup::{MAX_STARTUP_CONFIGURATION_BYTES, parse_startup_configuration};
use std::{io, path::Path};

/// Produce startup for an installation-owned ComfyUI environment and explicit data/output paths.
/// Port 8188, profile `default`, dark appearance and full motion are initial values;
/// startup requires every persisted field explicitly and never reapplies these defaults.
/// `data` holds ComfyUI's mutable base and its user/temporary children independently of source.
/// # Errors
/// Rejects invalid/non-Unicode paths, locale or a document above the startup byte bound.
pub fn installation_owned(
    root: &Path,
    interpreter: &Path,
    data: &Path,
    outputs: &Path,
    locale: &str,
) -> io::Result<String> {
    sugarsubstitute_contracts::configuration::LaunchConfiguration::validate_path(data)
        .map_err(io::Error::other)?;
    launch_document(
        root,
        interpreter,
        vec![
            "--base-directory".into(),
            unicode(data)?,
            "--user-directory".into(),
            unicode(&data.join("user"))?,
            "--temp-directory".into(),
            unicode(&data.join("temp"))?,
            "--output-directory".into(),
            unicode(outputs)?,
        ],
        locale,
    )
}

/// Produce startup for an explicitly selected external ComfyUI, preserving its ordinary
/// base/user/temporary locations. The selected output override remains explicit.
/// # Errors
/// Rejects invalid/non-Unicode paths, locale or a document above the startup byte bound.
pub fn external(
    root: &Path,
    interpreter: &Path,
    outputs: &Path,
    locale: &str,
) -> io::Result<String> {
    launch_document(root, interpreter, vec!["--output-directory".into(), unicode(outputs)?], locale)
}

/// Desktop preferences carried through an authenticated Python update. The installer still
/// selects and inspects the interpreter; the export cannot supply a launch command.
#[derive(Clone, serde::Deserialize, Eq, PartialEq)]
#[serde(deny_unknown_fields)]
pub struct PythonPreferences {
    launch_owned: bool,
    host: String,
    port: u16,
    locale: String,
    theme: String,
    base: std::path::PathBuf,
    user: std::path::PathBuf,
    cpu: bool,
}
impl PythonPreferences {
    /// Build and validate the startup configuration the native application will actually read.
    /// # Errors
    /// Refuses invalid paths, unsupported locales and origins outside the loopback contract.
    pub fn startup(&self, root: &Path, python: &Path, outputs: &Path) -> io::Result<String> {
        let origin = match self.host.as_str() {
            "127.0.0.1" | "localhost" => format!("http://{}:{}", self.host, self.port),
            "::1" => format!("http://[::1]:{}", self.port),
            _ => return Err(io::Error::other("Python backend is not local")),
        };
        let mut value = serde_json::json!({
            "schema_version": 1, "mode": if self.launch_owned {"launch"} else {"attach"},
            "port": self.port, "profile": "default", "locale": self.locale, "theme": self.theme, "reduced_motion": false
        });
        if self.launch_owned {
            let mut arguments = vec![
                "--base-directory".into(),
                unicode(&self.base)?,
                "--user-directory".into(),
                unicode(&self.user)?,
                "--output-directory".into(),
                unicode(outputs)?,
            ];
            if self.cpu {
                arguments.push("--cpu".into());
            }
            value["launch"] = serde_json::json!({"root":unicode(root)?,"interpreter":unicode(python)?,"arguments":arguments});
        } else {
            value["attach"] = serde_json::json!({"origin":origin});
        }
        let encoded = toml::to_string(&value).map_err(io::Error::other)?;
        parse_startup_configuration(encoded.as_bytes()).map_err(io::Error::other)?;
        Ok(encoded)
    }
}

/// Encode the one implemented startup schema and validate through its runtime parser.
fn launch_document(
    root: &Path,
    interpreter: &Path,
    arguments: Vec<String>,
    locale: &str,
) -> io::Result<String> {
    let document = toml::to_string(&serde_json::json!({
        "schema_version": 1, "mode": "launch", "port": 8188, "profile": "default",
        "locale": locale, "theme": "dark", "reduced_motion": false,
        "launch": { "root": unicode(root)?, "interpreter": unicode(interpreter)?, "arguments": arguments },
    })).map_err(io::Error::other)?;
    parse_startup_configuration(document.as_bytes()).map_err(io::Error::other)?;
    Ok(document)
}

/// Preserve the selected path's exact Unicode spelling in the persisted document.
fn unicode(path: &Path) -> io::Result<String> {
    path.to_str().map(str::to_owned).ok_or_else(|| {
        io::Error::new(io::ErrorKind::InvalidData, "Installed startup path is not Unicode")
    })
}

/// Check the historical preservation contract without reserializing user-authored text.
/// Maintenance accepts schema-one and schema-two TOML even when current startup validation would
/// reject its settings. Repair must preserve those bytes so the user can correct them afterwards.
/// # Errors
/// Rejects oversized/non-UTF-8 documents, malformed TOML and an unsupported version.
pub fn validate_preserved(bytes: &[u8]) -> io::Result<()> {
    if bytes.len() > MAX_STARTUP_CONFIGURATION_BYTES {
        return Err(io::Error::new(
            io::ErrorKind::InvalidData,
            "Saved startup configuration exceeds its byte bound",
        ));
    }
    let value: toml::Value =
        std::str::from_utf8(bytes).map_err(io::Error::other)?.parse().map_err(io::Error::other)?;
    if !matches!(value.get("schema_version").and_then(toml::Value::as_integer), Some(1 | 2)) {
        return Err(io::Error::new(
            io::ErrorKind::InvalidData,
            "Saved startup configuration requires a compatible installer",
        ));
    }
    Ok(())
}
