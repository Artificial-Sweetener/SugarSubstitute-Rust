// SPDX-License-Identifier: AGPL-3.0-or-later
// Copyright (C) 2026 Artificial Sweetener and contributors
//! Retain unpublished patch storage while a worker fills one bounded tile per step.
use super::*;
use sugarsubstitute_image_ops::{MAX_RASTER_SAMPLE_BATCH, RegionTiles};

pub(crate) struct SiblingRegions {
    regions: [Region; MAX_RASTER_SAMPLE_BATCH],
    length: usize,
}
impl SiblingRegions {
    pub(crate) fn as_slice(&self) -> &[Region] {
        &self.regions[..self.length]
    }
    pub(crate) const fn len(&self) -> usize {
        self.length
    }
}

pub(crate) struct Preparation {
    update: PreparedUpdate,
    patch: usize,
    tiles: Option<std::iter::Peekable<RegionTiles>>,
    failed: bool,
}
impl Preparation {
    pub(crate) fn new(update: UpdatePlan, memory: &MemoryLease) -> Result<Self, RenderError> {
        Ok(Self {
            update: PreparedUpdate::allocate(update, memory)?,
            patch: 0,
            tiles: None,
            failed: false,
        })
    }
    /// Peek a bounded left-to-right group without consuming its first output tile.
    pub(crate) fn sibling_regions(&mut self, maximum: usize) -> Option<SiblingRegions> {
        if self.failed {
            return None;
        }
        let region = self.update.patches.get(self.patch).and_then(Option::as_ref)?.region;
        let tiles = self.tiles.get_or_insert_with(|| region.tiles().peekable());
        let mut remaining = tiles.clone();
        let first = remaining.next()?;
        let mut result = SiblingRegions { regions: [first; MAX_RASTER_SAMPLE_BATCH], length: 1 };
        let maximum = maximum.clamp(1, MAX_RASTER_SAMPLE_BATCH);
        for region in remaining.take(maximum - 1) {
            if region.y() != first.y() || region.height() != first.height() {
                break;
            }
            result.regions[result.length] = region;
            result.length += 1;
        }
        Some(result)
    }
    pub(crate) fn fail(&mut self) {
        self.failed = true;
    }
    /// Return true only after every patch pixel has been produced and validated.
    pub(crate) fn step(
        &mut self,
        mut produce: impl FnMut(Region, Region, &mut [u32]) -> Result<(), RenderError>,
    ) -> Result<bool, RenderError> {
        if self.failed {
            return Err(RenderError::Invalid("Failed canvas preparation cannot resume"));
        }
        let Some(patch) = self.update.patches.get_mut(self.patch).and_then(Option::as_mut) else {
            return Ok(true);
        };
        let tiles = self.tiles.get_or_insert_with(|| patch.region.tiles().peekable());
        let tile = tiles.next().ok_or(RenderError::Invalid("Canvas preparation lost its tile"))?;
        self.failed = true;
        produce(tile, patch.region, &mut patch.pixels)?;
        for y in tile.y()..tile.bottom() {
            let start = (y - patch.region.y()) as usize * patch.region.width() as usize
                + (tile.x() - patch.region.x()) as usize;
            if patch.pixels[start..start + tile.width() as usize]
                .iter()
                .any(|pixel| !is_premultiplied_word(*pixel))
            {
                return Err(RenderError::Invalid(
                    "Canvas presentation requires premultiplied device pixels",
                ));
            }
        }
        self.failed = false;
        if tiles.peek().is_none() {
            self.patch += 1;
            self.tiles = None;
        }
        Ok(self.update.patches.get(self.patch).is_none_or(Option::is_none))
    }
    pub(crate) fn finish(self) -> PreparedUpdate {
        self.update
    }
    /// Exact application-assigned destination generation.
    pub(crate) const fn target(&self) -> FrameStamp {
        self.update.update.target
    }
    /// Whether the single patch repaints the whole surface.
    pub(crate) fn repaints_surface(&self) -> bool {
        self.band().is_some_and(|band| band == self.update.update.damage.dirty().surface().region())
    }
    /// The single full-width patch of an update that copies no retained pixels.
    fn band(&self) -> Option<Region> {
        let damage = &self.update.update.damage;
        let mut regions = damage.dirty().regions();
        let band = regions.next()?;
        (damage.blit().is_none()
            && regions.next().is_none()
            && band.x() == 0
            && band.width() == damage.dirty().surface().width())
        .then_some(band)
    }
    /// The device row a full-width band has been produced up to, while rows remain: reported
    /// only between tile rows, after at least one, so everything above it is complete.
    pub(crate) fn produced_through(&mut self) -> Option<u32> {
        if self.failed || self.patch != 0 {
            return None;
        }
        let band = self.band()?;
        let next = *self.tiles.as_mut()?.peek()?;
        (next.x() == band.x() && next.y() > band.y()).then_some(next.y())
    }
    /// Keep only the rows above `row` as a complete, smaller repair of the same base.
    /// # Errors
    /// Rejects an update that is not a partly produced full-width repair band.
    pub(crate) fn finish_above(mut self, row: u32) -> Result<PreparedUpdate, RenderError> {
        const INVALID: RenderError =
            RenderError::Invalid("Canvas preparation has no finished rows to keep");
        if self.produced_through() != Some(row) || self.update.update.base.is_none() {
            return Err(INVALID);
        }
        let surface = self.update.update.damage.dirty().surface();
        let patch = self.update.patches[0].as_mut().ok_or(INVALID)?;
        let rows = row - patch.region.y();
        patch.region = Region::new(patch.region.x(), patch.region.y(), patch.region.width(), rows)?;
        patch.pixels.truncate(rows as usize * patch.region.width() as usize);
        let mut damage = DamagePlan::unchanged(surface);
        damage.include(patch.region);
        self.update.update =
            UpdatePlan::new(self.update.update.target, self.update.update.base, damage)?;
        Ok(self.update)
    }
}
