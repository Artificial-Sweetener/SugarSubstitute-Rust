// SPDX-License-Identifier: AGPL-3.0-or-later
// Copyright (C) 2026 Artificial Sweetener and contributors
//! Prove one workflow tab's preview custody never refuses the next workflow tab's previews.
use super::super::host::{geometry, select};
use super::*;

/// Address `extra` to the second workflow tab's attachment.
fn second(mut extra: Value) -> Value {
    extra["address"] = json!({
        "sessionId":"canvas:second", "viewId":"view:two", "windowId":"window:one",
        "attachmentId":"attachment:2", "generation":2
    });
    extra
}

/// Act as the native adapter until the canvas answers `id`: upload each pending frame and
/// acknowledge each hide once, passing over presentation observations.
fn answer(fixture: &mut Fixture, id: u64) -> Result<String, Box<dyn Error>> {
    let mut hidden = false;
    for _ in 0..500 {
        let observed = fixture.wake.revision();
        fixture.pump()?;
        while let Some(command) = fixture.canvas.take_command() {
            if let DesktopStartupCommand::SendSurface(reply) = command {
                let value: Value = serde_json::from_slice(reply.payload())?;
                if value["requestId"] == id {
                    return Ok(value["status"].as_str().ok_or("Reply has no status")?.into());
                }
            }
        }
        let step = match fixture.canvas.presentation() {
            MainCanvasPresentation::Frame(frame) if frame.content.pending() => {
                NativeStep::Upload(frame.content.target(), frame.placement.viewport)
            }
            MainCanvasPresentation::Hide if !hidden => NativeStep::Hide,
            _ => NativeStep::Idle,
        };
        match step {
            NativeStep::Upload(target, _) => {
                hidden = false;
                fixture.canvas.presented(target)?;
            }
            NativeStep::Hide => {
                hidden = true;
                fixture.canvas.hidden(fixture.identity)?;
            }
            NativeStep::Idle => fixture.wait_preview_progress(observed)?,
        }
    }
    Err(format!("Request {id} was never answered").into())
}

/// Show a preview on the first workflow tab, switch to a second tab that shows a final, and
/// return the host's answer to that tab's first preview. With `in_flight`, a further preview of
/// the first tab is still on its way to the screen when the person switches.
fn first_preview_after_switch(in_flight: bool) -> Result<String, Box<dyn Error>> {
    let mut fixture = Fixture::new()?;
    fixture.commit(4)?;
    fixture.settle()?;
    watch(&mut fixture, 100, true)?;
    transfer(&mut fixture, 200, "preview:1", JPEG)?;
    let target = wait_frame(&mut fixture)?;
    fixture.canvas.presented(target)?;
    wait_change(&mut fixture, "presented")?;
    drain(&mut fixture)?;
    if in_flight {
        transfer(&mut fixture, 210, "preview:2", JPEG)?;
    }
    fixture.send(220, "surface.release", json!({}))?;
    assert_eq!(answer(&mut fixture, 220)?, "applied");

    fixture.send(221, "surface.prepare", second(json!({})))?;
    assert_eq!(answer(&mut fixture, 221)?, "ready");
    fixture.send(222, "surface.geometry", second(geometry(80, 40, true)))?;
    assert_eq!(answer(&mut fixture, 222)?, "applied");
    fixture.send(223, "surface.select", second(select("tall.png")))?;
    assert_eq!(answer(&mut fixture, 223)?, "applied");
    fixture.send(224, "surface.commit", second(json!({})))?;
    assert_eq!(answer(&mut fixture, 224)?, "applied");

    fixture.send(
        230,
        "surface.preview.begin",
        second(json!({"preview":{"generation":1,"promptId":"prompt:two","sourceId":"source:one",
            "runOrder":1,"sequence":3,"token":"preview:3"},"byteLength":JPEG.len(),"format":"jpeg"})),
    )?;
    let status = answer(&mut fixture, 230)?;
    drain(&mut fixture)?;
    fixture.finish()?;
    Ok(status)
}

#[test]
fn the_next_workflow_tab_previews_after_a_shown_preview() -> Result<(), Box<dyn Error>> {
    assert_eq!(first_preview_after_switch(false)?, "applied");
    Ok(())
}

#[test]
fn the_next_workflow_tab_previews_after_a_switch_during_a_preview_transfer()
-> Result<(), Box<dyn Error>> {
    assert_eq!(first_preview_after_switch(true)?, "applied");
    Ok(())
}

#[test]
fn preview_and_geometry_share_stale_attachment_admission() -> Result<(), Box<dyn Error>> {
    let mut fixture = Fixture::new()?;
    fixture.commit(4)?;
    fixture.settle()?;
    watch(&mut fixture, 100, true)?;
    let preview = json!({
        "preview":{"generation":0,"promptId":"prompt:one","sourceId":"source:one",
            "runOrder":1,"sequence":1,"token":"preview:1"},
        "byteLength":JPEG.len(),"format":"jpeg"
    });
    // Future revisions from a foreign address must leave the current address's cursor alone.
    fixture.send(110, "surface.geometry", second(geometry(80, 40, true)))?;
    assert_eq!(answer(&mut fixture, 110)?, "stale");
    fixture.send(111, "surface.preview.begin", second(preview.clone()))?;
    assert_eq!(answer(&mut fixture, 111)?, "stale");
    fixture.send(5, "surface.geometry", geometry(80, 40, true))?;
    assert_eq!(answer(&mut fixture, 5)?, "applied");
    fixture.send(6, "surface.preview.begin", preview.clone())?;
    assert_eq!(answer(&mut fixture, 6)?, "applied");
    fixture.send(7, "surface.release", json!({}))?;
    assert_eq!(answer(&mut fixture, 7)?, "applied");

    fixture.send(120, "surface.geometry", geometry(80, 40, true))?;
    assert_eq!(answer(&mut fixture, 120)?, "stale");
    fixture.send(121, "surface.preview.begin", preview)?;
    assert_eq!(answer(&mut fixture, 121)?, "stale");
    drain(&mut fixture)?;
    fixture.finish()
}

#[test]
fn returning_to_a_workflow_rejects_its_old_frames_after_another_workflow_ran()
-> Result<(), Box<dyn Error>> {
    let mut fixture = Fixture::new()?;
    fixture.commit(4)?;
    fixture.settle()?;
    watch(&mut fixture, 100, true)?;
    let latest = json!({
        "preview":{"generation":0,"promptId":"prompt:reordered","sourceId":"source:one",
            "runOrder":7,"sequence":10,"token":"preview:10"},
        "byteLength":JPEG.len(),"format":"jpeg"
    });
    fixture.send(110, "surface.preview.begin", latest.clone())?;
    assert_eq!(answer(&mut fixture, 110)?, "applied");
    fixture.send(111, "surface.release", json!({}))?;
    assert_eq!(answer(&mut fixture, 111)?, "applied");

    fixture.send(120, "surface.prepare", second(json!({})))?;
    assert_eq!(answer(&mut fixture, 120)?, "ready");
    fixture.send(121, "surface.geometry", second(geometry(80, 40, true)))?;
    assert_eq!(answer(&mut fixture, 121)?, "applied");
    fixture.send(122, "surface.select", second(select("tall.png")))?;
    assert_eq!(answer(&mut fixture, 122)?, "applied");
    fixture.send(123, "surface.commit", second(json!({})))?;
    assert_eq!(answer(&mut fixture, 123)?, "applied");
    fixture.send(
        124,
        "surface.preview.begin",
        second(json!({
            "preview":{"generation":0,"promptId":"prompt:two","sourceId":"source:one",
                "runOrder":1,"sequence":2,"token":"preview:2"},
            "byteLength":JPEG.len(),"format":"jpeg"
        })),
    )?;
    assert_eq!(answer(&mut fixture, 124)?, "applied");
    fixture.send(125, "surface.release", second(json!({})))?;
    assert_eq!(answer(&mut fixture, 125)?, "applied");

    let returned = |mut extra: Value| {
        extra["address"] = json!({
            "sessionId":"canvas:workflow", "viewId":"view:one", "windowId":"window:one",
            "attachmentId":"attachment:3", "generation":3
        });
        extra
    };
    fixture.send(130, "surface.prepare", returned(json!({})))?;
    assert_eq!(answer(&mut fixture, 130)?, "ready");
    fixture.send(131, "surface.geometry", returned(geometry(80, 40, true)))?;
    assert_eq!(answer(&mut fixture, 131)?, "applied");
    fixture.send(132, "surface.select", returned(select("wide.png")))?;
    assert_eq!(answer(&mut fixture, 132)?, "applied");
    fixture.send(133, "surface.commit", returned(json!({})))?;
    assert_eq!(answer(&mut fixture, 133)?, "applied");

    let mut older = latest.clone();
    older["preview"]["runOrder"] = json!(6);
    older["preview"]["sequence"] = json!(11);
    older["preview"]["token"] = json!("preview:11");
    fixture.send(134, "surface.preview.begin", returned(older))?;
    assert_eq!(answer(&mut fixture, 134)?, "stale");
    fixture.send(135, "surface.preview.begin", returned(latest))?;
    assert_eq!(answer(&mut fixture, 135)?, "applied");
    drain(&mut fixture)?;
    fixture.finish()
}
