// SPDX-License-Identifier: AGPL-3.0-or-later
// Copyright (C) 2026 Artificial Sweetener and contributors
//! Straight RGBA mask-file encoding shared by capture and native loader channel decoding.

/// ComfyUI's alpha channel represents uncovered pixels in a mask file.
pub(crate) const fn inverse_alpha(alpha: u8) -> u8 {
    u8::MAX - alpha
}

/// Store coverage in all color channels and uncovered pixels in alpha.
pub(crate) const fn from_coverage(coverage: u8) -> [u8; 4] {
    [coverage, coverage, coverage, inverse_alpha(coverage)]
}
