// SPDX-License-Identifier: AGPL-3.0-or-later
// Copyright (C) 2026 Artificial Sweetener and contributors
//! Define owned application contracts independently of desktop and execution adapters.

pub mod appearance;
pub mod application_launch;
pub mod backend_custody;
pub mod canvas_native;
pub mod canvas_surface;
pub mod configuration;
/// Bound independent invocation facts without native coordinator authority.
pub mod coordinator_entry;
pub mod crash;
pub mod desktop_session;
pub mod diagnostics;
pub mod execution;
pub mod host;
pub mod host_backend;
pub mod host_canvas_renderer;
pub mod host_file_choice;
pub mod host_file_drag;
pub mod host_release_notes;
pub mod host_session_notice;
pub mod host_update_report;
pub mod host_updates;
pub mod incident;
pub mod installation;
pub mod instance_conflict;
pub mod lifecycle;
pub mod localization;
pub mod memory;
pub mod panel;
pub mod presentation;
pub mod recovery_supervisor;
pub mod startup;
pub mod transcript;
pub mod update;
pub mod windows_long_paths;
