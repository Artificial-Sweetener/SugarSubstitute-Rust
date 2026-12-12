// SPDX-License-Identifier: AGPL-3.0-or-later
// Copyright (C) 2026 Artificial Sweetener and contributors
//! Own explicit startup intake, admitted configuration and retained real entry sessions.
#[path = "production/backend_custody.rs"]
mod backend_custody;
#[path = "production/child.rs"]
pub(crate) mod child;
mod child_transport_diagnostic;
#[path = "production/configuration.rs"]
mod configuration;
#[path = "production/coordinator_authority.rs"]
mod coordinator_authority;
#[path = "production/coordinator_backend.rs"]
mod coordinator_backend;
mod coordinator_custody;
#[path = "production/dispatch.rs"]
mod dispatch;
#[path = "production/entry.rs"]
mod entry;
#[path = "production/entry_activation.rs"]
mod entry_activation;
#[path = "production/entry_bootstrap.rs"]
mod entry_bootstrap;
#[path = "production/entry_failure.rs"]
mod entry_failure;
#[path = "production/entry_runner.rs"]
mod entry_runner;
#[path = "production/parent_lifecycle.rs"]
mod parent_lifecycle;
#[path = "production/qualification.rs"]
mod qualification;
#[path = "production/runtime.rs"]
mod runtime;
mod startup_readiness_diagnostic;

pub(crate) use runtime::{execute, execute_inherited};

/// Exit status of a failed application lifetime when its cause says more than failure: a caught
/// coordinator panic still exits as a panic, which its custody witness reports as a crash.
pub(crate) fn failure_exit_status(cause: &(dyn std::error::Error + 'static)) -> Option<u8> {
    entry_runner::find_panic(cause)
        .map(|_| sugarsubstitute_contracts::installation::PANIC_EXIT_CODE)
}

#[path = "production/diagnostic_helper.rs"]
mod diagnostic_helper;
#[path = "production/incident_host.rs"]
mod incident_host;
#[path = "production/reporter_role.rs"]
mod reporter_role;

#[path = "production/recovery_supervisor.rs"]
mod recovery_supervisor;

mod profile_conflict;
