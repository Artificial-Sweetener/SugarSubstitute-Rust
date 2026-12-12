// SPDX-License-Identifier: AGPL-3.0-or-later
// Copyright (C) 2026 Artificial Sweetener and contributors
//! Fence delayed frames within a workflow occurrence while its native attachment changes.

use std::collections::VecDeque;
use sugarsubstitute_contracts::{
    canvas_surface::{CanvasSurfaceAddress, CanvasSurfacePreviewIdentity},
    startup::MainIdentity,
};

/// Retain the newest frame for at least a full 256-entry desktop workspace.
/// Older closed occurrences age out as the page opens additional workflows.
const WORKFLOW_HISTORY: usize = 256;

/// Keep observation order for one document navigation, independent of current attachment revision.
#[derive(Default)]
pub(super) struct PreviewOrder {
    navigation: Option<MainIdentity>,
    latest: VecDeque<(String, CanvasSurfacePreviewIdentity)>,
}

impl PreviewOrder {
    /// Allow newer frames and idempotent presentation of the exact newest frame.
    pub(super) fn admits(
        &self,
        navigation: MainIdentity,
        address: &CanvasSurfaceAddress,
        identity: &CanvasSurfacePreviewIdentity,
    ) -> bool {
        self.navigation != Some(navigation)
            || self
                .latest
                .iter()
                .find(|(session, _)| session == address.session_id())
                .is_none_or(|(_, latest)| order(identity) > order(latest) || identity == latest)
    }

    /// Advance the workflow frontier only after accepting its actual transfer.
    pub(super) fn record(
        &mut self,
        navigation: MainIdentity,
        address: &CanvasSurfaceAddress,
        identity: &CanvasSurfacePreviewIdentity,
    ) {
        if self.navigation != Some(navigation) {
            self.latest.clear();
            self.navigation = Some(navigation);
        }
        self.latest.retain(|(session, _)| session != address.session_id());
        if self.latest.len() == WORKFLOW_HISTORY {
            self.latest.pop_front();
        }
        self.latest.push_back((address.session_id().to_owned(), identity.clone()));
    }

    /// Clear the previous page's attribution at navigation retirement.
    pub(super) fn retire(&mut self, navigation: MainIdentity) {
        if self.navigation == Some(navigation) {
            self.navigation = None;
            self.latest.clear();
        }
    }
}

/// Workflow incarnation orders runs, and the wire sequence orders frames of one run.
fn order(identity: &CanvasSurfacePreviewIdentity) -> (u64, u64, u64) {
    (identity.generation(), identity.run_order(), identity.sequence())
}
