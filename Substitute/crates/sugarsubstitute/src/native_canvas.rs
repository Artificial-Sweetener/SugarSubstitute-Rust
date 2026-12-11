// SPDX-License-Identifier: AGPL-3.0-or-later
// Copyright (C) 2026 Artificial Sweetener and contributors
//! Compose one native canvas session independently of its desktop host.

pub(crate) mod budget;
pub(crate) mod config;
mod coverage;
#[cfg(feature = "native-composition")]
pub(crate) mod drag_staging;
pub(crate) mod gpu_policy;
#[cfg(feature = "native-composition")]
pub(crate) mod mask_file_pixels;
pub(crate) mod proof;
pub(crate) mod session;
mod work;
mod work_error;
