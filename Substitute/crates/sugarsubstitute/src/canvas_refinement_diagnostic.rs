// SPDX-License-Identifier: AGPL-3.0-or-later
// Copyright (C) 2026 Artificial Sweetener and contributors
//! One closed record per camera motion that ended on a soft picture, relayed to the application
//! log: how long the finished detail took to reach the screen after the motion settled.
//!
//! While the camera moves the canvas shows a coarser navigation backing; the sharp picture is the
//! detail backing prepared for the settled camera. The record names the wait between the two and
//! what ran in it, so a picture that stays soft names whether detail was slow to prepare, was
//! prepared more than once, or waited behind navigation frames.
use std::time::Duration;

/// One settled camera motion awaiting its detail, timed on the session's navigation clock.
#[derive(Clone, Copy, Debug)]
pub(crate) struct RefinementWatch {
    settled: Duration,
    navigation: u64,
    detail_jobs: u64,
}

impl RefinementWatch {
    /// Begin watching a camera that settled at `now`.
    pub(crate) const fn start(now: Duration) -> Self {
        Self { settled: now, navigation: 0, detail_jobs: 0 }
    }

    /// A detail preparation was submitted for the settled camera.
    pub(crate) fn detail_submitted(&mut self) {
        self.detail_jobs = self.detail_jobs.saturating_add(1);
    }

    /// A softer frame reached the screen while detail was awaited: navigation, or detail kept
    /// from the camera before the motion.
    pub(crate) fn navigation_shown(&mut self) {
        self.navigation = self.navigation.saturating_add(1);
    }

    /// The detail reached the screen at `now`.
    pub(crate) fn detail_shown(self, now: Duration) -> Record {
        Record {
            shown: u64::try_from(now.saturating_sub(self.settled).as_micros()).unwrap_or(u64::MAX),
            navigation: self.navigation,
            detail_jobs: self.detail_jobs,
        }
    }
}

/// One refinement: whole microseconds from the settle to the detail on screen, the softer
/// frames shown meanwhile and the detail preparations submitted for it.
#[derive(Clone, Copy, Debug, Eq, PartialEq)]
pub(crate) struct Record {
    pub(crate) shown: u64,
    pub(crate) navigation: u64,
    pub(crate) detail_jobs: u64,
}

impl Record {
    /// Write this record on the child's diagnostic output.
    pub(crate) fn emit(self) {
        tracing::info!(
            operation = "canvas_refinement",
            schema = 1,
            shown_us = self.shown,
            navigation = self.navigation,
            detail_jobs = self.detail_jobs
        );
    }

    /// Accept exactly the schema-one line `emit` writes, within the child-output scratch.
    #[cfg(feature = "windows-native-host")]
    pub(crate) fn parse(bytes: &[u8]) -> Option<Self> {
        if bytes.len() > 512 {
            return None;
        }
        let text = std::str::from_utf8(bytes).ok()?.trim_end_matches('\r');
        let (prefix, fields) = text.split_once("operation=\"canvas_refinement\" ")?;
        if prefix.contains("operation=")
            || !prefix.ends_with("sugarsubstitute::canvas_refinement_diagnostic: ")
        {
            return None;
        }
        let mut fields = fields.split_ascii_whitespace();
        let mut field = |name: &str| fields.next()?.strip_prefix(name)?.strip_prefix('=');
        if field("schema")? != "1" {
            return None;
        }
        let shown = number(field("shown_us")?)?;
        let navigation = number(field("navigation")?)?;
        let detail_jobs = number(field("detail_jobs")?)?;
        if fields.next().is_some() {
            return None;
        }
        Some(Self { shown, navigation, detail_jobs })
    }

    /// Write the relayed refinement timing to the application log under the child's run.
    #[cfg(feature = "windows-native-host")]
    pub(crate) fn relay(self, run: sugarsubstitute_contracts::lifecycle::RunKey) {
        tracing::info!(operation = "desktop_child_canvas_refinement", run = ?run,
            shown_ms = self.shown as f64 / 1000.0, navigation = self.navigation,
            detail_jobs = self.detail_jobs,
            "A settled camera motion showed its finished detail");
    }
}

/// Refuse signs, padding and overflow at the passive wire boundary.
#[cfg(feature = "windows-native-host")]
fn number(value: &str) -> Option<u64> {
    if value.is_empty()
        || value.len() > 1 && value.starts_with('0')
        || !value.bytes().all(|b| b.is_ascii_digit())
    {
        return None;
    }
    value.parse().ok()
}

#[cfg(all(test, feature = "windows-native-host"))]
#[path = "canvas_refinement_diagnostic/tests.rs"]
mod tests;
