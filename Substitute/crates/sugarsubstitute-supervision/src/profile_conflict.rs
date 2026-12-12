// SPDX-License-Identifier: AGPL-3.0-or-later
// Copyright (C) 2026 Artificial Sweetener and contributors
//! Resolve a user-selected profile conflict through retained native process identities.
mod native;
pub(crate) mod processes;
pub(crate) mod resources;
use crate::ClaimError;
use std::{
    path::PathBuf,
    sync::{Arc, Mutex},
};
use sugarsubstitute_contracts::execution::JobContext;

/// Inert profile identity captured by the original protected acquisition.
#[derive(Clone, Debug)]
pub struct ConflictRequest {
    pub(crate) path: PathBuf,
    pub(crate) folder: [u8; 24],
    pub(crate) account: [u8; 32],
}

use sugarsubstitute_contracts::instance_conflict::{
    ConflictBackend, ConflictObservation, ConflictOperation,
};
/// Preserve native outputs across worker cancellation, errors and result disposal.
#[derive(Clone)]
pub struct ConflictSession {
    native: Arc<Mutex<native::Native>>,
    relaunch: Arc<Mutex<Option<crate::application_launch::ApplicationLaunch>>>,
}
impl ConflictSession {
    /// Construct inert state. Native operations must run in an admitted blocking job.
    pub fn new(request: ConflictRequest) -> Self {
        Self {
            native: Arc::new(Mutex::new(native::Native::new(request))),
            relaunch: Arc::new(Mutex::new(None)),
        }
    }
}
impl ConflictBackend for ConflictSession {
    type Error = ClaimError;
    /// Execute one bounded operation, retaining all partial outputs for explicit retirement.
    /// # Errors
    /// Rejects changed identity, unknown owners, expired jobs and native failures.
    fn execute(
        &self,
        operation: ConflictOperation,
        context: &JobContext,
    ) -> Result<ConflictObservation, ClaimError> {
        let mut state = crate::native_claims::lock(&self.native);
        state.execute(operation, context)
    }
    fn relaunch(&self, context: &JobContext) -> Result<(), ClaimError> {
        use std::os::windows::ffi::OsStrExt;
        let mut retained = crate::native_claims::lock(&self.relaunch);
        if retained.is_some() {
            return Err(ClaimError::invalid("application_launch_duplicate"));
        }
        let executable = sugarsubstitute_contracts::windows_long_paths::alias::own_image()
            .map_err(|cause| ClaimError::new("application_launch_executable", cause))?;
        let directory = std::env::current_dir()
            .map_err(|cause| ClaimError::new("application_launch_directory", cause))?;
        let command = crate::WindowsLaunchCommand::from_utf16(
            &executable.as_os_str().encode_wide().collect::<Vec<_>>(),
            &directory.as_os_str().encode_wide().collect::<Vec<_>>(),
            &std::env::args_os().skip(1).map(|arg| arg.encode_wide().collect()).collect::<Vec<_>>(),
        )
        .map_err(|cause| ClaimError::new("application_launch_command", cause))?;
        let launch = crate::application_launch::ApplicationLaunch::new(command);
        *retained = Some(launch.clone());
        launch.launch(context)
    }
    fn retire_relaunch(&self) -> Result<(), ClaimError> {
        if let Some(launch) = &*crate::native_claims::lock(&self.relaunch) {
            launch.retire()?;
        }
        Ok(())
    }
}

/// A finite operation checks cancellation before every externally visible action.
fn check(context: &JobContext) -> Result<(), ClaimError> {
    if context.stopped(sugarsubstitute_contracts::execution::DeadlineRequirement::Required) {
        Err(ClaimError::invalid("profile_conflict_operation_expired"))
    } else {
        Ok(())
    }
}

/// The command lifetime may do ordinary storage, but cannot enter conflict effects
/// until it supplies a finite operation deadline on the same execution clock.
#[test]
fn conflict_requires_a_live_deadline_while_storage_accepts_a_command_lifetime()
-> Result<(), Box<dyn std::error::Error + Send + Sync>> {
    use crate::setup_storage::test_worker;
    use sugarsubstitute_contracts::execution::{
        ExecutionPort, JobClass, JobOutcome, JobSpec, Operation,
    };
    type Failure = Box<dyn std::error::Error + Send + Sync>;
    let mut pipeline = test_worker::pipeline::Pipeline::new()?;
    let mut job = pipeline.admit(|client, scope, id| {
        Ok(client.submit_blocking(
            scope,
            JobSpec {
                id,
                operation: Operation::Infrastructure,
                class: JobClass::InfrastructureOrdinary,
                deadline: None,
                reservation_bytes: 16 * 1024 * 1024,
                replacement: None,
            },
            |context| -> Result<(), Failure> {
                assert!(context.deadline().is_none());
                crate::durable_storage::check(&context)?;
                assert!(check(&context).is_err());
                let valid = context
                    .bounded_until(context.now().checked_add(std::time::Duration::from_secs(1))?);
                crate::durable_storage::check(&valid)?;
                check(&valid)?;
                let elapsed = valid.bounded_until(context.now());
                assert!(check(&elapsed).is_err());
                assert!(
                    crate::durable_storage::check(&elapsed)
                        .is_err_and(|cause| cause.kind() == std::io::ErrorKind::TimedOut)
                );
                Ok(())
            },
        )?)
    })?;
    match pipeline.observe(|| job.try_take_completion())?.outcome {
        JobOutcome::Success(()) => Ok(()),
        JobOutcome::Failure(cause) => Err(cause),
        other => Err(format!("Installation job ended without its result: {other:?}").into()),
    }
}
