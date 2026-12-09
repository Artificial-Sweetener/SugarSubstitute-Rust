// SPDX-License-Identifier: AGPL-3.0-or-later
// Copyright (C) 2026 Artificial Sweetener and contributors
//! Keep every Windows child process on the one long-path spelling owner.
//!
//! A deep installation starts only when each executable, working directory and path argument
//! is spelled by `windows_long_paths` inside the launch command owner. This gate parses Rust
//! tokens, so comments and documentation never count. It finds process creation, a changed
//! current directory and hand-written `\\?\` prefixes, and requires a reviewed record for
//! each source that has one. It does not prove what a computed call does at run time.
use std::{
    collections::{BTreeMap, BTreeSet},
    path::Path,
};

use proc_macro2::{Delimiter, TokenStream, TokenTree};
use serde::Deserialize;

use crate::{
    error::{Failure, Result, read, require},
    source::rust_files,
};

const CREATION: &[&str] = &[
    "CreateProcessW",
    "CreateProcessA",
    "CreateProcessAsUserW",
    "CreateProcessAsUserA",
    "CreateProcessWithTokenW",
    "CreateProcessWithLogonW",
    "ShellExecuteW",
    "ShellExecuteA",
    "ShellExecuteExW",
    "ShellExecuteExA",
    "WinExec",
];
const DIRECTORY: &[&str] = &["SetCurrentDirectoryW", "SetCurrentDirectoryA", "set_current_dir"];
const SPELLINGS: &[&str] =
    &["subprocess_executable", "subprocess_working_directory", "subprocess_path"];
const LAUNCH_BUFFERS: &[&str] = &["application_name", "working_directory", "command_line"];
const MANIFEST_SETTING: &str = "<longPathAware xmlns=\"http://schemas.microsoft.com/SMI/2016/WindowsSettings\">true</longPathAware>";

/// The spelling owner, the launch owner, and each reviewed source outside them.
#[derive(Deserialize)]
#[serde(deny_unknown_fields)]
pub(crate) struct Policy {
    schema_version: u32,
    owner: String,
    launch_owner: String,
    manifest: String,
    source_roots: Vec<String>,
    records: Vec<Record>,
}

#[derive(Deserialize)]
#[serde(deny_unknown_fields)]
struct Record {
    path: String,
    role: Role,
    capabilities: BTreeSet<Capability>,
    rationale: String,
}

/// What a source does that could carry a path past the spelling owner.
#[derive(Clone, Copy, Debug, Deserialize, Eq, Ord, PartialEq, PartialOrd)]
#[serde(rename_all = "snake_case")]
pub(crate) enum Capability {
    /// Creates a process or asks the shell to.
    ProcessCreation,
    /// Changes a process's current directory.
    CurrentDirectory,
    /// Writes or reads the `\\?\` namespace prefix as text.
    NamespacePrefix,
}

/// Why a source may hold a capability.
#[derive(Clone, Copy, Debug, Deserialize, Eq, PartialEq)]
#[serde(rename_all = "snake_case")]
enum Role {
    /// Creates a process from the buffers the launch command owner spelled.
    LaunchCommand,
    /// Hands the shell a URL, never a file path.
    ShellUrl,
    /// Compares or records a prefix without spelling a path for a child process.
    Lexical,
    /// Test support compiled outside the product's launch paths.
    Fixture,
}

/// Check the manifest and every authored Rust source under the policy's roots.
pub(crate) fn check(root: &Path, policy: &Policy) -> Result<()> {
    require(policy.schema_version == 1, "long paths: unsupported schema")?;
    require(
        read(&root.join(&policy.manifest))?.contains(MANIFEST_SETTING),
        "long paths: the application manifest must declare longPathAware",
    )?;
    let mut sources = BTreeMap::new();
    for directory in &policy.source_roots {
        for path in rust_files(&root.join(directory))? {
            let relative = path
                .strip_prefix(root)
                .map_err(|error| Failure::external("relate long-path source", error))?
                .to_string_lossy()
                .replace('\\', "/");
            if !test_source(&relative) {
                sources.insert(relative, read(&path)?);
            }
        }
    }
    verify(policy, &sources)
}

/// Test sources launch fixtures and hold literal vectors; the product never runs them.
fn test_source(relative: &str) -> bool {
    relative
        .split('/')
        .any(|part| part == "tests" || part == "tests.rs" || part.ends_with("_tests.rs"))
}

/// Compare what each source does with its reviewed record.
fn verify(policy: &Policy, sources: &BTreeMap<String, String>) -> Result<()> {
    let names = |path: &str| -> Result<BTreeSet<String>> {
        let source = sources
            .get(path)
            .ok_or_else(|| Failure::Policy(format!("long paths: {path} is absent")))?;
        Ok(inspect(source)?.names)
    };
    let owner = names(&policy.owner)?;
    require(
        SPELLINGS.iter().all(|name| owner.contains(*name)),
        "long paths: the spelling owner lost a child-process spelling",
    )?;
    let launch = names(&policy.launch_owner)?;
    require(
        launch.contains("windows_long_paths")
            && SPELLINGS.iter().all(|name| launch.contains(*name)),
        "long paths: the launch command owner must spell its executable, directory and arguments through windows_long_paths",
    )?;
    let mut records = BTreeMap::new();
    for record in &policy.records {
        require(
            records.insert(record.path.as_str(), record).is_none()
                && !record.rationale.trim().is_empty()
                && !record.capabilities.is_empty(),
            format!("long paths: duplicate, unexplained or empty record {}", record.path),
        )?;
        require(
            sources.contains_key(&record.path),
            format!("long paths: stale record {}", record.path),
        )?;
    }
    for (path, source) in sources {
        let inspection = inspect(source)?;
        let Some(record) = records.get(path.as_str()) else {
            require(
                inspection.capabilities.is_empty(),
                format!(
                    "long paths: {path} bypasses windows_long_paths ({:?}); launch through WindowsLaunchCommand or record the reviewed boundary",
                    inspection.capabilities
                ),
            )?;
            continue;
        };
        require(
            inspection.capabilities == record.capabilities,
            format!(
                "long paths: {path} holds {:?} but its record reviews {:?}",
                inspection.capabilities, record.capabilities
            ),
        )?;
        let only = |capability| record.capabilities == BTreeSet::from([capability]);
        let admitted = match record.role {
            Role::LaunchCommand => {
                only(Capability::ProcessCreation)
                    && LAUNCH_BUFFERS.iter().all(|name| inspection.names.contains(*name))
            }
            Role::ShellUrl => only(Capability::ProcessCreation) && inspection.names.contains("Url"),
            Role::Lexical => only(Capability::NamespacePrefix),
            Role::Fixture => ["fixture", "fake", "test"].iter().any(|kind| path.contains(kind)),
        };
        require(admitted, format!("long paths: {path} does not fit its {:?} record", record.role))?;
    }
    Ok(())
}

/// The capabilities and identifiers of one source.
#[derive(Default)]
struct Inspection {
    capabilities: BTreeSet<Capability>,
    names: BTreeSet<String>,
}

fn inspect(source: &str) -> Result<Inspection> {
    let stream: TokenStream =
        source.parse().map_err(|error| Failure::external("parse long-path source", error))?;
    let mut inspection = Inspection::default();
    scan(stream, &mut inspection);
    Ok(inspection)
}

fn scan(stream: TokenStream, inspection: &mut Inspection) {
    // The three tokens before the current one, as text.
    let mut tail: Vec<String> = Vec::new();
    let after_process =
        |tail: &[String]| tail.ends_with(&["process".into(), ":".into(), ":".into()]);
    for tree in stream {
        let text = match tree {
            TokenTree::Group(group) => {
                let mut inner = group.stream().into_iter();
                let documentation = group.delimiter() == Delimiter::Bracket
                    && matches!(inner.next(), Some(TokenTree::Ident(name)) if name == "doc");
                if !documentation {
                    if after_process(&tail)
                        && group
                            .stream()
                            .into_iter()
                            .any(|tree| matches!(tree, TokenTree::Ident(name) if name == "Command"))
                    {
                        inspection.capabilities.insert(Capability::ProcessCreation);
                    }
                    scan(group.stream(), inspection);
                }
                String::new()
            }
            TokenTree::Ident(name) => {
                let name = name.to_string();
                if CREATION.contains(&name.as_str()) || name == "Command" && after_process(&tail) {
                    inspection.capabilities.insert(Capability::ProcessCreation);
                }
                if DIRECTORY.contains(&name.as_str())
                    || name == "current_dir" && tail.last().is_some_and(|last| last == ".")
                {
                    inspection.capabilities.insert(Capability::CurrentDirectory);
                }
                inspection.names.insert(name.clone());
                name
            }
            TokenTree::Literal(literal) => {
                if literal.to_string().contains(r"\\?\") {
                    inspection.capabilities.insert(Capability::NamespacePrefix);
                }
                String::new()
            }
            TokenTree::Punct(punct) => punct.as_char().to_string(),
        };
        tail.push(text);
        if tail.len() > 3 {
            tail.remove(0);
        }
    }
}

#[cfg(test)]
mod tests;
