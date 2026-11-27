// SPDX-License-Identifier: AGPL-3.0-or-later
// Copyright (C) 2026 Artificial Sweetener and contributors
//! Qualify early publication: finished rows reach a valid update, and the rest follows exactly.
use super::*;
use crate::EarlyPublication;
use sugarsubstitute_canvas::DocumentSnapshot;
use sugarsubstitute_image_ops::{Filter, Reconstruction};

const DETAIL: Reconstruction = Reconstruction::Finished(Filter::Lanczos3);

struct Scene {
    snapshot: DocumentSnapshot,
    view: Viewport,
    matte: Pixel,
}
impl Scene {
    fn new(context: &JobContext) -> Result<Self, RenderError> {
        let extent = Extent::new(512, 512)?;
        let mut view = Viewport::new(Extent::new(300, 300)?)?;
        view.zoom_at(0.75, [0.0; 2])?;
        Ok(Self { snapshot: image_document(extent, context)?.snapshot(), view, matte: black()? })
    }
    fn renderer(&self, context: &JobContext) -> Result<CpuRenderer<Gradient>, RenderError> {
        CpuRenderer::new(
            Gradient { extent: Extent::new(512, 512)?, constant: None },
            128,
            context.memory(),
        )
    }
    fn request(
        &self,
        reconstruction: Reconstruction,
        target: u64,
        base: Option<u64>,
        damage: DamagePlan,
    ) -> Result<RenderRequest<'_>, RenderError> {
        Ok(RenderRequest {
            document: &self.snapshot,
            comparison: None,
            view: self.view,
            reconstruction,
            matte: self.matte,
            target: stamp(target)?,
            base: base.map(stamp).transpose()?,
            damage,
        })
    }
    fn quick(&self, target: u64, base: Option<u64>) -> Result<RenderRequest<'_>, RenderError> {
        let quick = Reconstruction::navigation_for_display_zoom(self.view.zoom())?;
        self.request(quick, target, base, DamagePlan::full(self.view.surface()))
    }
    /// The finished detail picture, prepared without interruption.
    fn reference(&self, context: &JobContext) -> Result<CpuSurface, RenderError> {
        let full = DamagePlan::full(self.view.surface());
        let update =
            self.renderer(context)?.prepare(self.request(DETAIL, 1, None, full)?, context)?;
        CpuSurface::from_prepared(update)
    }
    fn rows(&self, from: u32) -> Result<DamagePlan, RenderError> {
        let surface = self.view.surface();
        let mut damage = DamagePlan::unchanged(surface);
        damage.include(Region::new(0, from, surface.width(), surface.height() - from)?);
        Ok(damage)
    }
}

#[test]
fn a_softened_surface_keeps_its_finished_rows_and_a_repair_finishes_the_rest() -> harness::TestResult
{
    execute(|context| {
        let scene = Scene::new(context)?;
        let reference = scene.reference(context)?;
        let mut renderer = scene.renderer(context)?;
        let full = DamagePlan::full(scene.view.surface());
        let mut preparation = renderer.begin(scene.request(DETAIL, 1, None, full)?, context)?;
        assert!(matches!(
            renderer.publish_early(&mut preparation, scene.quick(1, None)?, context)?,
            EarlyPublication::NotYet
        ));
        loop {
            assert!(renderer.step(&mut preparation, context)?.is_none());
            match renderer.publish_early(&mut preparation, scene.quick(1, None)?, context)? {
                EarlyPublication::NotYet => {}
                EarlyPublication::Softened => break,
                EarlyPublication::Rows(_) => {
                    return Err(RenderError::Invalid("A whole surface was cut into rows"));
                }
            }
        }
        assert_eq!(preparation.soft_from(), Some(128));
        // Asked again, a softened preparation has nothing more to give early.
        assert!(matches!(
            renderer.publish_early(&mut preparation, scene.quick(1, None)?, context)?,
            EarlyPublication::NotYet
        ));
        let update = loop {
            if let Some(update) = renderer.step(&mut preparation, context)? {
                break update;
            }
        };
        let mut surface = CpuSurface::from_prepared(update)?;
        let finished = 128 * 300;
        assert!(surface.pixels()[..finished] == reference.pixels()[..finished]);
        assert!(surface.pixels()[finished..] != reference.pixels()[finished..]);

        let rest =
            renderer.prepare(scene.request(DETAIL, 2, Some(1), scene.rows(128)?)?, context)?;
        surface.apply(&rest)?;
        assert!(surface.pixels() == reference.pixels());
        Ok(())
    })
}

#[test]
fn a_repair_band_publishes_its_finished_rows_as_a_smaller_repair() -> harness::TestResult {
    execute(|context| {
        let scene = Scene::new(context)?;
        let reference = scene.reference(context)?;
        let mut renderer = scene.renderer(context)?;
        // A complete surface of the quick reconstruction stands in for a softened frame.
        let mut surface =
            CpuSurface::from_prepared(renderer.prepare(scene.quick(1, None)?, context)?)?;
        let band = scene.request(DETAIL, 2, Some(1), scene.rows(40)?)?;
        let mut preparation = renderer.begin(band, context)?;
        let update = loop {
            assert!(renderer.step(&mut preparation, context)?.is_none());
            match renderer.publish_early(&mut preparation, scene.quick(2, Some(1))?, context)? {
                EarlyPublication::NotYet => {}
                EarlyPublication::Rows(update) => break update,
                EarlyPublication::Softened => {
                    return Err(RenderError::Invalid("A repair band was softened"));
                }
            }
        };
        assert_eq!(preparation.soft_from(), Some(128));
        assert!(renderer.step(&mut preparation, context).is_err());
        assert_eq!(
            update.plan().dirty().regions().collect::<Vec<_>>(),
            [Region::new(0, 40, 300, 88)?]
        );
        surface.apply(&update)?;
        assert!(surface.pixels()[40 * 300..128 * 300] == reference.pixels()[40 * 300..128 * 300]);
        assert!(surface.pixels()[128 * 300..] != reference.pixels()[128 * 300..]);

        let rest =
            renderer.prepare(scene.request(DETAIL, 3, Some(2), scene.rows(128)?)?, context)?;
        surface.apply(&rest)?;
        assert!(surface.pixels()[40 * 300..] == reference.pixels()[40 * 300..]);
        Ok(())
    })
}

#[test]
fn an_update_that_moves_retained_pixels_is_never_published_early() -> harness::TestResult {
    execute(|context| {
        let scene = Scene::new(context)?;
        let mut renderer = scene.renderer(context)?;
        let surface = scene.view.surface();
        let full = DamagePlan::full(surface);
        drop(renderer.prepare(scene.request(DETAIL, 1, None, full)?, context)?);
        let moved = DamagePlan::pan(surface, 0, 200)?;
        let mut preparation = renderer.begin(scene.request(DETAIL, 2, Some(1), moved)?, context)?;
        loop {
            assert!(matches!(
                renderer.publish_early(&mut preparation, scene.quick(2, Some(1))?, context)?,
                EarlyPublication::NotYet
            ));
            if renderer.step(&mut preparation, context)?.is_some() {
                break;
            }
        }
        assert_eq!(preparation.soft_from(), None);
        Ok(())
    })
}
