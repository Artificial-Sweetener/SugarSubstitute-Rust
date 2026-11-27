// SPDX-License-Identifier: AGPL-3.0-or-later
// Copyright (C) 2026 Artificial Sweetener and contributors
//! A detail frame published before all its rows were finished is repaired until none is left.

use super::*;
use boundary::Execution;
use viewport::fixture::{Fixture, image};

#[test]
fn a_frame_published_early_is_shown_soft_and_then_finished_row_by_row() -> Result<(), Box<dyn Error>>
{
    let mut fixture = Fixture::empty()?;
    fixture
        .canvas
        .session
        .as_mut()
        .ok_or("The canvas has no session")?
        .publish_early_after(Some(Duration::ZERO));
    image(&fixture.output("long.png"), 320, 1280, [0, 128, 255])?;
    fixture.geometry(3, 200, 600)?;
    fixture.take(3, "applied")?;
    fixture.select(4, "long.png")?;
    fixture.wait_reply(4, "applied")?;
    fixture.commit(5)?;

    let soft = |fixture: &Fixture| {
        fixture.canvas.session.as_ref().and_then(|session| session.soft_detail_from())
    };
    let mut rows = Vec::new();
    loop {
        let observed = fixture.wake.revision();
        fixture.pump()?;
        assert!(fixture.canvas.take_command().is_none());
        if let Some(row) = soft(&fixture)
            && rows.last() != Some(&row)
        {
            rows.push(row);
        }
        if let Some(target) = prepared_frame(&fixture.canvas)
            .filter(|frame| frame.content.pending())
            .map(|frame| frame.content.target())
        {
            fixture.canvas.presented(target)?;
            continue;
        }
        match fixture.execution()? {
            Execution::Idle if fixture.canvas.next_deadline().is_none() => break,
            Execution::Idle | Execution::Delivering => fixture.advance(100),
            Execution::Running => fixture.wake.wait_after(observed),
        }
    }
    assert!(rows.len() >= 2, "the frame was never published in rows: {rows:?}");
    assert!(rows.windows(2).all(|pair| pair[0] < pair[1]), "rows did not advance: {rows:?}");
    assert_eq!(soft(&fixture), None, "rows were left unfinished after {rows:?}");
    fixture.finish()
}
