// SPDX-License-Identifier: AGPL-3.0-or-later
// Copyright (C) 2026 Artificial Sweetener and contributors
//! A group of sibling regions resampled side by side matches evaluating each region alone.

use super::*;

const SOURCE: (u32, u32) = (1024, 512);

/// A filtered view of the first pyramid level composed over an opaque matte.
fn view(context: &JobContext) -> Result<(Graph, NodeId, Extent), ImageError> {
    let extent = Extent::new(SOURCE.0, SOURCE.1)?;
    let (mut graph, source) = graph(context, extent)?;
    let level = graph.resize(source, Extent::new(SOURCE.0 / 2, SOURCE.1 / 2)?)?;
    let target = Extent::new(1200, 200)?;
    let foreground = graph.add(Operation::Resample {
        input: level,
        extent: target,
        sampling: Sampling::new([0.4; 2], [1.5, 2.25])?,
    })?;
    let background = graph
        .add(Operation::Solid { extent: target, color: Pixel::linear(0.1, 0.2, 0.3, 1.0)? })?;
    let output = graph.add(Operation::Over { background, foreground })?;
    Ok((graph, output, target))
}

fn first_row(target: Extent) -> Vec<Region> {
    target.region().tiles().filter(|region| region.y() == 0).collect()
}

fn evaluated(
    context: &JobContext,
    tiles: usize,
    grouped: bool,
) -> Result<(Vec<Vec<Pixel>>, EvaluationStats), ImageError> {
    let (graph, output, target) = view(context)?;
    let extent = Extent::new(SOURCE.0, SOURCE.1)?;
    let mut evaluator = Evaluator::new(graph, Grid { extent }, tiles, context.memory())?;
    let row = first_row(target);
    if grouped {
        assert!(evaluator.region_batch_limit(output, context)? >= row.len());
        evaluator.prepare_regions(output, &row, context)?;
    }
    let mut pixels = Vec::new();
    for &region in &row {
        pixels.push(evaluator.region(output, region, context)?.pixels().to_vec());
    }
    evaluator.release_region_batch();
    Ok((pixels, evaluator.stats()))
}

#[test]
fn a_grouped_row_matches_its_regions_evaluated_alone_and_computes_nothing_twice() -> TestResult {
    run(MEMORY, |context| {
        let (alone, alone_stats) = evaluated(context, 128, false)?;
        let (grouped, grouped_stats) = evaluated(context, 128, true)?;
        assert_eq!(alone.len(), 10);
        assert!(alone == grouped);
        assert_eq!(grouped_stats.computed_tiles, alone_stats.computed_tiles);
        assert_eq!(grouped_stats.computed_pixels, alone_stats.computed_pixels);
        assert_eq!(grouped_stats.source_pixels, alone_stats.source_pixels);
        Ok(())
    })
}

#[test]
fn a_group_that_admitted_memory_cannot_hold_falls_back_to_each_region_alone() -> TestResult {
    let (alone, _) = run(MEMORY, |context| evaluated(context, 8, false))?;
    run(6 * 1024 * 1024, move |context| {
        let (grouped, _) = evaluated(context, 8, true)?;
        assert!(alone == grouped);
        Ok(())
    })
}

#[test]
fn a_group_past_its_deadline_stops_instead_of_resampling() -> TestResult {
    run(MEMORY, |context| {
        let (graph, output, target) = view(context)?;
        let extent = Extent::new(SOURCE.0, SOURCE.1)?;
        let mut evaluator = Evaluator::new(graph, Grid { extent }, 128, context.memory())?;
        let context = &context.bounded_until(context.now());
        assert!(matches!(
            evaluator.prepare_regions(output, &first_row(target), context),
            Err(ImageError::Deadline)
        ));
        assert_eq!(evaluator.stats().computed_tiles, 0);
        Ok(())
    })
}
