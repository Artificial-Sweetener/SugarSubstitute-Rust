// SPDX-License-Identifier: AGPL-3.0-or-later
// Copyright (C) 2026 Artificial Sweetener and contributors
//! Reject each way a source could reach a Comfy server route past its reviewed record.
use super::*;

const PROBE: &str = r#"fn probe(base: &str) -> String { format!("{base}/system_stats") }"#;
const PRODUCT: &str = r#"const CUBES: &str = "/sugarcubes/repos";"#;

fn policy(records: Vec<Record>) -> Policy {
    Policy {
        schema_version: 1,
        source_roots: vec!["crates".into()],
        server_routes: ["/system_stats", "/view", "/users", "/sugarcubes", "/ws"]
            .map(String::from)
            .into(),
        product_route: "/sugarcubes".into(),
        records,
        page_markers: BTreeSet::new(),
        page_scripts: Vec::new(),
    }
}

fn record(path: &str, routes: &[&str], boundary: Boundary) -> Record {
    Record {
        path: path.into(),
        owner: "comfy".into(),
        routes: routes.iter().map(|route| (*route).to_owned()).collect(),
        boundary,
        rationale: "reviewed".into(),
    }
}

fn verdict(records: Vec<Record>, sources: &[(&str, &str)]) -> std::result::Result<(), String> {
    let sources = sources
        .iter()
        .map(|(path, source)| ((*path).to_owned(), ("comfy".to_owned(), (*source).to_owned())))
        .collect();
    verify(&policy(records), &sources).map_err(|error| error.to_string())
}

#[test]
fn reviewed_reads_and_route_free_sources_pass() {
    assert_eq!(
        verdict(
            vec![
                record("crates/comfy/probe.rs", &["/system_stats"], Boundary::ComfyClient),
                record("crates/comfy/cubes.rs", &["/sugarcubes"], Boundary::ProductClient),
                record("crates/comfy/scrub.rs", &["/users"], Boundary::Lexical),
            ],
            &[
                ("crates/comfy/probe.rs", PROBE),
                ("crates/comfy/cubes.rs", PRODUCT),
                ("crates/comfy/scrub.rs", r#"const ROOTS: [&str; 1] = ["/users/"];"#),
                (
                    "crates/comfy/paths.rs",
                    r#"
                    /// Reads "/view" only in documentation.
                    fn paths() -> [&'static str; 4] {
                        // "/system_stats" in a comment
                        ["c:/users/x", "C:/settings", "a/views", "/system_stats_backup"]
                    }"#,
                ),
            ],
        ),
        Ok(())
    );
}

#[test]
fn a_new_wire_read_fails() {
    let failure = verdict(vec![], &[("crates/comfy/probe.rs", PROBE)]).err().unwrap_or_default();
    assert!(failure.contains("crates/comfy/probe.rs names {\"/system_stats\"}"), "{failure}");
}

#[test]
fn a_recorded_source_reaching_a_second_route_fails() {
    let source = r#"fn read(base: &str) -> [String; 2] {
        [format!("{base}/system_stats"), format!("{base}/view?filename=a.png")]
    }"#;
    let failure = verdict(
        vec![record("crates/comfy/probe.rs", &["/system_stats"], Boundary::ComfyClient)],
        &[("crates/comfy/probe.rs", source)],
    )
    .err()
    .unwrap_or_default();
    assert!(failure.contains("record reviews {\"/system_stats\"}"), "{failure}");
}

#[test]
fn a_stale_record_and_a_record_for_another_owner_fail() {
    let stale = verdict(
        vec![record("crates/comfy/gone.rs", &["/view"], Boundary::ComfyClient)],
        &[("crates/comfy/probe.rs", "fn quiet() {}")],
    );
    assert_eq!(stale, Err("comfy wire: stale record crates/comfy/gone.rs".into()));
    let mut foreign = record("crates/comfy/probe.rs", &["/system_stats"], Boundary::ComfyClient);
    foreign.owner = "desktop".into();
    let owned =
        verdict(vec![foreign], &[("crates/comfy/probe.rs", PROBE)]).err().unwrap_or_default();
    assert!(owned.contains("is owned by comfy, not desktop"), "{owned}");
}

#[test]
fn product_and_private_routes_stay_apart_and_fixtures_stay_named() {
    let mixed = verdict(
        vec![record("crates/comfy/cubes.rs", &["/sugarcubes", "/view"], Boundary::ProductClient)],
        &[("crates/comfy/cubes.rs", r#"const A: [&str; 2] = ["/sugarcubes", "/view"];"#)],
    )
    .err()
    .unwrap_or_default();
    assert!(mixed.contains("does not fit its ProductClient record"), "{mixed}");
    let private = verdict(
        vec![record("crates/comfy/cubes.rs", &["/sugarcubes"], Boundary::ComfyClient)],
        &[("crates/comfy/cubes.rs", PRODUCT)],
    )
    .err()
    .unwrap_or_default();
    assert!(private.contains("does not fit its ComfyClient record"), "{private}");
    let fixture = verdict(
        vec![record("crates/comfy/probe.rs", &["/system_stats"], Boundary::Fixture)],
        &[("crates/comfy/probe.rs", PROBE)],
    )
    .err()
    .unwrap_or_default();
    assert!(fixture.contains("does not fit its Fixture record"), "{fixture}");
}

#[test]
fn a_raw_string_literal_is_read_and_a_duplicate_record_fails() {
    let raw = r###"const WS: &str = r#"/ws?clientId={}"#;"###;
    assert!(verdict(vec![], &[("crates/comfy/watch.rs", raw)]).is_err());
    let twice = verdict(
        vec![
            record("crates/comfy/probe.rs", &["/system_stats"], Boundary::ComfyClient),
            record("crates/comfy/probe.rs", &["/system_stats"], Boundary::ComfyClient),
        ],
        &[("crates/comfy/probe.rs", PROBE)],
    )
    .err()
    .unwrap_or_default();
    assert!(twice.contains("duplicate"), "{twice}");
}

#[test]
fn api_mount_keeps_distinct_endpoint_ownership() {
    assert!(super::routes_in("\"/api/system_stats\"", "/system_stats"));
    assert!(super::routes_in("\"/api/view?filename=test\"", "/view"));
    assert!(!super::routes_in("\"other/api/view\"", "/view"));
    assert!(!super::routes_in("\"/api/views\"", "/view"));
}
