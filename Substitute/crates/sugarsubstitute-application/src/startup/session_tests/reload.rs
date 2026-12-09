// SPDX-License-Identifier: AGPL-3.0-or-later
// Copyright (C) 2026 Artificial Sweetener and contributors
//! Execute original startup and reload through the same actual application session.
use super::*;
fn running() -> Result<StartupSession, Box<dyn Error>> {
    let mut owner = session(false)?;
    loading(&mut owner)?;
    owner.observe(event(StartupObservation::FrontendReceipt(receipt(4, 7, false)?))?)?;
    owner.observe(event(StartupObservation::SplashRetired)?)?;
    owner.observe(event(StartupObservation::MainRevealed)?)?;
    Ok(owner)
}
#[test]
fn reload_preserves_backend_origin_and_requires_new_receipt_then_actual_reveal() -> TestResult {
    let mut owner = running()?;
    let configuration = owner.configuration().clone();
    owner.reload_frontend(LaunchId::new(5)?, Generation::new(8)?)?;
    assert_eq!(owner.configuration(), &configuration);
    assert_eq!(owner.connection_origin(), Some(origin()?));
    // Use explicit typed events so no fake splash completion is supplied on reload.
    assert!(matches!(
        owner.observe(StartupEvent::new(
            LaunchId::new(5)?,
            StartupObservation::ConnectionReady(origin()?)
        ))?,
        Some(StartupEffect::LoadFrontend { .. })
    ));
    owner.observe(StartupEvent::new(
        LaunchId::new(5)?,
        StartupObservation::FrontendNavigationStarted(Generation::new(8)?),
    ))?;
    assert!(
        owner.observe(event(StartupObservation::FrontendReceipt(receipt(4, 7, false)?))?).is_err()
    );
    let effect = owner.observe(StartupEvent::new(
        LaunchId::new(5)?,
        StartupObservation::FrontendReceipt(receipt(5, 8, false)?),
    ))?;
    assert!(matches!(effect, Some(StartupEffect::RevealMain { .. })));
    assert_eq!(owner.phase(), StartupPhase::RevealingMain);
    owner.observe(StartupEvent::new(LaunchId::new(5)?, StartupObservation::MainRevealed))?;
    assert_eq!(owner.phase(), StartupPhase::Running);
    Ok(())
}
#[test]
fn reload_rejects_unready_or_reused_identity_without_changing_live_configuration() -> TestResult {
    let mut unready = session(false)?;
    assert!(unready.reload_frontend(LaunchId::new(5)?, Generation::new(8)?).is_err());
    let mut owner = running()?;
    for (launch, nav) in [(4, 8), (5, 7)] {
        assert!(owner.reload_frontend(LaunchId::new(launch)?, Generation::new(nav)?).is_err());
        assert_eq!(owner.phase(), StartupPhase::Running);
        assert_eq!(owner.launch().get(), 4);
    }
    Ok(())
}
#[test]
fn cancelled_reload_rejects_readiness_and_wrong_origin_cannot_replace_connection() -> TestResult {
    let mut owner = running()?;
    owner.reload_frontend(LaunchId::new(5)?, Generation::new(8)?)?;
    let wrong = LoopbackOrigin::parse("http://127.0.0.1:8188", 8188)?;
    assert!(
        owner
            .observe(StartupEvent::new(
                LaunchId::new(5)?,
                StartupObservation::ConnectionReady(wrong)
            ))
            .is_err()
    );
    assert_eq!(owner.connection_origin(), Some(origin()?));
    owner.intent(LaunchId::new(5)?, SplashIntent::Cancel)?;
    assert!(
        owner
            .observe(StartupEvent::new(
                LaunchId::new(5)?,
                StartupObservation::ConnectionReady(origin()?)
            ))
            .is_err()
    );
    Ok(())
}

/// Reload the running session as launch `launch` and bring its replacement page to loading.
fn reload_to_loading(owner: &mut StartupSession, launch: u64, navigation: u64) -> TestResult {
    owner.reload_frontend(LaunchId::new(launch)?, Generation::new(navigation)?)?;
    owner.observe(StartupEvent::new(
        LaunchId::new(launch)?,
        StartupObservation::ConnectionReady(origin()?),
    ))?;
    owner.observe(StartupEvent::new(
        LaunchId::new(launch)?,
        StartupObservation::FrontendNavigationStarted(Generation::new(navigation)?),
    ))?;
    Ok(())
}
fn adapter_failure() -> StartupObservation {
    StartupObservation::Failed(StartupFailure::new(
        StartupFailureCode::Presentation,
        Box::new(std::io::Error::other("browser process failed")),
    ))
}
#[test]
fn a_replacement_whose_browser_fails_while_loading_is_replaced_on_the_same_connection() -> TestResult
{
    let mut owner = running()?;
    assert!(!owner.admits_unshown_replacement());
    reload_to_loading(&mut owner, 5, 8)?;
    assert!(owner.admits_unshown_replacement());
    assert!(
        owner
            .observe(StartupEvent::new(LaunchId::new(5)?, StartupObservation::FrontendReplacing))?
            .is_none()
    );
    // The dying frontend's late failure and receipt neither fail the attempt nor complete it.
    assert!(owner.observe(StartupEvent::new(LaunchId::new(5)?, adapter_failure()))?.is_none());
    assert!(
        owner
            .observe(StartupEvent::new(
                LaunchId::new(5)?,
                StartupObservation::FrontendReceipt(receipt(5, 8, false)?),
            ))?
            .is_none()
    );
    assert!(owner.failure().is_none());
    assert_eq!(owner.connection_origin(), Some(origin()?));

    reload_to_loading(&mut owner, 6, 9)?;
    let effect = owner.observe(StartupEvent::new(
        LaunchId::new(6)?,
        StartupObservation::FrontendReceipt(receipt(6, 9, false)?),
    ))?;
    assert!(matches!(effect, Some(StartupEffect::RevealMain { .. })));
    owner.observe(StartupEvent::new(LaunchId::new(6)?, StartupObservation::MainRevealed))?;
    assert_eq!(owner.phase(), StartupPhase::Running);
    Ok(())
}
#[test]
fn a_browser_that_keeps_failing_before_its_page_is_shown_fails_the_attempt() -> TestResult {
    let mut owner = running()?;
    reload_to_loading(&mut owner, 5, 8)?;
    for (launch, navigation) in [(6, 9), (7, 10)] {
        assert!(owner.admits_unshown_replacement());
        owner.observe(StartupEvent::new(
            LaunchId::new(launch - 1)?,
            StartupObservation::FrontendReplacing,
        ))?;
        reload_to_loading(&mut owner, launch, navigation)?;
    }
    assert!(!owner.admits_unshown_replacement());
    assert!(
        owner
            .observe(StartupEvent::new(LaunchId::new(7)?, StartupObservation::FrontendReplacing))
            .is_err()
    );
    let effect = owner.observe(StartupEvent::new(LaunchId::new(7)?, adapter_failure()))?;
    assert!(matches!(effect, Some(StartupEffect::CleanupConnection { .. })));
    assert_eq!(owner.phase(), StartupPhase::Failed);
    Ok(())
}
#[test]
fn a_first_start_or_a_shown_page_is_never_replaced_as_unshown() -> TestResult {
    let mut starting = session(false)?;
    loading(&mut starting)?;
    assert!(!starting.admits_unshown_replacement());
    assert!(starting.observe(event(StartupObservation::FrontendReplacing)?).is_err());

    let mut owner = running()?;
    reload_to_loading(&mut owner, 5, 8)?;
    owner.observe(StartupEvent::new(LaunchId::new(5)?, StartupObservation::FrontendReplacing))?;
    reload_to_loading(&mut owner, 6, 9)?;
    owner.observe(StartupEvent::new(
        LaunchId::new(6)?,
        StartupObservation::FrontendReceipt(receipt(6, 9, false)?),
    ))?;
    owner.observe(StartupEvent::new(LaunchId::new(6)?, StartupObservation::MainRevealed))?;
    // A shown page ends the run of unshown replacements.
    reload_to_loading(&mut owner, 7, 10)?;
    owner.observe(StartupEvent::new(LaunchId::new(7)?, StartupObservation::FrontendReplacing))?;
    reload_to_loading(&mut owner, 8, 11)?;
    assert!(owner.admits_unshown_replacement());
    Ok(())
}
