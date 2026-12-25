// SPDX-License-Identifier: AGPL-3.0-or-later
// Copyright (C) 2026 Artificial Sweetener and contributors
//! Hold every script the product embeds for a page to its reviewed record.
//!
//! The desktop host evaluates these scripts inside Comfy's page, where a script reaches
//! Comfy's globals, modules and routes without any Rust source naming them. Each script a
//! production source embeds needs a record with that source, a fingerprint of the contents
//! reviewed and what the script reaches in the page, so a new script, or a reviewed one that
//! changes, fails here before any host runs. The fingerprint holds the script to its review.
//! The reach is read lexically outside comments, from the markers the policy lists and the
//! server's routes; it names what the reviewer confirmed and does not follow a name the script
//! assembles at run time.
use std::collections::{BTreeMap, BTreeSet};

use proc_macro2::{TokenStream, TokenTree};
use serde::Deserialize;

use crate::{
    error::{Failure, Result, require},
    source::fingerprint_contents,
};

/// File kinds the host hands to a page as text.
const KINDS: [&str; 4] = [".js", ".mjs", ".html", ".css"];

/// One embedded script, the source that embeds it and what it reaches in the page.
#[derive(Deserialize)]
#[serde(deny_unknown_fields)]
pub(super) struct PageScript {
    pub(super) path: String,
    pub(super) embedder: String,
    pub(super) source_sha256: String,
    /// The policy's page markers and server routes the script names; empty when it names none.
    pub(super) reaches: BTreeSet<String>,
    pub(super) rationale: String,
}

/// The page scripts a Rust source embeds, resolved from the source's folder or its crate root.
pub(super) fn embedded(path: &str, source: &str) -> Result<BTreeSet<String>> {
    let stream: TokenStream =
        source.parse().map_err(|error| Failure::external("parse embedding source", error))?;
    let mut found = BTreeSet::new();
    embedded_in(stream, path, &mut found);
    Ok(found)
}

fn embedded_in(stream: TokenStream, path: &str, found: &mut BTreeSet<String>) {
    let trees: Vec<TokenTree> = stream.into_iter().collect();
    for (index, tree) in trees.iter().enumerate() {
        let TokenTree::Group(group) = tree else { continue };
        let included = index >= 2
            && matches!(&trees[index - 1], TokenTree::Punct(mark) if mark.as_char() == '!')
            && matches!(&trees[index - 2], TokenTree::Ident(name) if name == "include_str" || name == "include_bytes");
        if !included {
            embedded_in(group.stream(), path, found);
            continue;
        }
        let mut texts = Vec::new();
        strings(group.stream(), &mut texts);
        let from_crate = texts.iter().any(|text| text == "CARGO_MANIFEST_DIR");
        if let Some(target) =
            texts.iter().rev().find(|text| KINDS.iter().any(|kind| text.ends_with(kind)))
        {
            found.insert(resolved(path, target, from_crate));
        }
    }
}

fn strings(stream: TokenStream, texts: &mut Vec<String>) {
    for tree in stream {
        match tree {
            TokenTree::Group(group) => strings(group.stream(), texts),
            TokenTree::Literal(literal) => {
                let text = literal.to_string();
                if let (Some(start), Some(end)) = (text.find('"'), text.rfind('"'))
                    && start < end
                {
                    texts.push(text[start + 1..end].to_owned());
                }
            }
            TokenTree::Ident(_) | TokenTree::Punct(_) => {}
        }
    }
}

/// Join an include target to its base and fold `.` and `..`, as the compiler resolves it.
fn resolved(path: &str, target: &str, from_crate: bool) -> String {
    let folder = path.rsplit_once('/').map_or("", |(folder, _)| folder);
    let base =
        if from_crate { path.split_once("/src/").map_or(folder, |(root, _)| root) } else { folder };
    let mut parts: Vec<&str> = Vec::new();
    for part in base.split('/').chain(target.split('/')) {
        match part {
            "" | "." => {}
            ".." => {
                parts.pop();
            }
            part => parts.push(part),
        }
    }
    parts.join("/")
}

/// Compare the embedded scripts with their records, both ways.
///
/// `embedders` maps each embedded script to every source that embeds it, and `contents` holds
/// each embedded script's text.
pub(super) fn verify(
    records: &[PageScript],
    markers: &BTreeSet<String>,
    routes: &BTreeSet<String>,
    embedders: &BTreeMap<String, BTreeSet<String>>,
    contents: &BTreeMap<String, String>,
) -> Result<()> {
    let mut reviewed = BTreeMap::new();
    for record in records {
        require(
            reviewed.insert(record.path.as_str(), record).is_none()
                && !record.rationale.trim().is_empty(),
            format!("comfy wire: duplicate or unexplained page script record {}", record.path),
        )?;
        require(
            embedders
                .get(&record.path)
                .is_some_and(|sources| sources.len() == 1 && sources.contains(&record.embedder)),
            format!(
                "comfy wire: stale page script record {}; {} alone must embed it",
                record.path, record.embedder
            ),
        )?;
    }
    for (script, sources) in embedders {
        let record = reviewed.get(script.as_str()).ok_or_else(|| {
            Failure::Policy(format!(
                "comfy wire: {sources:?} embeds page script {script} without a record; record what it reaches in the page"
            ))
        })?;
        let text = contents.get(script).ok_or_else(|| {
            Failure::Policy(format!("comfy wire: page script {script} is not in the repository"))
        })?;
        let current = fingerprint_contents(&[(script.clone(), text.clone())])?;
        require(
            record.source_sha256 == current,
            format!(
                "comfy wire: page script {script} changed; review what it reaches in the page and record {current}"
            ),
        )?;
        let reached = reach(text, markers, routes);
        require(
            record.reaches == reached,
            format!(
                "comfy wire: page script {script} reaches {reached:?} but its record reviews {:?}",
                record.reaches
            ),
        )?;
    }
    Ok(())
}

/// The policy's markers and server routes a script names outside its comments.
fn reach(script: &str, markers: &BTreeSet<String>, routes: &BTreeSet<String>) -> BTreeSet<String> {
    let code = without_comments(script);
    markers
        .iter()
        .filter(|marker| code.contains(marker.as_str()))
        .chain(routes.iter().filter(|route| route_named(&code, route)))
        .cloned()
        .collect()
}

/// A route is named where its segment starts a path and ends at a quote or a separator.
fn route_named(code: &str, route: &str) -> bool {
    code.match_indices(route).any(|(start, _)| {
        let before = code[..start].chars().next_back();
        let after = code[start + route.len()..].chars().next();
        !before.is_some_and(|c| c.is_alphanumeric() || "_.:\\-".contains(c))
            && after.is_none_or(|c| "?/#{\"'`".contains(c))
    })
}

/// Blank line and block comments, leaving string and template text in place.
fn without_comments(script: &str) -> String {
    let mut code = String::with_capacity(script.len());
    let mut characters = script.chars().peekable();
    let mut quote = None;
    while let Some(character) = characters.next() {
        match (quote, character) {
            (Some(_), '\\') => {
                code.push(character);
                code.extend(characters.next());
            }
            (Some(open), _) => {
                if character == open {
                    quote = None;
                }
                code.push(character);
            }
            (None, '"' | '\'' | '`') => {
                quote = Some(character);
                code.push(character);
            }
            (None, '/') if characters.peek() == Some(&'/') => {
                for skipped in characters.by_ref() {
                    if skipped == '\n' {
                        code.push('\n');
                        break;
                    }
                }
            }
            (None, '/') if characters.peek() == Some(&'*') => {
                characters.next();
                let mut star = false;
                for skipped in characters.by_ref() {
                    if star && skipped == '/' {
                        break;
                    }
                    star = skipped == '*';
                }
                code.push(' ');
            }
            (None, _) => code.push(character),
        }
    }
    code
}

#[cfg(test)]
mod tests;
