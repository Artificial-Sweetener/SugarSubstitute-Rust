// SPDX-License-Identifier: AGPL-3.0-or-later
// Copyright (C) 2026 Artificial Sweetener and contributors
//! Bounded demand-driven CPU evaluation with feature-owned process-local tile reuse.
mod blur;
mod resampled;
mod reuse;
use crate::{
    Extent, Graph, ImageError, NodeId, Operation, Pixel, RasterSamples, Region, Sampling,
    TILE_EDGE, Tile, TileRetention,
    buffer::Buffer,
    check,
    raster_source::{MAX_RASTER_SAMPLE_BATCH, RasterSampleRequest, RasterSource},
};
use std::sync::Arc;
use sugarsubstitute_contracts::execution::{JobContext, MemoryClaim, MemoryLease};

/// Cumulative observable work, useful for tests and headless performance qualification.
#[derive(Clone, Copy, Debug, Default, Eq, PartialEq)]
pub struct EvaluationStats {
    /// Tiles actually computed, including intermediate graph nodes.
    pub computed_tiles: u64,
    /// Pixels actually computed across all operation regions, including intermediate work.
    pub computed_pixels: u64,
    /// Requests served by an existing immutable tile allocation.
    pub reused_tiles: u64,
    /// Exact source pixels requested through the asset boundary.
    pub source_pixels: u64,
    /// Number of graph tiles retained by the evaluator, excluding outside owners.
    pub resident_tiles: usize,
}

/// CPU evaluator with bounded process-local retention and execution-backed allocations.
/// This is image reuse policy, not a scheduler, memory admission owner or persistent cache.
/// Move it between owned jobs; native presentation receives immutable tiles only.
pub struct Evaluator<S> {
    graph: Graph,
    source: S,
    cache: TileRetention<Tile>,
    stats: EvaluationStats,
    memory: MemoryLease,
    evaluation_depth: usize,
}

struct StagedSparseTile {
    samples: RasterSamples,
    buffer: Buffer,
}

impl<S: RasterSource> Evaluator<S> {
    /// Query a structural content footprint without decoding, allocation, recency updates or I/O.
    /// The caller retains graph semantics and uses the result only as an admission-time hint.
    pub fn has_cached_region(&self, content: [u8; 32], region: Region) -> bool {
        self.cache.contains_region(content, region)
    }
    /// Retain a graph/source and bounded tile inventory under the original execution reservation.
    /// # Errors
    /// Rejects excessive/zero tile retention, allocator failure and insufficient admitted memory.
    pub fn new(
        graph: Graph,
        source: S,
        maximum_tiles: usize,
        memory: &MemoryLease,
    ) -> Result<Self, ImageError> {
        let cache = TileRetention::new(maximum_tiles, memory)?;
        Ok(Self {
            graph,
            source,
            cache,
            stats: EvaluationStats::default(),
            memory: memory.clone(),
            evaluation_depth: 0,
        })
    }
    /// Immutable semantics used for all evaluation requests.
    pub const fn graph(&self) -> &Graph {
        &self.graph
    }
    /// Replace graph semantics while retaining tiles with identical structural content keys.
    /// Source adapters must keep every asset ID bound to the same immutable original content.
    /// Call on the preparation worker so retiring the preceding graph does not burden native input.
    pub fn replace_graph(&mut self, graph: Graph) {
        self.cache.release_batch();
        self.graph = graph;
    }
    /// Current cumulative work and process-local retention.
    pub fn stats(&self) -> EvaluationStats {
        EvaluationStats { resident_tiles: self.cache.len(), ..self.stats }
    }
    /// Maximum same-row output regions worth preparing as one group: as many as can safely
    /// retain one planned sparse source spine, or a row of filtered resamples computed together.
    /// # Errors
    /// Rejects a foreign output and preserves planner cancellation or graph failures.
    pub fn region_batch_limit(
        &self,
        output: NodeId,
        context: &JobContext,
    ) -> Result<usize, ImageError> {
        let plan = self.graph.sparse_source_plan(output, context)?;
        Ok(if plan.source().is_some() {
            plan.maximum_regions(self.cache.capacity()).min(MAX_RASTER_SAMPLE_BATCH)
        } else {
            resampled::RESAMPLED_GROUP
        })
    }
    /// Prepare what a bounded same-row group of output regions shares, in existing semantic tile
    /// retention: its sparse source batch, or its filtered resamples computed side by side.
    ///
    /// All sparse source reads must succeed before any staged tile enters retention. Ordinary DAG
    /// evaluation still owns vector coverage, masks, adjustments, composition and publication.
    /// Single-region groups remain on the scalar evaluator path.
    /// # Errors
    /// Rejects invalid groups and preserves graph, source, memory and worker-control failures.
    pub fn prepare_regions(
        &mut self,
        output: NodeId,
        regions: &[Region],
        context: &JobContext,
    ) -> Result<(), ImageError> {
        self.cache.release_batch();
        if regions.len() <= 1 {
            return Ok(());
        }
        check(context)?;
        let first = regions[0];
        if regions.len() > MAX_RASTER_SAMPLE_BATCH
            || regions.iter().any(|region| {
                region.y() != first.y()
                    || region.height() != first.height()
                    || region.width() > TILE_EDGE
                    || region.height() > TILE_EDGE
            })
            || regions.windows(2).any(|pair| pair[0].right() > pair[1].x())
        {
            return Err(ImageError::Invalid("Invalid sparse output region batch"));
        }
        let plan = self.graph.sparse_source_plan(output, context)?;
        let Some(source) = plan.source() else {
            return self.prepare_resampled_regions(output, regions, context);
        };
        if regions.len() > plan.maximum_regions(self.cache.capacity()) {
            return Err(ImageError::Invalid("Sparse output region batch exceeds retention"));
        }
        self.cache.prefer_level(self.graph.requested_pyramid_level(output)?);
        let key = self.graph.fingerprint(source)?;
        let level = self.graph.pyramid_level(source)?;
        let _metadata = self.claim(
            (regions.len() * (size_of::<StagedSparseTile>() + size_of::<RasterSampleRequest<'_>>()))
                as u64
                + 128,
        )?;
        let mut staged = Vec::new();
        staged.try_reserve_exact(regions.len())?;
        let mut asset = None;
        for &region in regions {
            if let Some(tile) = self.cache.find(key, region, level) {
                self.cache.insert_for_batch(key, region, level, tile)?;
                continue;
            }
            let Some((current, samples)) = plan.samples(&self.graph, region)? else {
                continue;
            };
            if asset.is_some_and(|asset| asset != current) {
                return Err(ImageError::Invalid("Sparse source batch mixed raster assets"));
            }
            asset = Some(current);
            staged.push(StagedSparseTile { samples, buffer: self.allocate(region)? });
        }
        if staged.len() <= 1 {
            return Ok(());
        }
        let asset = asset.ok_or(ImageError::Invalid("Sparse source batch lost its asset"))?;
        let mut requests = Vec::new();
        requests.try_reserve_exact(staged.len())?;
        requests.extend(staged.iter_mut().map(|staged| RasterSampleRequest {
            samples: &staged.samples,
            output: &mut staged.buffer.pixels,
        }));
        self.source.read_sample_batch(asset, &mut requests, context)?;
        check(context)?;
        drop(requests);
        let source_pixels = staged
            .iter()
            .fold(0_u64, |pixels, staged| pixels.saturating_add(staged.buffer.region.pixels()));
        self.stats.source_pixels = self.stats.source_pixels.saturating_add(source_pixels);
        self.stats.computed_tiles = self.stats.computed_tiles.saturating_add(staged.len() as u64);
        self.stats.computed_pixels = self.stats.computed_pixels.saturating_add(source_pixels);
        for staged in staged {
            let region = staged.buffer.region;
            if let Err(cause) = self.cache.insert_for_batch(
                key,
                region,
                level,
                Arc::new(Tile { buffer: staged.buffer }),
            ) {
                self.cache.release_batch();
                return Err(cause);
            }
        }
        Ok(())
    }
    /// Release transient sparse-leaf custody after its complete sibling group is consumed.
    pub fn release_region_batch(&mut self) {
        self.cache.release_batch();
    }
    /// Release the evaluator's tile references. Outside retained results keep their charges.
    pub fn clear_tiles(&mut self) {
        self.cache.clear();
    }
    /// Release one reconstructible cache-only tile reference under shared allocation pressure.
    /// Outside immutable results keep their original claims and prevent their own eviction.
    pub fn evict_one(&mut self) -> bool {
        self.cache.evict_unpinned(|_| true)
    }
    /// Evaluate one image-space tile. Edge tiles clip to the node's extent.
    /// Returned pixels remain charged through their final owner, after this job or evaluator ends.
    /// # Errors
    /// Reports invalid requests, memory/allocator pressure, cancellation/deadline and source errors.
    pub fn tile(
        &mut self,
        node: NodeId,
        x: u32,
        y: u32,
        context: &JobContext,
    ) -> Result<Arc<Tile>, ImageError> {
        let region = self.graph.extent(node)?.tile_region(x, y)?;
        self.region(node, region, context)
    }
    /// Evaluate an exact bounded output region, preserving global sample phase at repair edges.
    /// Dependencies still reuse aligned source/pyramid tiles; a narrow exposed strip does not
    /// force reconstruction of an entire output tile. Width and height are at most `TILE_EDGE`.
    /// # Errors
    /// Rejects out-of-bounds/excessive regions and preserves admission, control and source errors.
    pub fn region(
        &mut self,
        node: NodeId,
        region: Region,
        context: &JobContext,
    ) -> Result<Arc<Tile>, ImageError> {
        if self.evaluation_depth == 0 {
            self.cache.prefer_level(self.graph.requested_pyramid_level(node)?);
        }
        self.evaluation_depth += 1;
        let result = self.compute_region(node, region, context);
        self.evaluation_depth -= 1;
        result
    }
    fn compute_region(
        &mut self,
        node: NodeId,
        region: Region,
        context: &JobContext,
    ) -> Result<Arc<Tile>, ImageError> {
        check(context)?;
        if region.width() > TILE_EDGE
            || region.height() > TILE_EDGE
            || region.intersection(self.graph.extent(node)?.region()) != Some(region)
        {
            return Err(ImageError::Invalid("Invalid bounded evaluation region"));
        }
        let key = self.graph.fingerprint(node)?;
        let level = self.graph.pyramid_level(node)?;
        if let Some(tile) = self.cache.find(key, region, level) {
            self.stats.reused_tiles = self.stats.reused_tiles.saturating_add(1);
            return Ok(tile);
        }
        let operation = self.graph.operation(node)?;
        if let Some(tile) = self.alias_input(operation, region, context)? {
            check(context)?;
            self.cache.insert(key, region, level, Arc::clone(&tile));
            self.stats.reused_tiles = self.stats.reused_tiles.saturating_add(1);
            return Ok(tile);
        }
        let mut output = self.allocate(region)?;
        match operation {
            Operation::Raster { asset, .. } => {
                self.source.read(asset, region, &mut output.pixels, context)?;
                self.stats.source_pixels = self.stats.source_pixels.saturating_add(region.pixels());
            }
            Operation::Coverage { source, .. } => {
                self.graph.coverage_source(source)?.read_pixels(region, &mut output.pixels)?;
            }
            Operation::Solid { color, .. } => output.pixels.fill(color),
            Operation::Rectangle { shape, translation, .. } => {
                for y in region.y()..region.bottom() {
                    check(context)?;
                    let vertical = shape.axis_coverage(
                        crate::SamplingAxis::Vertical,
                        i64::from(y) - i64::from(translation[1]),
                    );
                    for x in region.x()..region.right() {
                        let horizontal = shape.axis_coverage(
                            crate::SamplingAxis::Horizontal,
                            i64::from(x) - i64::from(translation[0]),
                        );
                        let coverage = horizontal * vertical;
                        let index = (y - region.y()) as usize * region.width() as usize
                            + (x - region.x()) as usize;
                        output.pixels[index] =
                            Pixel::premultiplied(shape.color.0.map(|value| value * coverage))?;
                    }
                }
            }
            Operation::Resample { input, sampling, .. } => {
                if let Some((asset, samples)) = self.graph.sampled_source(node, region)? {
                    self.source.read_samples(asset, &samples, &mut output.pixels, context)?;
                    self.stats.source_pixels =
                        self.stats.source_pixels.saturating_add(region.pixels());
                } else if let Some((source, samples)) = self.graph.sampled_coverage(node, region)? {
                    self.graph
                        .coverage_source(source)?
                        .read_samples(&samples, &mut output.pixels)?;
                } else {
                    let dependency = self.graph.required_inputs(node, region)?[0]
                        .ok_or(ImageError::Invalid("Missing resample dependency"))?
                        .1;
                    let input_pixels = self.input(input, dependency, context)?;
                    if sampling.filter() == crate::Filter::Nearest {
                        crate::resample::nearest(
                            &input_pixels,
                            self.graph.extent(input)?,
                            sampling,
                            &mut output,
                            context,
                        )?;
                    } else {
                        let mut scratch = self.allocate(Region::new(
                            region.x(),
                            dependency.y(),
                            region.width(),
                            dependency.height(),
                        )?)?;
                        let _tables = self.claim(32 * 1024)?;
                        crate::resample::render(
                            &input_pixels,
                            self.graph.extent(input)?,
                            sampling,
                            &mut output,
                            &mut scratch,
                            context,
                        )?;
                    }
                }
            }
            Operation::GaussianBlur { input, blur } => {
                self.blur(input, blur, &mut output, context)?
            }
            Operation::Exposure { input, stops } => {
                let input = self.point_input(input, region, context)?;
                let factor = stops.exp2();
                for (output, input) in output.pixels.iter_mut().zip(input.pixels()) {
                    *output = Pixel::premultiplied([
                        input.0[0] * factor,
                        input.0[1] * factor,
                        input.0[2] * factor,
                        input.0[3],
                    ])?;
                }
            }
            Operation::Over { background, foreground } => {
                let background = self.point_input(background, region, context)?;
                let foreground = self.point_input(foreground, region, context)?;
                for ((output, background), foreground) in
                    output.pixels.iter_mut().zip(background.pixels()).zip(foreground.pixels())
                {
                    *output = foreground.over(*background)?;
                }
            }
            Operation::Mask { input, mask } => {
                let mask = self.point_input(mask, region, context)?;
                if mask.pixels().iter().any(|pixel| pixel.0[3] > 0.0) {
                    let input = self.point_input(input, region, context)?;
                    for ((output, input), mask) in
                        output.pixels.iter_mut().zip(input.pixels()).zip(mask.pixels())
                    {
                        *output = Pixel::premultiplied(input.0.map(|value| value * mask.0[3]))?;
                    }
                }
            }
            Operation::Mix { original, adjusted, mask, opacity } => {
                let original = self.point_input(original, region, context)?;
                let mask = self.point_input(mask, region, context)?;
                if opacity == 0.0 || mask.pixels().iter().all(|pixel| pixel.0[3] == 0.0) {
                    output.pixels.copy_from_slice(original.pixels());
                } else {
                    let adjusted = self.point_input(adjusted, region, context)?;
                    for (((output, original), adjusted), mask) in output
                        .pixels
                        .iter_mut()
                        .zip(original.pixels())
                        .zip(adjusted.pixels())
                        .zip(mask.pixels())
                    {
                        let coverage = opacity * mask.0[3];
                        *output = Pixel::premultiplied(std::array::from_fn(|channel| {
                            original.0[channel] * (1.0 - coverage) + adjusted.0[channel] * coverage
                        }))?;
                    }
                }
            }
        }
        check(context)?;
        let tile = Arc::new(Tile { buffer: output });
        self.cache.insert(key, region, level, Arc::clone(&tile));
        self.stats.computed_tiles = self.stats.computed_tiles.saturating_add(1);
        self.stats.computed_pixels = self.stats.computed_pixels.saturating_add(region.pixels());
        Ok(tile)
    }
    /// Keep intrinsic image/mip storage aligned while propagating exact regions through operations.
    fn point_input(
        &mut self,
        node: NodeId,
        region: Region,
        context: &JobContext,
    ) -> Result<Arc<Tile>, ImageError> {
        if !self.aligned(node)? {
            return self.region(node, region, context);
        }
        let x = region.x() / TILE_EDGE;
        let y = region.y() / TILE_EDGE;
        if self.graph.extent(node)?.tile_region(x, y)? == region {
            return self.tile(node, x, y, context);
        }
        Ok(Arc::new(Tile { buffer: self.input(node, region, context)? }))
    }
    /// Whether a node's pixels are stored on the shared tile grid: an asset or a pyramid level.
    fn aligned(&self, node: NodeId) -> Result<bool, ImageError> {
        Ok(match self.graph.operation(node)? {
            Operation::Raster { .. } => true,
            Operation::Resample { input, extent, sampling } => {
                sampling == Sampling::resize(self.graph.extent(input)?, extent)
            }
            _ => false,
        })
    }
    /// Gather only a bounded operation halo from source graph tiles, releasing each borrowed tile
    /// before requesting the next. Recursive pyramid evaluation never gathers a full base image.
    fn input(
        &mut self,
        node: NodeId,
        region: Region,
        context: &JobContext,
    ) -> Result<Buffer, ImageError> {
        let mut buffer = self.allocate(region)?;
        for y in region.y() / TILE_EDGE..=(region.bottom() - 1) / TILE_EDGE {
            for x in region.x() / TILE_EDGE..=(region.right() - 1) / TILE_EDGE {
                let tile = self.tile(node, x, y, context)?;
                let overlap = tile
                    .region()
                    .intersection(region)
                    .ok_or(ImageError::Invalid("Missing input tile intersection"))?;
                for row in overlap.y()..overlap.bottom() {
                    let source = (row - tile.region().y()) as usize
                        * tile.region().width() as usize
                        + (overlap.x() - tile.region().x()) as usize;
                    let target = (row - region.y()) as usize * region.width() as usize
                        + (overlap.x() - region.x()) as usize;
                    let count = overlap.width() as usize;
                    buffer.pixels[target..target + count]
                        .copy_from_slice(&tile.pixels()[source..source + count]);
                }
            }
        }
        Ok(buffer)
    }
    fn allocate(&mut self, region: Region) -> Result<Buffer, ImageError> {
        if region.width() > 2 * TILE_EDGE + 16 || region.height() > 2 * TILE_EDGE + 16 {
            return Err(ImageError::Invalid("Operation dependency exceeds bounded tile workspace"));
        }
        let memory = self.claim(region.pixels() * size_of::<Pixel>() as u64 + 128)?;
        Buffer::new(region, memory)
    }
    fn claim(&mut self, bytes: u64) -> Result<MemoryClaim, ImageError> {
        loop {
            match self.memory.claim(bytes) {
                Ok(claim) => return Ok(claim),
                Err(cause) => {
                    if !self.cache.evict_unpinned(|_| true) {
                        return Err(cause.into());
                    }
                }
            }
        }
    }
}
