// SPDX-License-Identifier: AGPL-3.0-or-later
// Copyright (C) 2026 Artificial Sweetener and contributors
//! Pump the authenticated independent custody helper without product windows.
#[path = "backend_custody/capture.rs"]
mod capture;
#[path = "backend_custody/cleanup.rs"]
mod cleanup;
#[path = "backend_custody/installation.rs"]
mod installation;
#[path = "backend_custody/lifetime.rs"]
mod lifetime;
#[path = "backend_custody/role.rs"]
mod role;
#[path = "backend_custody/terminal.rs"]
mod terminal;
#[path = "backend_custody/witness_report.rs"]
mod witness_report;
use std::{error::Error, ffi::OsString};
/// Parse and run only this dedicated headless role through the existing desktop pump.
///
/// This helper outlives the coordinator it watches. When that coordinator died (it crashed,
/// panicked, or stopped responding and was ended), nothing else is left to say so: once the
/// helper's own work has settled, it tells the user.
pub(super) fn run(arguments: impl IntoIterator<Item = OsString>) -> Result<(), Box<dyn Error>> {
    let role = role::Role::parse(arguments)?;
    let locale = role.locale;
    let owner = role.key.owner();
    let installation = role.installation.clone();
    let mut lifetime = lifetime::Lifetime::new(role);
    let pumped = sugarsubstitute_desktop::run_headless(&mut lifetime);
    let exit = lifetime.host_exit();
    witness_report::present(
        exit,
        lifetime.parent_stacks(),
        witness_report::left_report(exit, installation.as_deref(), &owner),
        locale.as_str(),
        || witness_report::remember_presented(installation.as_deref(), &owner),
        sugarsubstitute_desktop::show_running_failure,
    );
    pumped?;
    Ok(())
}
