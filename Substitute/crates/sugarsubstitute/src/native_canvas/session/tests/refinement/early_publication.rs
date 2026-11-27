// SPDX-License-Identifier: AGPL-3.0-or-later
// Copyright (C) 2026 Artificial Sweetener and contributors
//! A detail frame published before all its rows were finished stays owed its remaining rows.
use super::*;
use crate::native_canvas::session::preparation::repaint_soft_rows;
use sugarsubstitute_canvas_render::PreparedUpdate;
use sugarsubstitute_image_ops::{Filter, Region};

const DETAIL: Reconstruction = Reconstruction::Finished(Filter::Lanczos3);

/// Deliver one detail packet for the fixture's document as the session's current preparation.
fn deliver(
    session: &mut Session,
    wake: &Wake,
    boundary: &Boundary,
    generation: u64,
    base: Option<FrameStamp>,
    damage: impl FnOnce(Extent) -> DamagePlan + Send + 'static,
    soft_from: Option<u32>,
) -> Result<FrameStamp, Box<dyn Error>> {
    let snapshot =
        session.document.scene.as_ref().ok_or("Missing selected scene")?.document.snapshot();
    let document = (snapshot.identity(), snapshot.revision(), 0);
    let coverage = coverage::detail(session.document.tools.navigation().viewport())?;
    let view = coverage.viewport();
    let target =
        FrameStamp { surface: SurfaceId::new(1)?, generation: Generation::new(generation)? };
    let spec = session.spec(
        Operation::Infrastructure,
        JobClass::InfrastructureOrdinary,
        64 * 1024 * 1024,
        Duration::from_secs(30),
        None,
    )?;
    let runtime = session.runtime.as_ref().ok_or("Missing execution")?;
    let job = runtime.client.submit_blocking(&runtime.scope, spec, move |context| {
        let update = PreparedUpdate::prepare(
            target,
            base,
            damage(view.surface()),
            context.memory(),
            |_, output| {
                output.fill(0xff42_69a5);
                Ok(())
            },
        )?;
        let pixels = if base.is_none() {
            work::CpuPacket::Replace { surface: CpuSurface::from_prepared(update)? }
        } else {
            work::CpuPacket::Repair(Box::new(update))
        };
        Ok::<_, WorkError>(Packet {
            soft_from,
            sampling_scale: view.zoom(),
            tier: BackingTier::Detail,
            reconstruction: DETAIL,
            display_buffers: None,
            pixels: work::Pixels::Cpu(pixels),
            view,
            document,
            elapsed: Duration::ZERO,
            stats: Default::default(),
            source_revision: 0,
            source_io: None,
        })
    })?;
    session.rendering = Some(Rendering {
        comparison: None,
        job,
        document,
        snapshot,
        source_revision: 0,
        reconstruction: DETAIL,
        tier: BackingTier::Detail,
        coverage,
        display_extent: session.document.tools.navigation().viewport().surface(),
        superseded: false,
    });
    observe_terminal(session, wake, boundary)?;
    Ok(target)
}

#[test]
fn an_early_detail_frame_stays_soft_until_a_repair_finishes_its_rows() -> Result<(), Box<dyn Error>>
{
    let Fixture { mut session, wake, boundary, _directory } = preparing(DETAIL)?;
    let rendering = session.rendering.as_mut().ok_or("Missing preparation")?;
    rendering.superseded = true;
    rendering.job.cancel();
    observe_terminal(&mut session, &wake, &boundary)?;
    assert_eq!(session.soft_detail_from(), None);

    let early = deliver(&mut session, &wake, &boundary, 2, None, DamagePlan::full, Some(128))?;
    assert!(session.failed.is_none());
    assert_eq!(session.backing_stamp(BackingTier::Detail), Some(early));
    assert_eq!(session.soft_detail_from(), Some(128));

    let rows = move |surface: Extent| {
        repaint_soft_rows(DamagePlan::unchanged(surface), 128).unwrap_or(DamagePlan::full(surface))
    };
    let repaired = deliver(&mut session, &wake, &boundary, 3, Some(early), rows, None)?;
    assert!(session.failed.is_none());
    assert_eq!(session.backing_stamp(BackingTier::Detail), Some(repaired));
    assert_eq!(session.soft_detail_from(), None);
    Ok(())
}

#[test]
fn soft_rows_are_repainted_with_other_damage_and_never_moved() -> Result<(), Box<dyn Error>> {
    let surface = Extent::new(300, 400)?;
    let band = Region::new(0, 128, 300, 272)?;
    let still = repaint_soft_rows(DamagePlan::unchanged(surface), 128)?;
    assert!(still.blit().is_none());
    assert_eq!(still.dirty().regions().collect::<Vec<_>>(), [band]);

    let mut edited = DamagePlan::unchanged(surface);
    let edit = Region::new(10, 20, 30, 40)?;
    edited.include(edit);
    let edited = repaint_soft_rows(edited, 128)?;
    assert_eq!(edited.dirty().regions().collect::<Vec<_>>(), [edit, band]);

    let moved = repaint_soft_rows(DamagePlan::pan(surface, 5, 0)?, 128)?;
    assert_eq!(moved, DamagePlan::full(surface));
    assert_eq!(repaint_soft_rows(DamagePlan::full(surface), 128)?, DamagePlan::full(surface));
    Ok(())
}
