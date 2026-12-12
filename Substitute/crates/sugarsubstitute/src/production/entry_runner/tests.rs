// SPDX-License-Identifier: AGPL-3.0-or-later
// Copyright (C) 2026 Artificial Sweetener and contributors
//! Fail configuration before any environment capture and observe real runner joins.
use super::*;
use crate::{completion_wake::Wake, paused_clock::PausedClock};
use std::sync::atomic::{AtomicU64, Ordering};
static NEXT: AtomicU64 = AtomicU64::new(1);
/// A child without native activation. The second field says whether a desktop child is live,
/// the third whether it asked to restart to apply an update, the fourth whether SugarCubes
/// files are being installed.
pub(crate) struct NoChild(
    pub(crate) Option<sugarsubstitute_contracts::configuration::LocaleId>,
    pub(crate) bool,
    pub(crate) bool,
    pub(crate) bool,
);

/// The one native instant a frozen runner reports, so a cutoff expires only when a test says so.
pub(super) fn frozen_native_now() -> Instant {
    sugarsubstitute_execution::qualification_time::anchor()
}

/// Freeze the runner's logical and native time before it starts. Execution timers still fire for
/// real and only pace polling; no cleanup, setup or post-exit deadline can expire from load.
pub(super) fn freeze_time<C: EntryActivation>(runner: &mut EntryRunner<C>) {
    runner.clock = PausedClock::new();
    runner.native_now = frozen_native_now;
}

/// Poll `step` after each completion wake until it reports that the owner has settled, so a slow
/// machine only delays the test and never expires a bound.
pub(super) fn settle(
    wake: &Wake,
    mut step: impl FnMut() -> Result<bool, Box<dyn Error>>,
) -> Result<(), Box<dyn Error>> {
    wake.until(|| match step() {
        Ok(false) => None,
        other => Some(other.map(drop)),
    })
}

/// Supply valid inert inputs while tests reject their installation before any read.
pub(super) fn unopened_paths() -> Result<
    sugarsubstitute_configuration::paths::StartupPaths,
    sugarsubstitute_configuration::paths::StartupPathsError,
> {
    let path = std::env::temp_dir().join("unopened-runner-input");
    sugarsubstitute_configuration::paths::StartupPaths::new(std::array::from_fn(|_| path.clone()))
}

#[test]
fn original_cleanup_wake_is_consumed_before_unsettled_owner_returns() -> Result<(), Box<dyn Error>>
{
    let installation = PathBuf::from(r"E:\unopened-installation");
    let command = ProductionCommand {
        launch_selection: None,
        diagnostics: Default::default(),
        installation: installation.clone(),
        options: sugarsubstitute_configuration::paths::StartupPaths::new([
            installation.join("unopened.toml"),
            installation.clone(),
            installation.clone(),
            installation.clone(),
            installation.clone(),
            installation.clone(),
        ])?
        .into(),
    };
    let mut owner = EntryRunner::new(
        command,
        installation.join("unopened.exe"),
        Box::new(NoChild(None, false, false, false)),
        crate::diagnostics::DiagnosticHealth::fixture(),
    );
    let issued = ShutdownBudget::new(sugarsubstitute_contracts::execution::Moment::from_nanos(0))?;
    let cutoff = frozen_native_now();
    owner.closing = true;
    owner.shutdown = Some(issued);
    owner.cleanup_deadline = Some(cutoff);
    assert!(!owner.consume_cleanup_cutoff(
        cutoff.checked_sub(Duration::from_nanos(1)).ok_or("Cutoff projection underflow")?
    ));
    assert!(owner.consume_cleanup_cutoff(cutoff));
    // Work retained past the cutoff may settle without a completion wake: the runner keeps
    // observing it, at once and then every five seconds, so it exits once it has settled.
    owner.native_now = frozen_native_now;
    assert_eq!(owner.next_deadline(), Some(cutoff), "the retained shutdown is observed at once");
    owner.shutdown_diagnostic = Some(cutoff);
    assert_eq!(owner.next_deadline(), cutoff.checked_add(Duration::from_secs(5)));
    assert!(!owner.consume_cleanup_cutoff(
        cutoff.checked_add(Duration::from_secs(100)).ok_or("Cutoff projection overflow")?
    ));
    assert_eq!(owner.shutdown, Some(issued));
    assert!(!owner.child_closed);
    assert!(!owner.intake_settled);
    assert!(!owner.finished);
    Ok(())
}

#[derive(Debug)]
struct ConstructorFailure;
impl fmt::Display for ConstructorFailure {
    fn fmt(&self, f: &mut fmt::Formatter<'_>) -> fmt::Result {
        f.write_str("Original child construction failure")
    }
}
impl Error for ConstructorFailure {}

#[test]
fn startup_diagnostic_preserves_nested_causes_and_bounds_cyclic_sources()
-> Result<(), Box<dyn Error>> {
    struct CyclicCause;
    impl fmt::Debug for CyclicCause {
        fn fmt(&self, f: &mut fmt::Formatter<'_>) -> fmt::Result {
            f.write_str("private retained payload")
        }
    }
    impl fmt::Display for CyclicCause {
        fn fmt(&self, f: &mut fmt::Formatter<'_>) -> fmt::Result {
            f.write_str("native operation failed")
        }
    }
    impl Error for CyclicCause {
        fn source(&self) -> Option<&(dyn Error + 'static)> {
            Some(self)
        }
    }
    let original = sugarsubstitute_contracts::execution::ExecutionError::new(
        sugarsubstitute_contracts::execution::Operation::NativeLifecycle,
        Box::new(ConstructorFailure),
    );
    let diagnostic = format!("{:?}", FailureDisplay(&original));
    // The execution error already ends with its cause, so the cause is shown once.
    assert_eq!(diagnostic.matches("Original child construction failure").count(), 1);
    let cyclic = format!("{:?}", FailureDisplay(&CyclicCause));
    assert_eq!(cyclic.matches("native operation failed").count(), 16);
    assert!(cyclic.ends_with("further causes retained"));
    assert!(!cyclic.contains("private retained payload"));
    let configuration = sugarsubstitute_configuration::startup::parse_startup_configuration(
        b"unrecognized = \"retained-config-secret\"",
    )
    .err()
    .ok_or("Invalid configuration was admitted")?;
    assert!(configuration.source().is_some());
    let diagnostic = format!("{:?}", FailureDisplay(&configuration));
    assert!(!diagnostic.contains("retained-config-secret"));
    assert!(!diagnostic.contains("unrecognized"));
    // A wrapper that writes `operation: cause` and names that cause as its source shows it once.
    #[derive(Debug)]
    struct Wrapper(ConstructorFailure);
    impl fmt::Display for Wrapper {
        fn fmt(&self, f: &mut fmt::Formatter<'_>) -> fmt::Result {
            write!(f, "headless_activity: {}", self.0)
        }
    }
    impl Error for Wrapper {
        fn source(&self) -> Option<&(dyn Error + 'static)> {
            Some(&self.0)
        }
    }
    let wrapped = format!("{:#?}", FailureDisplay(&Wrapper(ConstructorFailure)));
    assert_eq!(wrapped, format!("headless_activity: {ConstructorFailure}"));
    for (cause, expected) in [
        (EntryTransportError::Closed, "Closed"),
        (EntryTransportError::InvalidDeadline, "InvalidDeadline"),
        (EntryTransportError::Authentication, "Authentication"),
    ] {
        assert_eq!(format!("{:?}", FailureDisplay(&cause)), expected);
    }
    Ok(())
}

#[test]
fn child_factory_failure_preserves_cause_before_native_pump_or_configuration()
-> Result<(), Box<dyn Error>> {
    let installation = PathBuf::from(r"E:\unopened-installation");
    let options = sugarsubstitute_configuration::paths::StartupPaths::new([
        installation.join("unopened.toml"),
        installation.clone(),
        installation.clone(),
        installation.clone(),
        installation.clone(),
        installation.clone(),
    ])?
    .into();
    let command = ProductionCommand {
        launch_selection: None,
        installation: installation.clone(),
        diagnostics: Default::default(),
        options,
    };
    let calls = std::cell::Cell::new(0);
    let result = run(
        command,
        |command| {
            calls.set(calls.get() + 1);
            assert_eq!(command.installation, installation);
            Err::<Box<NoChild>, Box<dyn Error>>(Box::new(ConstructorFailure))
        },
        crate::diagnostics::DiagnosticHealth::fixture(),
    );
    let cause = result.err().ok_or("Failed child constructor entered the native pump")?;
    assert_eq!(calls.get(), 1);
    assert!(cause.downcast_ref::<ConstructorFailure>().is_some());
    Ok(())
}
impl EntryActivation for NoChild {
    fn presentation_locale(&self) -> Option<sugarsubstitute_contracts::configuration::LocaleId> {
        self.0
    }
    fn enter_activation(
        &mut self,
        _: &mut Option<AuthenticatedEntryLaunch>,
        _: EntryResources<'_>,
    ) -> Result<(), Box<dyn Error>> {
        Err("No synthetic test child admission exists".into())
    }
    fn consume(
        &mut self,
        _: &CompletionBatch,
        _: EntryResources<'_>,
    ) -> Result<HeadlessStep, Box<dyn Error>> {
        Ok(HeadlessStep::Active)
    }
    fn request_close(&mut self, _: Option<ShutdownBudget>) -> Result<(), Box<dyn Error>> {
        Ok(())
    }
    fn shutdown_budget(&self) -> Option<ShutdownBudget> {
        None
    }
    fn publish_update_status(
        &mut self,
        _: u64,
        _: &sugarsubstitute_contracts::update::status::UpdateStatus,
    ) -> Result<(), Box<dyn Error>> {
        Ok(())
    }
    fn restart_to_apply_requested(&self) -> bool {
        self.2
    }
    fn sugarcubes_installing(&self) -> bool {
        self.3
    }
    fn has_desktop(&self) -> bool {
        self.1
    }
    fn take_update_check_request(&mut self) -> bool {
        false
    }
    fn normal_close_requested(&self) -> bool {
        false
    }
    fn failure_source(&self) -> Option<&(dyn Error + 'static)> {
        None
    }
    fn desktop_close_intent(
        &self,
    ) -> Option<sugarsubstitute_contracts::lifecycle::CompletionIntent> {
        None
    }
    fn failed_process(&self) -> sugarsubstitute_contracts::installation::FailedProcess {
        sugarsubstitute_contracts::installation::FailedProcess::Host
    }
    fn next_deadline(&self) -> Option<Instant> {
        None
    }
    fn poll_close(
        &mut self,
        _: &CompletionBatch,
        resources: Option<EntryResources<'_>>,
        _: ShutdownBudget,
    ) -> Result<bool, Box<dyn Error>> {
        Ok(resources.is_none())
    }
    fn finish(&mut self) -> Result<(), Box<dyn Error>> {
        Ok(())
    }
}
#[test]
fn actual_runner_retains_schema_failure_and_joins_without_environment_capture()
-> Result<(), Box<dyn Error>> {
    let id = NEXT.fetch_add(1, Ordering::Relaxed);
    let directory = std::env::temp_dir().join(format!("entry-runner-{}-{id}", std::process::id()));
    std::fs::create_dir(&directory)?;
    let configuration = directory.join("configuration.json");
    std::fs::write(&configuration, b"{invalid-json")?;
    let options = sugarsubstitute_configuration::paths::StartupPaths::new([
        configuration,
        directory.clone(),
        directory.clone(),
        directory.clone(),
        directory.clone(),
        directory.clone(),
    ])?
    .into();
    let command = ProductionCommand {
        launch_selection: None,
        installation: directory.clone(),
        diagnostics: Default::default(),
        options,
    };
    let child = super::super::entry_activation::ProductionActivation::new(
        directory.join("unopened.exe"),
        directory.clone(),
        directory.join("capture"),
    )?;
    let original_child = std::ptr::from_ref(child.as_ref());
    let mut lifetime = boxed_lifetime(
        command,
        std::env::current_exe()?,
        child,
        crate::diagnostics::DiagnosticHealth::fixture(),
    );
    freeze_time(&mut lifetime);
    let result = drive(lifetime);
    let returned = match result {
        Err(cause) => cause,
        Ok(()) => return Err("Malformed actual configuration was admitted".into()),
    };
    let mut source = returned.source();
    let mut schema = false;
    while let Some(cause) = source {
        schema |= cause
            .downcast_ref::<sugarsubstitute_configuration::startup::StartupConfigurationError>()
            .is_some();
        source = cause.source();
    }
    assert!(schema, "Actual schema failure was replaced during shutdown");
    let retained = returned
        .downcast_ref::<RunFailure<super::super::entry_activation::ProductionActivation>>()
        .ok_or("Original production child owner was replaced")?;
    assert_eq!(std::ptr::from_ref(retained.lifetime.child.as_ref()), original_child);
    assert!(retained.lifetime.finished, "Original runner did not observe cleanup and joins");
    assert!(!retained.lifetime.child.normal_close_requested());
    let diagnostic = format!("{returned:?}");
    assert!(diagnostic.contains("bootstrap_post_control"));
    assert!(diagnostic.contains("bootstrap_cleanup"));
    assert!(diagnostic.contains("authority_cleanup"));
    assert!(!diagnostic.contains("invalid-json"));
    drop(returned);
    std::fs::remove_file(directory.join("configuration.json"))?;
    std::fs::remove_dir(directory)?;
    Ok(())
}

#[path = "scope_admission_tests.rs"]
mod scope_admission;

#[path = "retained_child_tests.rs"]
mod retained_child;

struct IdleWake;
impl sugarsubstitute_contracts::execution::CompletionWake for IdleWake {
    fn wake(&self) -> Result<(), sugarsubstitute_contracts::execution::ExecutionError> {
        Ok(())
    }
}

#[test]
fn coordinator_funds_a_live_backend_and_independent_frontend_reload() -> Result<(), Box<dyn Error>>
{
    const STANDING_BYTES: u64 = 256 * 1024 * 1024;
    let owner = EntryRunner::<NoChild>::execution_owner(
        MonotonicClock::new(),
        std::sync::Arc::new(IdleWake),
    )?;
    use sugarsubstitute_comfy::readiness_transport::{
        READINESS_CLOSE_BYTES, READINESS_TRANSPORT_BYTES,
    };
    use sugarsubstitute_supervision::{
        installed_frontend::{FRONTEND_SOURCE_BYTES, FRONTEND_SOURCE_CLOSE_BYTES},
        setup_storage::LAUNCH_DATA_LIFETIME_BYTES,
    };
    let standing = STANDING_BYTES + LAUNCH_DATA_LIFETIME_BYTES;
    let refresh = FRONTEND_SOURCE_BYTES + READINESS_TRANSPORT_BYTES;
    let available = owner.limits().memory_bytes.saturating_sub(standing);
    assert!(
        available >= refresh + FRONTEND_SOURCE_CLOSE_BYTES + READINESS_CLOSE_BYTES,
        "a reload must inspect, probe and retire while the current backend retains all its proofs"
    );
    // The live coordinator after a managed restart had this many bytes still charged.
    let after_restart = 257_966_384;
    assert!(owner.limits().memory_bytes.saturating_sub(after_restart) >= refresh);

    Ok(())
}
