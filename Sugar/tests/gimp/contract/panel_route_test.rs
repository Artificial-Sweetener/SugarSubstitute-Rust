//    SugarCubes - composable workflow units for ComfyUI
//    Copyright (C) 2026  Artificial Sweetener and contributors
//
//    This program is free software: you can redistribute it and/or modify
//    it under the terms of the GNU Affero General Public License as published by
//    the Free Software Foundation, either version 3 of the License, or
//    (at your option) any later version.
//
//    This program is distributed in the hope that it will be useful,
//    but WITHOUT ANY WARRANTY; without even the implied warranty of
//    MERCHANTABILITY or FITNESS FOR A PARTICULAR PURPOSE.  See the
//    GNU Affero General Public License for more details.
//
//    You should have received a copy of the GNU Affero General Public License
//    along with this program.  If not, see <https://www.gnu.org/licenses/>.
//! Prove native transport admission independently of Tauri and the shared operation schemas.
use serde_json::{Value, json};
use sugarcubes_gimp_companion::{
    connection::ComfyEndpoint,
    panel::{HOST, PanelRoute},
};
use url::Url;

/// The page reads every host's route from these vectors, so this producer must write exactly
/// its own and admit no other spelling.
#[test]
fn the_route_is_written_and_admitted_as_the_shared_vectors_spell_it() -> Result<(), String> {
    let vectors: Value = serde_json::from_str(include_str!(
        "../../../integrations/contracts/panel_route_vectors.json"
    ))
    .map_err(|error| error.to_string())?;
    let hosts = vectors["hosts"].as_array().ok_or("no hosts")?;
    let own = hosts
        .iter()
        .find(|host| host["name"] == "gimp")
        .ok_or("no GIMP route")?;
    let session = own["session"].as_str().ok_or("no session")?;
    let spelled = |query: &Value| -> Result<Url, String> {
        let query = query
            .as_str()
            .ok_or("no query")?
            .replace("{host}", HOST)
            .replace("{session}", session);
        Url::parse(&format!("http://127.0.0.1:32981/?{query}")).map_err(|error| error.to_string())
    };
    let endpoint =
        ComfyEndpoint::parse("http://127.0.0.1:32981/").map_err(|error| error.to_string())?;
    let route = PanelRoute::new(&endpoint, session.into())?;
    assert_eq!(own["host"], HOST);
    assert_eq!(own["transport"], "native");
    assert_eq!(route.url(), &spelled(&own["query"])?);
    assert!(route.accepts_navigation(&spelled(&own["query"])?));
    for other in hosts.iter().filter(|host| host["name"] != "gimp") {
        assert!(
            !route.accepts_navigation(&spelled(&other["query"])?),
            "{}",
            other["name"]
        );
    }
    let refused = vectors["refused"].as_array().ok_or("no refused routes")?;
    assert!(!refused.is_empty());
    for refusal in refused {
        assert!(
            !route.accepts_navigation(&spelled(&refusal["query"])?),
            "{}",
            refusal["name"]
        );
    }
    Ok(())
}

#[test]
fn navigation_requires_exact_origin_and_current_identity() -> Result<(), String> {
    let endpoint =
        ComfyEndpoint::parse("http://127.0.0.1:32981/").map_err(|error| error.to_string())?;
    let route = PanelRoute::new(&endpoint, "fixture-session-0001".into())?;
    assert!(route.accepts_navigation(route.url()));
    for value in [
        "http://127.0.0.1:32981/",
        "http://127.0.0.1:8188/?sc-panel-host=ai.artificialsweetener.sugarcubes.gimp&sc-panel-session=fixture-session-0001&sc-panel-transport=native",
        "http://127.0.0.1:32981/?sc-panel-host=ai.artificialsweetener.sugarcubes.gimp&sc-panel-session=stale-session-0001&sc-panel-transport=native",
    ] {
        assert!(!route.accepts_navigation(&Url::parse(value).map_err(|error| error.to_string())?));
    }
    let mut duplicate = route.url().clone();
    duplicate
        .query_pairs_mut()
        .append_pair("sc-panel-session", route.session());
    assert!(!route.accepts_navigation(&duplicate));
    let history_url = Url::parse("http://127.0.0.1:32981/#current-workflow")
        .map_err(|error| error.to_string())?;
    assert!(route.accepts_origin(&history_url));
    assert!(!route.accepts_navigation(&history_url));
    assert!(
        !route.accepts_origin(
            &Url::parse("http://127.0.0.1:8188/#current-workflow")
                .map_err(|error| error.to_string())?
        )
    );
    Ok(())
}

#[test]
fn transport_refuses_private_native_operations_and_excessive_bytes() -> Result<(), String> {
    let endpoint =
        ComfyEndpoint::parse("http://localhost:32981/").map_err(|error| error.to_string())?;
    let route = PanelRoute::new(&endpoint, "fixture-session-0001".into())?;
    let message = json!({"protocol":"sugarcubes.canvas", "session":route.session(), "type":"read", "version":3});
    let size = serde_json::to_vec(&message)
        .map_err(|error| error.to_string())?
        .len();
    assert!(route.accepts_message(&message, size));
    assert!(!route.accepts_message(&message, size - 1));
    assert!(route.accepts_message(
        &json!({"protocol":"sugarcubes.host", "session":route.session(), "type":"description", "version":1}),
        4096
    ));
    assert!(!route.accepts_message(
        &json!({"protocol":"native", "session":route.session(), "type":"snapshot.begin"}),
        4096
    ));
    assert!(!route.accepts_message(
        &json!({"protocol":"sugarcubes.canvas", "session":"stale-session-0001"}),
        4096
    ));
    Ok(())
}

#[test]
fn opaque_session_validation_has_no_partial_matches() -> Result<(), String> {
    let endpoint =
        ComfyEndpoint::parse("http://localhost:32981/").map_err(|error| error.to_string())?;
    for invalid in ["short", "fixture-session-0001\n", "fixture_session_0001"] {
        assert!(PanelRoute::new(&endpoint, invalid.into()).is_err());
    }
    Ok(())
}
