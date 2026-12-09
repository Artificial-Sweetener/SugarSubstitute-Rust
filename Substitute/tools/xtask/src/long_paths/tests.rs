// SPDX-License-Identifier: AGPL-3.0-or-later
// Copyright (C) 2026 Artificial Sweetener and contributors
//! Reject each way a source could carry a deep path past the spelling owner.
use super::*;

const OWNER: &str = "pub fn subprocess_executable() {} pub fn subprocess_working_directory() {} \
    pub fn subprocess_path() {}";
const LAUNCH: &str = "use windows_long_paths; fn spell() { windows_long_paths::subprocess_executable(); \
    windows_long_paths::subprocess_working_directory(); windows_long_paths::subprocess_path(); }";
const CREATION_SITE: &str = "fn create(input: Input) { unsafe { CreateProcessW(input.application_name, \
    input.command_line, input.working_directory) } }";

fn policy(records: Vec<Record>) -> Policy {
    Policy {
        schema_version: 1,
        owner: "crates/contracts/windows_long_paths.rs".into(),
        launch_owner: "crates/supervision/command.rs".into(),
        manifest: "application.manifest".into(),
        source_roots: vec!["crates".into()],
        records,
    }
}

fn record(path: &str, role: Role, capability: Capability) -> Record {
    Record {
        path: path.into(),
        role,
        capabilities: BTreeSet::from([capability]),
        rationale: "reviewed".into(),
    }
}

fn sources(extra: &[(&str, &str)]) -> BTreeMap<String, String> {
    [("crates/contracts/windows_long_paths.rs", OWNER), ("crates/supervision/command.rs", LAUNCH)]
        .iter()
        .chain(extra)
        .map(|(path, source)| ((*path).to_owned(), (*source).to_owned()))
        .collect()
}

fn verdict(records: Vec<Record>, extra: &[(&str, &str)]) -> std::result::Result<(), String> {
    verify(&policy(records), &sources(extra)).map_err(|error| error.to_string())
}

#[test]
fn the_reviewed_tree_passes() {
    let records = vec![
        record("crates/supervision/creation.rs", Role::LaunchCommand, Capability::ProcessCreation),
        record("crates/desktop/open_link.rs", Role::ShellUrl, Capability::ProcessCreation),
        record("crates/crash/matching.rs", Role::Lexical, Capability::NamespacePrefix),
    ];
    assert_eq!(
        verdict(
            records,
            &[
                ("crates/supervision/creation.rs", CREATION_SITE),
                ("crates/desktop/open_link.rs", "fn open(url: &Url) { ShellExecuteExW(url) }"),
                (
                    "crates/crash/matching.rs",
                    r#"fn same(a: &str) -> bool { a.starts_with(r"\\?\") }"#
                ),
                (
                    "crates/other/plain.rs",
                    "/// Mentions CreateProcessW and `\\\\?\\` in prose only.\nfn plain() { let cwd = std::env::current_dir(); }",
                ),
            ],
        ),
        Ok(())
    );
}

#[test]
fn an_unrecorded_bypass_is_refused() {
    for source in [
        "fn run() { std::process::Command::new(\"python\"); }",
        "use std::process::{Child, Command}; fn run() {}",
        "fn run() { unsafe { CreateProcessW(a, b, c) } }",
        "fn run() { ShellExecuteW(file) }",
        "fn run(command: &mut Builder) { command.current_dir(path); }",
        "fn run() { std::env::set_current_dir(path); }",
        "fn run() { unsafe { SetCurrentDirectoryW(path) } }",
        r#"fn spell(path: &str) -> String { format!(r"\\?\{path}") }"#,
        r#"fn spell() -> &'static [u8] { b"\\\\?\\" }"#,
    ] {
        let refused = verdict(Vec::new(), &[("crates/product/site.rs", source)]);
        assert!(
            refused.is_err_and(|error| error.contains("bypasses windows_long_paths")),
            "{source}"
        );
    }
}

#[test]
fn a_record_must_match_what_its_source_does() {
    const SITE: &str = "crates/product/site.rs";
    let refused = |role, source: Option<&str>| {
        let sources: Vec<_> = source.iter().map(|source| (SITE, *source)).collect();
        verdict(vec![record(SITE, role, Capability::ProcessCreation)], &sources).is_err()
    };
    // A creation site that does not take the launch command's spelled buffers.
    assert!(refused(Role::LaunchCommand, Some("fn run() { CreateProcessW(a, b, c) }")));
    // A record whose source no longer holds the capability, and one whose source is gone.
    assert!(refused(Role::LaunchCommand, Some("fn run() {}")));
    assert!(refused(Role::LaunchCommand, None));
    // A lexical record cannot cover process creation, and a fixture cannot be product source.
    assert!(refused(Role::Lexical, Some(CREATION_SITE)));
    assert!(refused(Role::Fixture, Some(CREATION_SITE)));
    assert!(refused(Role::ShellUrl, Some("fn open(file: &Path) { ShellExecuteExW(file) }")));
    assert!(!refused(Role::LaunchCommand, Some(CREATION_SITE)));
}

#[test]
fn the_owners_must_keep_spelling_every_launch() {
    let mut without_spelling = sources(&[]);
    without_spelling
        .insert("crates/supervision/command.rs".into(), "fn spell() { subprocess_path(); }".into());
    assert!(verify(&policy(Vec::new()), &without_spelling).is_err());
    let mut without_owner = sources(&[]);
    without_owner.remove("crates/contracts/windows_long_paths.rs");
    assert!(verify(&policy(Vec::new()), &without_owner).is_err());
}

#[test]
fn test_sources_are_outside_the_product() {
    for path in [
        "crates/a/tests/command.rs",
        "crates/a/src/owner/tests.rs",
        "crates/a/src/session_tests.rs",
    ] {
        assert!(test_source(path), "{path}");
    }
    assert!(!test_source("crates/a/src/contests.rs"));
}

#[test]
fn the_repository_passes_its_own_long_path_policy() -> Result<()> {
    let root = Path::new(env!("CARGO_MANIFEST_DIR")).join("../..");
    let policy: Policy = crate::policy::load(&root, "governance/infrastructure/long_paths.toml")?;
    check(&root, &policy)
}
