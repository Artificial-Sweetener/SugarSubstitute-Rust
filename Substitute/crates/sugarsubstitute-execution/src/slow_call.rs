// SPDX-License-Identifier: AGPL-3.0-or-later
// Copyright (C) 2026 Artificial Sweetener and contributors
//! Name the call that held its thread, so a stalled native step is traced to the call.
//!
//! One native worker runs every native lifecycle step, so a call that waits on a slow disk,
//! a filter driver or another process delays every other native wait. A call held this long
//! is reported by name when it returns.
use std::time::{Duration, Instant};

/// How long a call may hold its thread before it is reported.
const SLOW_CALL: Duration = Duration::from_millis(200);

/// Reports the named call when it is dropped after holding its thread for [`SLOW_CALL`] or more.
#[must_use = "the call is timed until this guard drops"]
pub struct SlowCall {
    call: &'static str,
    started: Instant,
}

impl SlowCall {
    /// Start timing `call`; the guard reports it when dropped.
    pub fn start(call: &'static str) -> Self {
        Self { call, started: Instant::now() }
    }
}

impl Drop for SlowCall {
    fn drop(&mut self) {
        let held = self.started.elapsed();
        if held >= SLOW_CALL {
            tracing::warn!(
                operation = "native_slow_call",
                call = self.call,
                held_ms = u64::try_from(held.as_millis()).unwrap_or(u64::MAX),
                "One native call held its thread"
            );
        }
    }
}
