// SPDX-License-Identifier: AGPL-3.0-or-later
// Copyright (C) 2026 Artificial Sweetener and contributors
//! Filtered resampling for a group of sibling output regions, computed side by side.
//!
//! Tile retention, source reads and memory admission stay on the job's own thread. Only the
//! convolution of already gathered pixels runs on the execution owner's helper threads, a bounded
//! round at a time, and every finished tile enters retention under the same key the ordinary
//! demand-driven evaluation looks up. Evaluating the regions afterwards therefore finds its
//! resampled inputs ready and produces the same pixels as evaluating them alone.
use super::*;
use crate::Filter;

/// Resampled tiles gathered, convolved together and retained before the next round begins.
const ROUND: usize = 16;

/// Sibling regions prepared together when no sparse source spine bounds the group.
pub(super) const RESAMPLED_GROUP: usize = 32;

/// One filtered resample with every allocation it needs already admitted.
struct Resampling {
    key: [u8; 32],
    level: Option<u8>,
    source: Extent,
    sampling: Sampling,
    input: Buffer,
    output: Buffer,
    scratch: Buffer,
    _tables: MemoryClaim,
}

/// Evaluations reached from a group's outputs: every visited one, and the filtered resamples
/// among them that retention does not hold yet.
#[derive(Default)]
struct Demands {
    visited: Vec<(NodeId, Region)>,
    resampled: Vec<(NodeId, Region)>,
}

impl<S: RasterSource> Evaluator<S> {
    /// Prepare the filtered resamples a group of output regions consumes, across helper threads.
    ///
    /// Retention pressure is not an error here: a resample that could not be admitted, or that
    /// retention released again, is computed by the ordinary evaluation of its region.
    pub(super) fn prepare_resampled_regions(
        &mut self,
        output: NodeId,
        regions: &[Region],
        context: &JobContext,
    ) -> Result<(), ImageError> {
        self.cache.prefer_level(self.graph.requested_pyramid_level(output)?);
        let mut demands = Demands::default();
        for &region in regions {
            self.demand(output, region, &mut demands)?;
        }
        self.resample(&demands.resampled, context)
    }

    /// Record what evaluating `region` of `node` would resample, through point operations.
    fn demand(
        &mut self,
        node: NodeId,
        region: Region,
        demands: &mut Demands,
    ) -> Result<(), ImageError> {
        if demands.visited.contains(&(node, region)) {
            return Ok(());
        }
        demands.visited.try_reserve(1)?;
        demands.visited.push((node, region));
        let key = self.graph.fingerprint(node)?;
        if self.cache.find(key, region, self.graph.pyramid_level(node)?).is_some() {
            return Ok(());
        }
        match self.graph.operation(node)? {
            Operation::Resample { sampling, .. } => {
                if sampling.filter() != Filter::Nearest
                    && self.graph.sampled_source(node, region)?.is_none()
                    && self.graph.sampled_coverage(node, region)?.is_none()
                {
                    demands.resampled.try_reserve(1)?;
                    demands.resampled.push((node, region));
                }
            }
            operation @ (Operation::Exposure { .. }
            | Operation::Over { .. }
            | Operation::Mask { .. }
            | Operation::Mix { .. }) => {
                for input in operation.inputs().into_iter().flatten() {
                    if self.aligned(input)?
                        && self
                            .graph
                            .extent(input)?
                            .tile_region(region.x() / TILE_EDGE, region.y() / TILE_EDGE)?
                            != region
                    {
                        self.demand_tiles(input, region, demands)?;
                    } else {
                        self.demand(input, region, demands)?;
                    }
                }
            }
            _ => {}
        }
        Ok(())
    }

    /// Record the aligned tiles of `node` that gathering `region` from it reads.
    fn demand_tiles(
        &mut self,
        node: NodeId,
        region: Region,
        demands: &mut Demands,
    ) -> Result<(), ImageError> {
        let extent = self.graph.extent(node)?;
        for y in region.y() / TILE_EDGE..=(region.bottom() - 1) / TILE_EDGE {
            for x in region.x() / TILE_EDGE..=(region.right() - 1) / TILE_EDGE {
                self.demand(node, extent.tile_region(x, y)?, demands)?;
            }
        }
        Ok(())
    }

    /// Compute the demanded resamples a round at a time, coarser pyramid inputs first.
    fn resample(
        &mut self,
        demanded: &[(NodeId, Region)],
        context: &JobContext,
    ) -> Result<(), ImageError> {
        // One resample alone gains nothing over its ordinary evaluation.
        if demanded.len() <= 1 {
            return Ok(());
        }
        for round in demanded.chunks(ROUND) {
            check(context)?;
            let mut inputs = Demands::default();
            for &(node, region) in round {
                let (input, dependency) = self.resample_dependency(node, region)?;
                self.demand_tiles(input, dependency, &mut inputs)?;
            }
            // A working set beyond retention would be released before this round reads it.
            if inputs.resampled.len() <= self.cache.capacity() / 2 {
                self.resample(&inputs.resampled, context)?;
            }
            drop(inputs);
            let mut gathered = Vec::new();
            gathered.try_reserve_exact(round.len())?;
            for &(node, region) in round {
                match self.gather(node, region, context) {
                    Ok(Some(resampling)) => gathered.push(resampling),
                    Ok(None) => {}
                    Err(ImageError::Memory(_)) => break,
                    Err(cause) => return Err(cause),
                }
            }
            context.try_for_each_chunk_mut(&mut gathered, 1, |_, group| {
                group.iter_mut().try_for_each(|resampling| {
                    crate::resample::render(
                        &resampling.input,
                        resampling.source,
                        resampling.sampling,
                        &mut resampling.output,
                        &mut resampling.scratch,
                        context,
                    )
                })
            })?;
            check(context)?;
            for resampling in gathered {
                let region = resampling.output.region;
                self.cache.insert(
                    resampling.key,
                    region,
                    resampling.level,
                    Arc::new(Tile { buffer: resampling.output }),
                );
                self.stats.computed_tiles = self.stats.computed_tiles.saturating_add(1);
                self.stats.computed_pixels =
                    self.stats.computed_pixels.saturating_add(region.pixels());
            }
        }
        Ok(())
    }

    fn resample_dependency(
        &self,
        node: NodeId,
        region: Region,
    ) -> Result<(NodeId, Region), ImageError> {
        self.graph.required_inputs(node, region)?[0]
            .ok_or(ImageError::Invalid("Missing resample dependency"))
    }

    /// Admit and fill everything one resample reads, unless retention gained its tile meanwhile.
    fn gather(
        &mut self,
        node: NodeId,
        region: Region,
        context: &JobContext,
    ) -> Result<Option<Resampling>, ImageError> {
        let key = self.graph.fingerprint(node)?;
        let level = self.graph.pyramid_level(node)?;
        let Operation::Resample { sampling, .. } = self.graph.operation(node)? else {
            return Ok(None);
        };
        if self.cache.find(key, region, level).is_some() {
            return Ok(None);
        }
        let (input, dependency) = self.resample_dependency(node, region)?;
        let output = self.allocate(region)?;
        let scratch = self.allocate(Region::new(
            region.x(),
            dependency.y(),
            region.width(),
            dependency.height(),
        )?)?;
        let tables = self.claim(32 * 1024)?;
        Ok(Some(Resampling {
            key,
            level,
            source: self.graph.extent(input)?,
            sampling,
            input: self.input(input, dependency, context)?,
            output,
            scratch,
            _tables: tables,
        }))
    }
}
