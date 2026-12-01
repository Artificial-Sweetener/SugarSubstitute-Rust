// SPDX-License-Identifier: AGPL-3.0-or-later
// Copyright (C) 2026 Artificial Sweetener and contributors
//! Own localized native incident presentation independently of webviews and backends.
mod contract;
/// Test-only pure request metadata from the actual surface state owner.
#[cfg(feature = "boundary-fixtures")]
pub mod copy_fixture;
mod error;
#[cfg(target_os = "windows")]
mod preparation;
mod state;
/// One Fluent report window for crashes, startup failure, another copy running and update failure.
pub mod surface;
mod view;
pub use contract::*;
pub use error::{ReportSurfaceError, ReportSurfaceFailure};
#[cfg(target_os = "windows")]
pub use preparation::{ReportSessionPreparation, run_prepared_report_surface};
pub use surface::run_report_surface;
pub use view::{NativeReportView, ReportOwnerProcess, ReportSurfaceOptions};
