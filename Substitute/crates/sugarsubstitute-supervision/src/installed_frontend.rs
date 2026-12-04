// SPDX-License-Identifier: AGPL-3.0-or-later
// Copyright (C) 2026 Artificial Sweetener and contributors
//! Inspect installed frontend bytes under strict temporary pins and retain an immutable snapshot.
//!
//! Every effect requires an admitted finite Readiness/InfrastructureLifecycle context.
//! The composing owner retains this capsule before submitting its factory. Cancellation
//! can discard a job result without disposing partial files or their original charge.
//! Successful inspection releases every file/search handle before publishing the snapshot.
//! Its active generation retains expected hashes, not a lock or guarantee over current disk bytes.
//! Attachment uses this read-only owner without acquiring backend/process authority.

#[cfg(feature = "boundary-fixtures")]
#[doc(hidden)]
pub mod boundary_fixture;
mod manifest;
pub(crate) use manifest::{cube_version as validate_cube_metadata, pack_project};
#[allow(unsafe_code)]
mod native;
mod progress;
mod state;
#[cfg(test)]
mod tests;
mod types;
pub use state::{InstalledFrontendLease, InstalledFrontendOwner};
pub use types::{
    FrontendAsset, FrontendInstallationInput, FrontendSourceError, FrontendSourceManifest,
};

/// Peak known installation custody, including fixed inventories and native-path scratch.
pub const FRONTEND_SOURCE_BYTES: u64 = 32 * 1024 * 1024;
/// Additional admission for final closure; inventory and native handles retain their inspection charge.
pub const FRONTEND_SOURCE_CLOSE_BYTES: u64 = 4096;
/// Maximum served runtime assets across the frontend and SugarCubes directories.
pub const MAX_FRONTEND_ASSETS: usize = 4096;
/// Maximum individual runtime asset bytes; source maps are excluded from this cohort.
pub const MAX_FRONTEND_ASSET_BYTES: u64 = 8 * 1024 * 1024;
/// Maximum aggregate expected served runtime asset bytes. ComfyUI frontend 1.59 serves about
/// 43 MiB without source maps and SugarCubes about 22 MiB, so the bound leaves room for both to
/// grow; assets are streamed, never retained, so it bounds inspection work rather than memory.
pub const MAX_FRONTEND_TOTAL_BYTES: u64 = 128 * 1024 * 1024;
/// Fixed streamed-file and streamed-response hash scratch in bytes.
pub const FRONTEND_STREAM_BYTES: usize = 32 * 1024;
