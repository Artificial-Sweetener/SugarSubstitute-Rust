// SPDX-License-Identifier: AGPL-3.0-or-later
// Copyright (C) 2026 Artificial Sweetener and contributors
//! Advance one original CPU request through admitted, unpublished viewport-tile steps.
use super::*;
use std::time::{Duration, Instant};
use sugarsubstitute_canvas_render::EarlyPublication;

/// How long a detail preparation works before the rows it has finished reach the screen. A
/// preparation that finishes sooner publishes once, complete, and does no other work.
const EARLY_PUBLICATION: Duration = Duration::from_millis(100);

pub(super) fn step(
    input: &mut Prepare,
    renderer: &mut CpuRenderer<SourcePort>,
    started: Instant,
    context: &JobContext,
) -> Result<CpuStep<Packet>, WorkError> {
    if input.replace_buffers && input.display_buffers.is_none() {
        input.display_buffers = Some(renderer.projection_buffers(input.display_extent, context)?);
        return Ok(CpuStep::Yield);
    }
    if input.cpu.is_none() {
        let request = request(input, input.reconstruction)?;
        let preparation = if input.tier == BackingTier::Navigation {
            renderer.begin_navigation(request, context)?
        } else {
            renderer.begin(request, context)?
        };
        input.cpu = Some(preparation);
        if input.progressive {
            input.early_at = context.now().checked_add(EARLY_PUBLICATION).ok();
        }
        return Ok(CpuStep::Yield);
    }
    if input.early_at.is_some_and(|at| context.now() >= at) {
        let quick = Reconstruction::navigation_for_display_zoom(input.view.zoom())?;
        let mut preparation = input
            .cpu
            .take()
            .ok_or_else(|| WorkError::invalid("CPU preparation state is unavailable"))?;
        let early = request(input, quick)
            .and_then(|quick| Ok(renderer.publish_early(&mut preparation, quick, context)?));
        input.cpu = Some(preparation);
        match early? {
            EarlyPublication::NotYet => {}
            EarlyPublication::Softened => {
                input.early_at = None;
                return Ok(CpuStep::Yield);
            }
            EarlyPublication::Rows(update) => {
                return packet(input, renderer, *update, started).map(CpuStep::Complete);
            }
        }
    }
    let preparation = input
        .cpu
        .as_mut()
        .ok_or_else(|| WorkError::invalid("CPU preparation state is unavailable"))?;
    let Some(update) = renderer.step(preparation, context)? else {
        return Ok(CpuStep::Yield);
    };
    if started.elapsed() >= Duration::from_secs(1) {
        let stats = renderer.stats();
        tracing::info!(operation="canvas_frame_preparation", document=input.document.identity(), revision=input.document.revision(), generation=?input.target.generation, elapsed_milliseconds=started.elapsed().as_millis(), computed_pixels=stats.computed_pixels, source_pixels=stats.source_pixels, "Canvas DAG preparation completed");
    }
    packet(input, renderer, update, started).map(CpuStep::Complete)
}

/// The job's document and camera as one render request with the given reconstruction.
fn request(
    input: &Prepare,
    reconstruction: Reconstruction,
) -> Result<RenderRequest<'_>, WorkError> {
    Ok(RenderRequest {
        document: &input.document,
        comparison: input.comparison,
        view: input.view,
        reconstruction,
        matte: input.resources.matte.pixel()?,
        target: input.target,
        base: input.base,
        damage: input.damage,
    })
}

/// End the job with a published update: all of its request, or the rows above `soft_from`.
fn packet(
    input: &mut Prepare,
    renderer: &CpuRenderer<SourcePort>,
    update: PreparedUpdate,
    started: Instant,
) -> Result<Packet, WorkError> {
    let preparation = input
        .cpu
        .take()
        .ok_or_else(|| WorkError::invalid("CPU preparation state is unavailable"))?;
    input.finished = true;
    let pixels = if input.replace_surface {
        CpuPacket::Replace { surface: CpuSurface::from_prepared(update)? }
    } else {
        CpuPacket::Repair(Box::new(update))
    };
    Ok(Packet {
        sampling_scale: preparation.sampling_scale(),
        soft_from: preparation.soft_from(),
        tier: input.tier,
        reconstruction: input.reconstruction,
        display_buffers: input.display_buffers.take(),
        pixels: Pixels::Cpu(pixels),
        view: input.view,
        document: input.key,
        elapsed: started.elapsed(),
        stats: renderer.stats(),
        source_revision: input.source_revision,
        source_io: input.source_io()?,
    })
}
