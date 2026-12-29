// SPDX-License-Identifier: AGPL-3.0-or-later
// Copyright (C) 2026 Artificial Sweetener and contributors
//! A reload asked for while ComfyUI is away reaches its owners only once ComfyUI is back.
use super::*;
use crate::startup::platform_tests::{Platform, running_host};
use sugarsubstitute_desktop::{MainReloadReason, StartupWindowContent};
type TestResult = Result<(), Box<dyn Error>>;

fn reload(identity: MainIdentity, reason: MainReloadReason) -> DesktopStartupObservation {
    DesktopStartupObservation::MainReloadRequested { identity, reason }
}
fn current(host: &StartupHost<Platform>) -> Result<MainIdentity, Box<dyn Error>> {
    Ok(host.main_identity().ok_or("Main identity absent")?)
}
fn ask(host: &mut StartupHost<Platform>, reason: MainReloadReason) -> TestResult {
    let identity = current(host)?;
    host.observe(reload(identity, reason))
}

#[test]
fn a_reload_asked_for_while_comfyui_is_away_waits_and_is_carried_out_once() -> TestResult {
    let mut host = running_host()?;
    host.child.waiting_reloads = vec![MainReloadReason::Navigation];
    ask(&mut host, MainReloadReason::Navigation)?;
    host.advance_held_reload()?;
    assert!(host.child.reloads.is_empty(), "the page was given up while ComfyUI was away");
    host.child.waiting_reloads.clear();
    host.advance_held_reload()?;
    host.advance_held_reload()?;
    assert_eq!(host.child.reloads, [(current(&host)?, MainReloadReason::Navigation)]);
    Ok(())
}

#[test]
fn a_reload_with_comfyui_running_is_carried_out_at_once() -> TestResult {
    let mut host = running_host()?;
    ask(&mut host, MainReloadReason::Navigation)?;
    assert_eq!(host.child.reloads, [(current(&host)?, MainReloadReason::Navigation)]);
    Ok(())
}

/// Only an open page can wait for a ComfyUI nobody is starting.
#[test]
fn a_browser_that_dies_while_its_reload_waits_ends_the_wait() -> TestResult {
    let mut host = running_host()?;
    host.child.waiting_reloads = vec![MainReloadReason::Navigation];
    ask(&mut host, MainReloadReason::Navigation)?;
    ask(&mut host, MainReloadReason::ProcessFailed)?;
    host.child.waiting_reloads.clear();
    host.advance_held_reload()?;
    assert_eq!(host.child.reloads, [(current(&host)?, MainReloadReason::ProcessFailed)]);
    Ok(())
}

#[test]
fn a_window_that_closes_drops_the_reload_it_still_held() -> TestResult {
    let mut host = running_host()?;
    host.child.waiting_reloads = vec![MainReloadReason::Navigation];
    ask(&mut host, MainReloadReason::Navigation)?;
    sugarsubstitute_desktop::WindowContent::request_shutdown(&mut host)?;
    host.child.waiting_reloads.clear();
    host.advance_held_reload()?;
    assert!(host.child.reloads.is_empty());
    Ok(())
}
