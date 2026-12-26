// SPDX-License-Identifier: AGPL-3.0-or-later
// Copyright (C) 2026 Artificial Sweetener and contributors
//! Supply independent expected-file and fixed HTTP boundary facts to full verification.
use super::*;
use crate::readiness_transport::{
    probe::ExpectedAsset,
    types::ReadinessTransportError,
    verification::{Requests, asset as verify_asset, metadata},
};
use serde_json::json;
use sha2::{Digest, Sha256};
use std::collections::BTreeMap;
use sugarsubstitute_contracts::lifecycle::LifecycleFailureCode;
struct Boundary {
    responses: BTreeMap<String, Vec<u8>>,
    calls: Vec<String>,
    split: usize,
    fail: Option<usize>,
}
impl Requests for Boundary {
    fn get(
        &mut self,
        endpoint: Endpoint<'_>,
        consume: &mut dyn FnMut(&[u8]) -> Result<(), ReadinessTransportError>,
    ) -> Result<(), ReadinessTransportError> {
        self.calls.push(endpoint.path().into());
        if self.fail == Some(self.calls.len()) {
            return Err(ReadinessTransportError::new(
                "fake_http_phase",
                std::io::Error::other("original-request-cause"),
            ));
        }
        let bytes = self
            .responses
            .get(endpoint.path())
            .ok_or_else(|| ReadinessTransportError::invalid("missing_fixture_response"))?;
        for chunk in bytes.chunks(self.split) {
            consume(chunk)?;
        }
        Ok(())
    }
}
fn stats(argv: &[&str]) -> Result<Vec<u8>, serde_json::Error> {
    serde_json::to_vec(
        &json!({"system":{"os":"win32","ram_total":68719476736u64,"ram_free":40000000000u64,
        "comfyui_version":"0.29.0","required_frontend_version":"1.47.11",
        "installed_templates_version":"1.0.0","required_templates_version":"1.0.0",
        "comfy_package_versions":[{"name":"comfyui-frontend-package","installed":"1.47.11","required":"1.47.11"}],
        "python_version":"3.12.0","pytorch_version":"2.9.0","embedded_python":false,
        "deploy_environment":"local","argv":argv},"devices":[]}),
    )
}
fn boundary() -> Result<Boundary, serde_json::Error> {
    Ok(Boundary {
        responses: BTreeMap::from([
            ("/api/system_stats".into(), stats(&["unowned.py"])?),
            ("/api/extensions".into(), br#"["/extensions/SugarCubes/main.js"]"#.to_vec()),
            ("/index.html".into(), b"expected actual file bytes".to_vec()),
        ]),
        calls: Vec::new(),
        split: 7,
        fail: None,
    })
}
fn expected() -> ExpectedAsset<'static> {
    ExpectedAsset {
        path: "/index.html",
        bytes: 26,
        hash: Sha256::digest(b"expected actual file bytes").into(),
    }
}
fn inspect(
    boundary: &mut Boundary,
    asset: ExpectedAsset<'_>,
) -> Result<(), ReadinessTransportError> {
    metadata(boundary, "1.47.11", "0.15.0", &["/extensions/SugarCubes/main.js".into()], None)?;
    verify_asset(boundary, asset)
}
#[test]
fn complete_metadata_and_exact_streamed_file_hash_pass_across_chunk_boundaries() -> TestResult {
    let mut boundary = boundary()?;
    let mut asset = expected();
    asset.bytes = boundary.responses["/index.html"].len() as u64;
    inspect(&mut boundary, asset)?;
    assert_eq!(boundary.calls, ["/api/system_stats", "/api/extensions", "/index.html"]);
    Ok(())
}
#[test]
fn reported_version_cannot_mask_wrong_served_asset_bytes() -> TestResult {
    let mut boundary = boundary()?;
    boundary.responses.insert("/index.html".into(), b"different actual file bytes".to_vec());
    assert!(inspect(&mut boundary, expected()).is_err());
    assert_eq!(boundary.calls.len(), 3);
    Ok(())
}
#[test]
fn omitted_cube_inventory_fails_before_any_asset_request() -> TestResult {
    let mut boundary = boundary()?;
    boundary.responses.insert("/api/extensions".into(), b"[]".to_vec());
    assert!(inspect(&mut boundary, expected()).is_err());
    assert_eq!(boundary.calls.len(), 2);
    Ok(())
}
#[test]
fn oversized_and_malformed_complete_metadata_fail_at_their_endpoint() -> TestResult {
    let mut boundary = boundary()?;
    boundary.responses.insert(
        "/api/system_stats".into(),
        vec![b' '; crate::readiness::MAX_SYSTEM_STATS_BYTES + 1],
    );
    assert!(inspect(&mut boundary, expected()).is_err());
    assert_eq!(boundary.calls.len(), 1);
    boundary.responses.insert("/api/system_stats".into(), b"{} trailing".to_vec());
    boundary.calls.clear();
    assert!(inspect(&mut boundary, expected()).is_err());
    assert_eq!(boundary.calls.len(), 1);
    Ok(())
}
#[test]
fn cancellation_or_failure_at_every_request_stops_without_internal_retry() -> TestResult {
    use std::error::Error;
    for phase in 1..=3 {
        let mut boundary = boundary()?;
        boundary.fail = Some(phase);
        let error = inspect(&mut boundary, expected()).err().ok_or("Expected phase failure")?;
        assert_eq!(error.stage(), "fake_http_phase");
        assert_eq!(
            error.source().ok_or("Missing original cause")?.to_string(),
            "original-request-cause"
        );
        assert_eq!(boundary.calls.len(), phase);
    }
    Ok(())
}
#[test]
fn truncated_and_excess_asset_bodies_do_not_match_expected_source() -> TestResult {
    for body in [b"expected actual file byte".as_slice(), b"expected actual file bytes plus"] {
        let mut boundary = boundary()?;
        boundary.responses.insert("/index.html".into(), body.to_vec());
        assert!(inspect(&mut boundary, expected()).is_err());
    }
    Ok(())
}
#[test]
fn managed_response_requires_full_effective_argv_while_attachment_does_not() -> TestResult {
    use sugarsubstitute_contracts::configuration::LaunchConfiguration;
    let configuration = LaunchConfiguration::new(
        "E:\\fixture".into(),
        "E:\\fixture\\python.exe".into(),
        vec!["-u".into(), "main.py".into()],
        8188,
    )?;
    let mut boundary = boundary()?;
    assert!(
        metadata(
            &mut boundary,
            "1.47.11",
            "0.15.0",
            &["/extensions/SugarCubes/main.js".into()],
            Some(&configuration)
        )
        .is_err()
    );
    assert_eq!(boundary.calls.len(), 2);
    Ok(())
}
#[test]
fn an_attached_comfyui_may_serve_its_own_sugarcubes_build() -> TestResult {
    let mut boundary = boundary()?;
    boundary.responses.insert(
        "/api/extensions".into(),
        br#"["/extensions/SugarCubes/chunk-NEWER.js","/extensions/other/x.js"]"#.to_vec(),
    );
    metadata(&mut boundary, "1.47.11", "0.15.0", &["/extensions/SugarCubes/main.js".into()], None)?;
    Ok(())
}
#[test]
fn an_attached_comfyui_without_sugarcubes_or_with_another_frontend_is_refused() -> TestResult {
    let mut without = boundary()?;
    without.responses.insert("/api/extensions".into(), br#"["/extensions/other/x.js"]"#.to_vec());
    let error = metadata(
        &mut without,
        "1.47.11",
        "0.15.0",
        &["/extensions/SugarCubes/main.js".into()],
        None,
    )
    .err()
    .ok_or("An attached ComfyUI without SugarCubes was admitted")?;
    assert_eq!(error.stage(), "served_metadata");
    assert_eq!(error.lifecycle_code(), Some(LifecycleFailureCode::SugarCubesMissing));
    let mut other = boundary()?;
    let error =
        metadata(&mut other, "1.48.0", "0.15.0", &["/extensions/SugarCubes/main.js".into()], None)
            .err()
            .ok_or("An attached ComfyUI with another frontend was admitted")?;
    assert_eq!(error.stage(), "served_metadata");
    assert_eq!(error.lifecycle_code(), Some(LifecycleFailureCode::FrontendMismatch));
    Ok(())
}
#[test]
fn a_refused_connection_reads_as_an_unreachable_backend_and_other_failures_keep_no_reason() {
    let refused =
        ReadinessTransportError::unavailable("http_connect", std::io::Error::other("refused"));
    assert_eq!(refused.lifecycle_code(), Some(LifecycleFailureCode::BackendUnreachable));
    assert_eq!(ReadinessTransportError::invalid("http_header_shape").lifecycle_code(), None);
}
/// What a managed launch starts for one request, with the argv its ComfyUI then reports.
fn managed_launch() -> Result<
    (sugarsubstitute_contracts::configuration::LaunchConfiguration, Vec<String>),
    Box<dyn std::error::Error>,
> {
    use sugarsubstitute_contracts::configuration::{BackendDataDisposition, LaunchConfiguration};
    #[cfg(windows)]
    let (root, python) = (r"E:\Comfy", r"E:\Python\python.exe");
    #[cfg(not(windows))]
    let (root, python) = ("/comfy", "/python/bin/python");
    let request = LaunchConfiguration::new(root.into(), python.into(), vec!["--cpu".into()], 8188)?;
    let effective = crate::launch::effective_managed_launch(
        &request,
        BackendDataDisposition::External,
        request.root(),
    )?;
    let served = crate::launch::server_arguments(&effective)
        .ok_or("the managed launch names no server arguments")?
        .to_vec();
    Ok((effective, served))
}
#[test]
fn a_managed_backend_is_ready_only_with_the_arguments_the_host_started_it_with() -> TestResult {
    let (effective, served) = managed_launch()?;
    let served: Vec<&str> = served.iter().map(String::as_str).collect();
    let paths = ["/extensions/SugarCubes/main.js".to_owned()];
    let mut exact = boundary()?;
    exact.responses.insert("/api/system_stats".into(), stats(&served)?);
    metadata(&mut exact, "1.47.11", "0.15.0", &paths, Some(&effective))?;
    let port = served.iter().position(|argument| *argument == "--port").ok_or("no port flag")?;
    let mut another_port = served.clone();
    another_port[port + 1] = "8189";
    let mut added = served.clone();
    added.push("--lowvram");
    let mut reordered = served.clone();
    reordered.swap(port, port + 1);
    for changed in [
        another_port.as_slice(),
        added.as_slice(),
        reordered.as_slice(),
        &served[..served.len() - 1],
        &["main.py"],
    ] {
        let mut boundary = boundary()?;
        boundary.responses.insert("/api/system_stats".into(), stats(changed)?);
        let error = metadata(&mut boundary, "1.47.11", "0.15.0", &paths, Some(&effective))
            .err()
            .ok_or_else(|| format!("a backend started as {changed:?} was admitted"))?;
        assert_eq!(error.stage(), "served_managed_arguments", "{changed:?}");
    }
    // A reply that names no arguments at all is not a ComfyUI's statistics.
    let mut boundary = boundary()?;
    boundary.responses.insert("/api/system_stats".into(), stats(&[])?);
    assert!(metadata(&mut boundary, "1.47.11", "0.15.0", &paths, Some(&effective)).is_err());
    Ok(())
}
#[test]
fn a_managed_backend_missing_an_installed_cube_script_or_serving_another_frontend_is_refused()
-> TestResult {
    let (effective, served) = managed_launch()?;
    let served: Vec<&str> = served.iter().map(String::as_str).collect();
    let paths =
        ["/extensions/SugarCubes/main.js".to_owned(), "/extensions/SugarCubes/panel.js".to_owned()];
    let managed = |extensions: &[u8], frontend: &str| -> Result<_, Box<dyn std::error::Error>> {
        let mut boundary = boundary()?;
        boundary.responses.insert("/api/system_stats".into(), stats(&served)?);
        boundary.responses.insert("/api/extensions".into(), extensions.to_vec());
        Ok(metadata(&mut boundary, frontend, "0.15.0", &paths, Some(&effective)))
    };
    let complete = br#"["/extensions/SugarCubes/main.js","/extensions/SugarCubes/panel.js"]"#;
    managed(complete, "1.47.11")??;
    for missing in [
        br#"["/extensions/SugarCubes/main.js"]"#.as_slice(),
        br#"["/extensions/SugarCubes/panel.js","/extensions/other/main.js"]"#,
        b"[]",
    ] {
        let error =
            managed(missing, "1.47.11")?.err().ok_or("a missing cube script was admitted")?;
        assert_eq!(error.stage(), "served_metadata");
    }
    let error = managed(complete, "1.48.0")?.err().ok_or("another frontend was admitted")?;
    assert_eq!(error.stage(), "served_metadata");
    assert_eq!(error.lifecycle_code(), Some(LifecycleFailureCode::FrontendMismatch));
    Ok(())
}
#[test]
fn a_server_that_answers_json_without_being_comfyui_is_refused_at_its_first_reply() -> TestResult {
    let (effective, _) = managed_launch()?;
    let paths = ["/extensions/SugarCubes/main.js".to_owned()];
    for reply in [
        br#"{"status":"ok"}"#.as_slice(),
        br#"{"system":{"os":"win32"},"devices":[]}"#,
        br#"{"system":{},"devices":[]}"#,
        b"[]",
        b"null",
        b"\"ComfyUI\"",
    ] {
        for managed in [None, Some(&effective)] {
            let mut boundary = boundary()?;
            boundary.responses.insert("/api/system_stats".into(), reply.to_vec());
            let error = metadata(&mut boundary, "1.47.11", "0.15.0", &paths, managed)
                .err()
                .ok_or("a server that is not ComfyUI was admitted")?;
            assert_eq!(error.stage(), "stats_response");
            assert_eq!(boundary.calls, ["/api/system_stats"]);
        }
    }
    let mut boundary = boundary()?;
    boundary.responses.insert("/api/extensions".into(), br#"{"detail":"Not Found"}"#.to_vec());
    let error = metadata(&mut boundary, "1.47.11", "0.15.0", &paths, None)
        .err()
        .ok_or("a server without an extension list was admitted")?;
    assert_eq!(error.stage(), "extensions_response");
    Ok(())
}
