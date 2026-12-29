// SPDX-License-Identifier: AGPL-3.0-or-later
// Copyright (C) 2026 Artificial Sweetener and contributors
//! A drawing the session stops itself is withdrawn; it never becomes the shown picture's failure.
use super::*;
use std::sync::Barrier;

/// Holds a drawing's worker until dropped, including when an assertion ends the test early.
struct Held(Arc<Barrier>);
impl Drop for Held {
    fn drop(&mut self) {
        self.0.wait();
    }
}

/// Replace the fixture's finished drawing with one its worker has begun and still runs when the
/// session withdraws it.
fn running_draw(fixture: &mut Fixture, target: FrameStamp) -> Result<Held, Box<dyn Error>> {
    let meeting = Arc::new(Barrier::new(2));
    let returns = meeting.clone();
    let session = &mut fixture.session;
    let spec = session.spec(
        Operation::Infrastructure,
        JobClass::InfrastructureOrdinary,
        65536,
        Duration::from_secs(30),
        None,
    )?;
    let runtime = session.runtime.as_ref().ok_or("Draw execution absent")?;
    let job = runtime.client.submit_blocking(&runtime.scope, spec, move |_| {
        returns.wait();
        returns.wait();
        Err(WorkError::invalid("The withdrawn drawing returned"))
    })?;
    let running = session.displaying.as_mut().ok_or("Draw identity absent")?;
    running.target = target;
    drop(std::mem::replace(&mut running.job, job));
    meeting.wait();
    Ok(Held(meeting))
}

#[test]
fn a_drawing_withdrawn_with_its_attachment_leaves_no_failure() -> Result<(), Box<dyn Error>> {
    let (mut fixture, target) = surface::cpu_draw(true)?;
    let held = running_draw(&mut fixture, target)?;
    // Nothing is laid over this canvas, so no backdrop revision tells the drawing it is old.
    assert!(fixture.session.backdrops.regions.is_empty());
    fixture.session.revoke_presentation()?;
    drop(held);
    consume(&mut fixture.session, &fixture.wake)?;
    assert!(fixture.session.failed.is_none(), "{:?}", fixture.session.failed);
    assert!(fixture.session.document.cpu_pending.is_none());
    assert_eq!(
        fixture.session.pacing.readiness(Duration::from_secs(1))?,
        PresentationReadiness::Ready
    );
    Ok(())
}

#[test]
fn a_drawing_that_fails_by_itself_stays_a_failure() -> Result<(), Box<dyn Error>> {
    let (mut fixture, target) = surface::cpu_draw(true)?;
    let held = running_draw(&mut fixture, target)?;
    drop(held);
    consume(&mut fixture.session, &fixture.wake)?;
    let cause = fixture.session.failed.as_ref().ok_or("The drawing's failure was lost")?;
    assert!(cause.to_string().contains("The withdrawn drawing returned"), "{cause}");
    Ok(())
}
