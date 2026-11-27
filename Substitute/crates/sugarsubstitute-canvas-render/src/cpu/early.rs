// SPDX-License-Identifier: AGPL-3.0-or-later
// Copyright (C) 2026 Artificial Sweetener and contributors
//! Let a slow preparation publish the rows it has finished before it finishes the rest.
//!
//! A preparation produces its tiles row by row and publishes one complete update. When its job
//! decides the picture has waited long enough, the rows already finished can reach the screen:
//! a repair band is cut at the last finished row, and a whole-surface update has its remaining
//! rows produced with the quick navigation reconstruction instead. Either way the published
//! update is complete and valid, and names the first row a later repair still has to finish.
//! A preparation that is never asked publishes exactly as it always has.
use super::*;

/// What a preparation gave when asked to publish early.
pub enum EarlyPublication {
    /// Nothing can be published yet: no whole row is finished, or the update cannot be divided.
    /// Keep stepping.
    NotYet,
    /// The remaining rows are now produced with the quick reconstruction. Keep stepping; the
    /// complete update follows sooner.
    Softened,
    /// The finished rows as a complete smaller repair of the same base. The preparation is over;
    /// the rows below keep the base's pixels.
    Rows(Box<PreparedUpdate>),
}

impl CpuPreparation {
    /// The first device row that is not finished detail once this preparation's update is
    /// applied, or none when every requested row is.
    pub const fn soft_from(&self) -> Option<u32> {
        self.soft_from
    }
}

impl<S: RasterSource> CpuRenderer<S> {
    /// Publish what `preparation` has finished, when it stands between two rows of tiles.
    ///
    /// `quick` is the same request with the navigation reconstruction that fills the rows a
    /// whole-surface update has not reached; a repair band ignores it.
    /// # Errors
    /// Rejects a `quick` request for another frame and preserves compilation failures.
    pub fn publish_early(
        &mut self,
        preparation: &mut CpuPreparation,
        quick: RenderRequest<'_>,
        context: &JobContext,
    ) -> Result<EarlyPublication, RenderError> {
        check(context)?;
        if preparation.soft_from.is_some() || preparation.batch_remaining != 0 {
            return Ok(EarlyPublication::NotYet);
        }
        let Some(pending) = preparation.pending.as_mut() else {
            return Ok(EarlyPublication::NotYet);
        };
        let Some(row) = pending.produced_through() else {
            return Ok(EarlyPublication::NotYet);
        };
        self.evaluator.release_region_batch();
        if pending.repaints_surface() {
            if quick.target != pending.target()
                || quick.view.surface() != self.evaluator.graph().extent(preparation.output)?
            {
                return Err(RenderError::Invalid("Quick reconstruction belongs to another frame"));
            }
            let (graph, output) = self.compile(&quick, true)?.into_parts();
            self.evaluator.replace_graph(graph);
            preparation.output = output;
            preparation.soft_from = Some(row);
            return Ok(EarlyPublication::Softened);
        }
        let pending = preparation
            .pending
            .take()
            .ok_or(RenderError::Invalid("Canvas preparation already completed"))?;
        preparation.soft_from = Some(row);
        Ok(EarlyPublication::Rows(Box::new(pending.finish_above(row)?)))
    }
}
