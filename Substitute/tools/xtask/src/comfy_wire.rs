// SPDX-License-Identifier: AGPL-3.0-or-later
// Copyright (C) 2026 Artificial Sweetener and contributors
//! Hold every ComfyUI server route the product names in Rust to its reviewed record.
//!
//! The editor reads private Comfy server routes directly over the wire. Each authored
//! production source that names one needs a record with its owning crate, the exact routes it
//! names and why, so a new wire read, or an old source that reaches a second route, fails
//! here before any host runs. The pack's own `/sugarcubes` routes are product HTTP and are
//! recorded apart from private Comfy routes. This gate reads string literals in Rust tokens,
//! so comments and documentation never count; it does not see an address assembled at run
//! time from parts that name no route. The scripts the host embeds for a page reach the
//! server and Comfy's page without a Rust literal; [`page_scripts`] holds each to its record.
use std::{
    collections::{BTreeMap, BTreeSet},
    path::Path,
};

use proc_macro2::{Delimiter, TokenStream, TokenTree};
use serde::Deserialize;

use crate::{
    error::{Failure, Result, read, require},
    policy::Architecture,
    source::{rust_files, test_source},
};

mod page_scripts;

/// The routes the Comfy server serves, each reviewed source that names one, and each
/// reviewed script the product embeds for a page.
#[derive(Deserialize)]
#[serde(deny_unknown_fields)]
pub(crate) struct Policy {
    schema_version: u32,
    source_roots: Vec<String>,
    /// First path segments of the server's routes, each spelled with its leading slash.
    server_routes: BTreeSet<String>,
    /// The first segment of the pack's own routes.
    product_route: String,
    records: Vec<Record>,
    /// Names that mean a page script reaches Comfy's page: its globals, settings, module
    /// paths and loaders.
    page_markers: BTreeSet<String>,
    page_scripts: Vec<page_scripts::PageScript>,
}

#[derive(Deserialize)]
#[serde(deny_unknown_fields)]
struct Record {
    path: String,
    owner: String,
    routes: BTreeSet<String>,
    boundary: Boundary,
    rationale: String,
}

/// Why a source may name a server route.
#[derive(Clone, Copy, Debug, Deserialize, Eq, PartialEq)]
#[serde(rename_all = "snake_case")]
enum Boundary {
    /// Requests a private Comfy route.
    ComfyClient,
    /// Requests one of the pack's own routes.
    ProductClient,
    /// Serves or names routes for test support outside the product's requests.
    Fixture,
    /// Holds route-shaped text that is never requested, such as a path pattern.
    Lexical,
}

/// Check every authored production Rust source under the policy's roots.
pub(crate) fn check(root: &Path, architecture: &Architecture, policy: &Policy) -> Result<()> {
    let mut sources = BTreeMap::new();
    for directory in &policy.source_roots {
        for path in rust_files(&root.join(directory))? {
            let relative = path
                .strip_prefix(root)
                .map_err(|error| Failure::external("relate wire-route source", error))?
                .to_string_lossy()
                .replace('\\', "/");
            if test_source(&relative) {
                continue;
            }
            let owners: Vec<_> = architecture
                .owners
                .iter()
                .filter(|owner| owner.owns(root, &path))
                .map(|owner| owner.package.clone())
                .collect();
            let [owner] = owners.as_slice() else {
                return Err(Failure::Policy(format!(
                    "comfy wire: {relative} needs exactly one authored owner"
                )));
            };
            sources.insert(relative, (owner.clone(), read(&path)?));
        }
    }
    verify(policy, &sources)?;
    let mut embedders: BTreeMap<String, BTreeSet<String>> = BTreeMap::new();
    for (path, (_, source)) in &sources {
        for script in page_scripts::embedded(path, source)? {
            embedders.entry(script).or_default().insert(path.clone());
        }
    }
    let mut contents = BTreeMap::new();
    for script in embedders.keys() {
        let file = root.join(script);
        if file.is_file() {
            contents.insert(script.clone(), read(&file)?);
        }
    }
    page_scripts::verify(
        &policy.page_scripts,
        &policy.page_markers,
        &policy.server_routes,
        &embedders,
        &contents,
    )
}

/// Compare the routes each source names with its record, both ways.
fn verify(policy: &Policy, sources: &BTreeMap<String, (String, String)>) -> Result<()> {
    require(policy.schema_version == 1, "comfy wire: unsupported schema")?;
    require(
        policy.server_routes.contains(&policy.product_route)
            && policy.server_routes.iter().all(|route| segment(route).is_some()),
        "comfy wire: server routes must be single segments and include the product route",
    )?;
    let mut records = BTreeMap::new();
    for record in &policy.records {
        require(
            records.insert(record.path.as_str(), record).is_none()
                && !record.rationale.trim().is_empty()
                && !record.routes.is_empty(),
            format!("comfy wire: duplicate, unexplained or empty record {}", record.path),
        )?;
        let (owner, _) = sources
            .get(&record.path)
            .ok_or_else(|| Failure::Policy(format!("comfy wire: stale record {}", record.path)))?;
        require(
            &record.owner == owner,
            format!("comfy wire: {} is owned by {owner}, not {}", record.path, record.owner),
        )?;
        let product = record.routes.iter().filter(|route| **route == policy.product_route).count();
        let fits = match record.boundary {
            Boundary::ComfyClient => product == 0,
            Boundary::ProductClient => product == record.routes.len(),
            Boundary::Fixture => record.path.contains("fixture"),
            Boundary::Lexical => true,
        };
        require(
            fits,
            format!("comfy wire: {} does not fit its {:?} record", record.path, record.boundary),
        )?;
    }
    for (path, (_, source)) in sources {
        let named = named_routes(source, &policy.server_routes)?;
        let recorded = records.get(path.as_str()).map(|record| &record.routes);
        if named.is_empty() && recorded.is_none() {
            continue;
        }
        require(
            recorded == Some(&named),
            format!(
                "comfy wire: {path} names {named:?} but its record reviews {:?}; record the reviewed route with its owner",
                recorded.cloned().unwrap_or_default()
            ),
        )?;
    }
    Ok(())
}

/// The route's single segment, without its slash.
fn segment(route: &str) -> Option<&str> {
    route.strip_prefix('/').filter(|rest| !rest.is_empty() && !rest.contains('/'))
}

/// Every server route a string literal in this source names, outside documentation.
fn named_routes(source: &str, routes: &BTreeSet<String>) -> Result<BTreeSet<String>> {
    let stream: TokenStream =
        source.parse().map_err(|error| Failure::external("parse wire-route source", error))?;
    let mut named = BTreeSet::new();
    literals(stream, &mut |text| {
        for route in routes {
            if routes_in(text, route) {
                named.insert(route.clone());
            }
        }
    });
    Ok(named)
}

fn literals(stream: TokenStream, found: &mut impl FnMut(&str)) {
    for tree in stream {
        match tree {
            TokenTree::Group(group) => {
                let documentation = group.delimiter() == Delimiter::Bracket
                    && matches!(group.stream().into_iter().next(), Some(TokenTree::Ident(name)) if name == "doc");
                if !documentation {
                    literals(group.stream(), found);
                }
            }
            TokenTree::Literal(literal) => found(&literal.to_string()),
            TokenTree::Ident(_) | TokenTree::Punct(_) => {}
        }
    }
}

/// A route is named where its segment follows a slash that does not continue a file name,
/// a drive or a host, and ends the text or is followed by a separator.
fn routes_in(text: &str, route: &str) -> bool {
    route_named(text, route, "?/#{\"")
}

/// Match the endpoint under Comfy's API mount as well as its first path segment.
fn route_named(text: &str, route: &str, separators: &str) -> bool {
    text.match_indices(route).any(|(start, _)| {
        let prefix = &text[..start];
        let before = prefix.strip_suffix("/api").unwrap_or(prefix).chars().next_back();
        let after = text[start + route.len()..].chars().next();
        !before.is_some_and(|c| c.is_alphanumeric() || "_.:\\-".contains(c))
            && after.is_none_or(|c| separators.contains(c))
    })
}

#[cfg(test)]
mod tests;
