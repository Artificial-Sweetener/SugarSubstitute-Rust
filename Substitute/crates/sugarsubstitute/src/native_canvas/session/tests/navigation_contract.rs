// SPDX-License-Identifier: AGPL-3.0-or-later
// Copyright (C) 2026 Artificial Sweetener and contributors
//! Exercise portable saved camera semantics in physical pixels at the native consumer.
use std::{error::Error, time::Duration};
use sugarsubstitute_canvas::{
    Navigation, NavigationCommand, NavigationInput, ScrollPhase, Viewport,
};
use sugarsubstitute_image_ops::Extent;

#[derive(serde::Deserialize)]
struct Cases {
    navigation: Vec<Case>,
}
#[derive(serde::Deserialize)]
struct Case {
    image: [u32; 2],
    panel: [u32; 2],
    fit: f64,
    minimum: f64,
    maximum: f64,
    wheel: f64,
    pan: [f64; 2],
}

/// Compare navigation destinations and reapply the saved image-relative center and span.
#[test]
fn shared_camera_destinations_round_trip() -> Result<(), Box<dyn Error>> {
    let cases: Cases = serde_json::from_str(include_str!(
        "../../../../../../../Sugar/integrations/contracts/canvas_surface_viewport_vectors.json"
    ))?;
    let now = Duration::ZERO;
    for case in cases.navigation {
        let [width, height] = case.image;
        let [w, h] = case.panel;
        let mut fit = Navigation::new(Viewport::new(Extent::new(w, h)?)?);
        fit.set_content(Some(Extent::new(width, height)?), now)?;
        let mut wheel = fit;
        wheel.input(NavigationInput::Wheel { steps: 1., phase: ScrollPhase::Unphased }, now)?;
        let mut pan = fit;
        pan.command(NavigationCommand::OneToOne, now)?;
        for _ in 0..16 {
            pan.command(NavigationCommand::Pan([10., -10.]), now)?;
        }
        let translation = pan.target_viewport().device_at([0.; 2])?;
        for (actual, expected) in translation.into_iter().zip(case.pan) {
            assert!((actual - expected).abs() < 1e-8, "{actual} != {expected}");
        }
        let mut min = fit;
        let mut max = fit;
        for _ in 0..4 {
            min.command(NavigationCommand::Zoom(0.01), now)?;
            max.command(NavigationCommand::Zoom(100.), now)?;
        }
        let image = case.image.map(f64::from);
        let center = case.panel.map(|extent| f64::from(extent) * 0.5);
        for (nav, expected) in [
            (fit, case.fit),
            (wheel, case.wheel),
            (min, case.minimum),
            (max, case.maximum),
            (pan, 1.),
        ] {
            let camera = nav.target_viewport();
            assert!((camera.zoom() - expected).abs() < 1e-10, "{} != {expected}", camera.zoom());
            let point = camera.document_at(center)?;
            let mut restored = fit;
            restored.command(
                NavigationCommand::Frame {
                    center: [point[0] / image[0], point[1] / image[1]],
                    span: image.map(|extent| 1. / (extent * camera.zoom())),
                },
                now,
            )?;
            let projected = restored.viewport();
            assert!((projected.zoom() - expected).abs() < 1e-10);
            for (actual, expected) in projected.document_at(center)?.into_iter().zip(point) {
                assert!((actual - expected).abs() < 1e-8);
            }
        }
    }
    Ok(())
}
