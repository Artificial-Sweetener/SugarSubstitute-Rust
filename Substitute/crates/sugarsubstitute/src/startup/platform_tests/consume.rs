// SPDX-License-Identifier: AGPL-3.0-or-later
// Copyright (C) 2026 Artificial Sweetener and contributors
//! Exercise failure stages through the public startup polling boundary and real execution owner.

use super::*;
use crate::completion_wake::Wake;
use sugarsubstitute_desktop::{StartupConsumeFailure, StartupConsumeStage};

/// Start the genuine host while the external platform adapter owns no native resources.
///
/// The returned wake observes the host's execution owner, so shutdown can be awaited by event.
pub(in crate::startup) fn started_host() -> BackendResult<(StartupHost<Platform>, Arc<Wake>)> {
    let mut host = host()?;
    host.child.start_allowed = true;
    let wake = Arc::new(Wake::default());
    host.start(wake.clone())?;
    Ok((host, wake))
}

/// Settle the original scope and native absence through the public shutdown contract.
pub(in crate::startup) fn finish(
    host: &mut StartupHost<Platform>,
    wake: &Wake,
) -> BackendResult<()> {
    host.request_shutdown()?;
    host.observe(DesktopStartupObservation::NativeRetired(host.run_key()))?;
    wake.until(|| host.poll_shutdown().map(|settled| settled.then_some(())).transpose())?;
    host.finish_shutdown()
}

#[test]
fn poll_frame_names_reload_failure_and_keeps_the_exact_original_box() -> BackendResult<()> {
    let (mut host, wake) = started_host()?;
    host.startup = Some(Prepared {
        session: StartupSession::new(
            LaunchId::new(1)?,
            Generation::new(1)?,
            StartupConfiguration::new(
                ConnectionConfiguration::Attach(LoopbackOrigin::parse(
                    "http://127.0.0.1:8188",
                    8188,
                )?),
                ProfileId::new("poll-test".into())?,
                Presentation::new("en", Theme::Dark, true)?,
            ),
        ),
        released: false,
    });
    let original = Box::new(std::io::Error::from(std::io::ErrorKind::PermissionDenied));
    let address = original.as_ref() as *const std::io::Error;
    host.child.reload_failure = Some(original);
    let error = host.poll_frame(NonZeroUsize::MIN).err().ok_or("Reload failure absent")?;
    let retained = error.downcast_ref::<StartupConsumeFailure>().ok_or("Reload stage absent")?;
    assert_eq!(retained.stage(), StartupConsumeStage::FrontendReload);
    assert!(std::ptr::eq(
        address,
        retained.original().downcast_ref::<std::io::Error>().ok_or("Original Box absent")?,
    ));
    assert!(host.poll_frame(NonZeroUsize::MIN)?.is_none());
    finish(&mut host, &wake)
}

/// A failed cleanup waits on the splash for the user to close it. Once the splash is retired,
/// as a reload retires it with the window, nothing could show it, so the next poll ends the
/// application through its failure path instead of running on with no window.
#[test]
fn a_cleanup_failure_ends_the_application_once_no_splash_can_show_it() -> BackendResult<()> {
    let (mut host, wake) = started_host()?;
    let launch = host.launch_id();
    host.note_splash(&DesktopStartupObservation::SplashPresented(launch));
    host.child.cleanup_failed = true;
    assert!(host.poll_frame(NonZeroUsize::MIN).is_ok(), "the splash shows the failure");
    host.note_splash(&DesktopStartupObservation::SplashRetired(launch));
    let error = host.poll_frame(NonZeroUsize::MIN).err().ok_or("The application ran on")?;
    assert!(error.to_string().contains("no window left to show it"));
    finish(&mut host, &wake)?;

    // A close already under way is left to finish; it is not turned into a failure.
    let (mut closing, wake) = started_host()?;
    closing.child.cleanup_failed = true;
    closing.request_shutdown()?;
    assert!(closing.poll_frame(NonZeroUsize::MIN).is_ok());
    closing.observe(DesktopStartupObservation::NativeRetired(closing.run_key()))?;
    wake.until(|| closing.poll_shutdown().map(|settled| settled.then_some(())).transpose())?;
    closing.finish_shutdown()
}

#[test]
fn publication_guard_names_missing_appearance_and_preserves_present_metadata() -> BackendResult<()>
{
    let error = consume_diagnostic::published_appearance::<Platform>(None)
        .err()
        .ok_or("Publication failure absent")?;
    let retained =
        error.downcast_ref::<StartupConsumeFailure>().ok_or("Publication stage absent")?;
    assert_eq!(retained.stage(), StartupConsumeStage::AppearancePublication);
    assert_eq!(retained.code(), StartupCauseCode::Opaque);
    let appearance = sugarsubstitute_splash::Appearance::demo();
    assert_eq!(
        consume_diagnostic::published_appearance::<Platform>(Some(appearance))?.reveal,
        appearance.reveal,
    );
    Ok(())
}
