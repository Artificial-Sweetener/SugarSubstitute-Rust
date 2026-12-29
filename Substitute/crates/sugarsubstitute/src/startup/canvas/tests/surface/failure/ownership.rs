// SPDX-License-Identifier: AGPL-3.0-or-later
// Copyright (C) 2026 Artificial Sweetener and contributors
//! A picture that could not be shown is the failure of its own attachment, and of nothing else.

use super::*;

const SECOND: Address<'static> = Address { workflow: "second", attachment: 2 };

/// Select an output that no longer exists on the committed first tab; its reply says so.
fn fail_first(host: &mut Host) -> Result<(), Box<dyn Error>> {
    commit_red(host)?;
    host.send(1, 5, "surface.select", select("missing.png"))?;
    answers(&host.expect(5, "error")?, Address::ORIGINAL, 5);
    host.quiesce()
}

/// Whether the session currently holds a failure against the document it shows.
fn failed(host: &Host) -> bool {
    host.fixture
        .canvas
        .session
        .as_ref()
        .is_some_and(crate::native_canvas::session::Session::source_failed)
}

/// Commit `SECOND` with no output, as a tab that has not generated anything does.
fn commit_empty_second(host: &mut Host) -> Result<(), Box<dyn Error>> {
    host.send_to(SECOND, 7, "surface.prepare", json!({}))?;
    answers(&host.expect(7, "ready")?, SECOND, 7);
    host.send_to(SECOND, 8, "surface.geometry", geometry(80, 40, true))?;
    answers(&host.expect(8, "applied")?, SECOND, 8);
    host.send_to(SECOND, 9, "surface.commit", json!({}))?;
    answers(&host.expect(9, "applied")?, SECOND, 9);
    host.quiesce()
}

#[test]
fn an_empty_tab_opens_after_the_previous_tabs_picture_failed() -> Result<(), Box<dyn Error>> {
    hosted(Host::new(0)?, |host| {
        fail_first(host)?;
        commit_empty_second(host)?;
        host.send_to(SECOND, 10, "surface.select", select("green.png"))?;
        answers(&host.expect(10, "applied")?, SECOND, 10);
        host.quiesce()?;
        assert_eq!(host.shown(), Some(Shade::Green));
        idle(host)
    })
}

#[test]
fn an_empty_tab_opens_after_the_failed_tab_was_closed() -> Result<(), Box<dyn Error>> {
    hosted(Host::new(0)?, |host| {
        fail_first(host)?;
        host.send(1, 6, "surface.release", json!({}))?;
        answers(&host.expect(6, "applied")?, Address::ORIGINAL, 6);
        commit_empty_second(host)?;
        idle(host)
    })
}

#[test]
fn leaving_a_staged_tab_returns_the_failure_to_the_tab_that_owns_it() -> Result<(), Box<dyn Error>>
{
    hosted(Host::new(0)?, |host| {
        fail_first(host)?;
        assert!(failed(host));
        host.send_to(SECOND, 7, "surface.prepare", json!({}))?;
        answers(&host.expect(7, "ready")?, SECOND, 7);
        assert!(!failed(host));
        host.send_to(SECOND, 8, "surface.release", json!({}))?;
        answers(&host.expect(8, "applied")?, SECOND, 8);
        host.quiesce()?;
        assert!(failed(host));
        host.send(1, 9, "surface.select", select("green.png"))?;
        answers(&host.expect(9, "applied")?, Address::ORIGINAL, 9);
        assert!(!failed(host));
        host.quiesce()?;
        assert_eq!(host.shown(), Some(Shade::Green));
        idle(host)
    })
}

#[test]
fn closing_with_a_picture_that_could_not_be_shown_is_an_ordinary_close()
-> Result<(), Box<dyn Error>> {
    hosted(Host::new(0)?, |host| {
        fail_first(host)?;
        assert!(failed(host));
        idle(host)
    })
}
