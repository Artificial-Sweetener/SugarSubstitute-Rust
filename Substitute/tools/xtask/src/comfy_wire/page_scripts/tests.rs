// SPDX-License-Identifier: AGPL-3.0-or-later
// Copyright (C) 2026 Artificial Sweetener and contributors
//! Reject each way a page script could reach Comfy's page past its reviewed record.
use super::*;

const SCRIPT: &str = "crates/host/src/actor/preview/downloads.js";
const EMBEDDER: &str = "crates/host/src/actor/preview/downloads.rs";
const REACHING: &str = "const app = window.comfyAPI?.app?.app;\n\
    const source = new URL('/view', location.origin);\n\
    const module = await import(modules[0]);";
const QUIET: &str = "(() => { /* window.comfyAPI */ const top = window.top; // import('/scripts/app.js')\n\
    const text = 'a // b'; return top === window && text.length > 0 && overview; })();";

fn set(values: &[&str]) -> BTreeSet<String> {
    values.iter().map(|value| (*value).to_owned()).collect()
}

fn record(path: &str, reaches: &[&str], text: &str) -> PageScript {
    PageScript {
        path: path.into(),
        embedder: EMBEDDER.into(),
        source_sha256: fingerprint_contents(&[(path.to_owned(), text.to_owned())])
            .unwrap_or_default(),
        reaches: set(reaches),
        rationale: "reviewed".into(),
    }
}

fn verdict(
    records: Vec<PageScript>,
    embedded: &[(&str, &[&str])],
    scripts: &[(&str, &str)],
) -> std::result::Result<(), String> {
    let embedders =
        embedded.iter().map(|(script, sources)| ((*script).to_owned(), set(sources))).collect();
    let contents =
        scripts.iter().map(|(path, text)| ((*path).to_owned(), (*text).to_owned())).collect();
    verify(
        &records,
        &set(&["comfyAPI", "LiteGraph", "import(", "/scripts/"]),
        &set(&["/view", "/prompt"]),
        &embedders,
        &contents,
    )
    .map_err(|error| error.to_string())
}

#[test]
fn embedded_scripts_resolve_from_the_source_folder_and_the_crate_root() -> Result<()> {
    let source = r#"
        const BOOT: &str = include_str!("bridge.js");
        const FRAME: &[u8] = include_bytes!("../shared/frame.html");
        const POLICY: &str = include_str!(concat!(env!("CARGO_MANIFEST_DIR"), "/src/page/policy.mjs"));
        const NOTES: &str = include_str!("notes.txt");
        /// Documentation naming include_str!("documented.js") embeds nothing.
        fn script(input: &str) -> String {
            let mention = "include_str!(\"mentioned.js\")";
            format!("(()=>{{{input}{}{mention}}})()", include_str!("downloads.js"))
        }"#;
    assert_eq!(
        embedded("crates/host/src/actor/preview/downloads.rs", source)?,
        set(&[
            "crates/host/src/actor/preview/bridge.js",
            "crates/host/src/actor/preview/downloads.js",
            "crates/host/src/actor/shared/frame.html",
            "crates/host/src/page/policy.mjs",
        ])
    );
    Ok(())
}

#[test]
fn reviewed_scripts_pass_and_comments_reach_nothing() {
    let quiet = "crates/host/src/actor/panel/bridge.js";
    assert_eq!(
        verdict(
            vec![
                record(SCRIPT, &["/view", "comfyAPI", "import("], REACHING),
                record(quiet, &[], QUIET),
            ],
            &[(SCRIPT, &[EMBEDDER]), (quiet, &[EMBEDDER])],
            &[(SCRIPT, REACHING), (quiet, QUIET)],
        ),
        Ok(())
    );
}

#[test]
fn a_new_embedded_script_fails() {
    let failure =
        verdict(vec![], &[(SCRIPT, &[EMBEDDER])], &[(SCRIPT, QUIET)]).err().unwrap_or_default();
    assert!(
        failure.contains(&format!("embeds page script {SCRIPT} without a record")),
        "{failure}"
    );
}

#[test]
fn a_reviewed_script_that_changes_fails_with_the_fingerprint_to_record() {
    let changed = format!("{REACHING}\nvoid window.comfyAPI?.app?.app?.extensionManager;");
    let current = fingerprint_contents(&[(SCRIPT.to_owned(), changed.clone())]).unwrap_or_default();
    let failure = verdict(
        vec![record(SCRIPT, &["/view", "comfyAPI", "import("], REACHING)],
        &[(SCRIPT, &[EMBEDDER])],
        &[(SCRIPT, &changed)],
    )
    .err()
    .unwrap_or_default();
    assert_eq!(
        failure,
        format!(
            "comfy wire: page script {SCRIPT} changed; review what it reaches in the page and record {current}"
        )
    );
}

#[test]
fn a_record_states_exactly_what_the_script_reaches() {
    for reviewed in [&["/view", "comfyAPI"][..], &["/prompt", "/view", "comfyAPI", "import("]] {
        let failure = verdict(
            vec![record(SCRIPT, reviewed, REACHING)],
            &[(SCRIPT, &[EMBEDDER])],
            &[(SCRIPT, REACHING)],
        )
        .err()
        .unwrap_or_default();
        assert!(
            failure.contains(r#"reaches {"/view", "comfyAPI", "import("} but its record reviews"#),
            "{failure}"
        );
    }
    let failure = verdict(
        vec![record(SCRIPT, &[], "submit(`${origin}/prompt`)")],
        &[(SCRIPT, &[EMBEDDER])],
        &[(SCRIPT, "submit(`${origin}/prompt`)")],
    )
    .err()
    .unwrap_or_default();
    assert!(failure.contains(r#"reaches {"/prompt"}"#), "{failure}");
}

#[test]
fn a_stale_record_another_embedder_and_a_missing_script_fail() {
    let reviewed = || vec![record(SCRIPT, &[], QUIET)];
    let stale = verdict(reviewed(), &[], &[]).err().unwrap_or_default();
    assert!(stale.contains(&format!("stale page script record {SCRIPT}")), "{stale}");
    let other = "crates/host/src/actor/session.rs";
    for sources in [&[other][..], &[EMBEDDER, other]] {
        let moved =
            verdict(reviewed(), &[(SCRIPT, sources)], &[(SCRIPT, QUIET)]).err().unwrap_or_default();
        assert!(moved.contains(&format!("{EMBEDDER} alone must embed it")), "{moved}");
    }
    let missing = verdict(reviewed(), &[(SCRIPT, &[EMBEDDER])], &[]).err().unwrap_or_default();
    assert!(missing.contains("is not in the repository"), "{missing}");
}

#[test]
fn a_duplicate_or_unexplained_record_fails() {
    let twice = verdict(
        vec![record(SCRIPT, &[], QUIET), record(SCRIPT, &[], QUIET)],
        &[(SCRIPT, &[EMBEDDER])],
        &[(SCRIPT, QUIET)],
    )
    .err()
    .unwrap_or_default();
    assert!(twice.contains("duplicate or unexplained"), "{twice}");
    let mut silent = record(SCRIPT, &[], QUIET);
    silent.rationale = " ".into();
    let unexplained = verdict(vec![silent], &[(SCRIPT, &[EMBEDDER])], &[(SCRIPT, QUIET)])
        .err()
        .unwrap_or_default();
    assert!(unexplained.contains("duplicate or unexplained"), "{unexplained}");
}
