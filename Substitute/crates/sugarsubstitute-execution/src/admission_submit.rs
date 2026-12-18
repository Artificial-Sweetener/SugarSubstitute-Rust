// SPDX-License-Identifier: AGPL-3.0-or-later
// Copyright (C) 2026 Artificial Sweetener and contributors

//! Admit factories and native permits atomically before ownership or external effects transfer.

use super::*;

impl Core {
    pub(crate) fn admit<R>(
        self: &Arc<Self>,
        scope: &Scope,
        spec: JobSpec,
        kind: RequestKind,
        build: impl FnOnce(
            JobContext,
            Arc<Cancellation>,
            crate::admission_timing::AdmittedTiming,
        ) -> (QueuedJob, R),
    ) -> Result<R, AdmissionError> {
        self.admit_owned(scope, spec, kind, build, |build, context, cancel, now| {
            Ok(build(context, cancel, now))
        })
        .map_err(|(error, _build)| error)
    }

    /// Construct an admitted owner without effects, preserving rejected input unchanged.
    /// The original context is retained until Core unlocks, including constructor unwind.
    /// Constructors may claim their genuine reservation before allocating owner storage;
    /// they must return the same complete input on failure and invoke no external ports.
    pub(crate) fn admit_owned<M, R>(
        self: &Arc<Self>,
        scope: &Scope,
        spec: JobSpec,
        kind: RequestKind,
        input: M,
        build: impl FnOnce(
            M,
            JobContext,
            Arc<Cancellation>,
            crate::admission_timing::AdmittedTiming,
        ) -> Result<(QueuedJob, R), (AdmissionError, M)>,
    ) -> Result<R, (AdmissionError, M)> {
        let fresh_metadata = matches!(
            &kind,
            RequestKind::SymbolCleanup { .. }
                | RequestKind::SymbolHelper { .. }
                | RequestKind::ReportExportCleanup { .. }
                | RequestKind::ReportExportMain { .. }
        );
        #[cfg(any(windows, test))]
        let fresh_metadata = fresh_metadata
            || matches!(
                &kind,
                RequestKind::DesktopCapture(_)
                    | RequestKind::CapturedLifecycle(_)
                    | RequestKind::BackendCustody { .. }
                    | RequestKind::ProcessCreation(_)
                    | RequestKind::RecoveryPipe(_)
            );
        #[cfg(all(feature = "k1-native-qualification", any(windows, test)))]
        let fresh_metadata =
            fresh_metadata || matches!(&kind, RequestKind::RegisteredDesktopFault { .. });
        #[cfg(windows)]
        let fresh_metadata = fresh_metadata || matches!(&kind, RequestKind::SymbolNative { .. });
        #[cfg(any(windows, test))]
        let fresh_metadata = fresh_metadata || matches!(&kind, RequestKind::EntryPreparation(_));
        let now = if fresh_metadata {
            match self.clock.metadata() {
                Ok(now) => now,
                Err(cause) => return Err((AdmissionError::Unexpected(cause), input)),
            }
        } else {
            self.clock.retirement_now()
        };
        let owner_id = scope.owner_id();
        let construction_guard;
        let mut state = lock(&self.state);
        let validated = (|| {
            if state.stopping || self.clock.failed() {
                return Err(AdmissionError::ShuttingDown);
            }
            let stored = self.owned_scope(&state, scope, owner_id)?;
            if stored.closed || stored.cancel.is_requested() {
                return Err(AdmissionError::ScopeClosed { scope_id: scope.id() });
            }
            let deadline = earliest(stored.deadline, spec.deadline);
            let parent_cancel = stored.cancel.clone();
            if let Some(deadline) = deadline.filter(|deadline| *deadline <= now) {
                return Err(AdmissionError::DeadlineExpired { deadline, now });
            }
            let timing = crate::admission_timing::validate(
                self,
                &state,
                scope.id(),
                spec,
                &kind,
                deadline,
                now,
            )?;
            let valid_method = matches!(
                (&kind, spec.class),
                (RequestKind::Async, JobClass::IoOrdinary | JobClass::IoLifecycle)
                    | (
                        RequestKind::Blocking,
                        JobClass::InfrastructureOrdinary
                            | JobClass::InfrastructureLifecycle
                            | JobClass::ImageAcquisition
                    )
                    | (RequestKind::Cpu, JobClass::CpuInteractive | JobClass::CpuDecode)
            );
            #[cfg(any(windows, test))]
            let valid_method = valid_method
                || matches!(
                    (&kind, spec.class),
                    (
                        RequestKind::Native
                            | RequestKind::RecoveryPipe(_)
                            | RequestKind::BackendCustody { .. }
                            | RequestKind::CapturedLifecycle(_)
                            | RequestKind::CaptureAttach(_),
                        JobClass::NativeObservation
                    ) | (
                        RequestKind::DesktopCapture(_) | RequestKind::ProcessCreation(_),
                        JobClass::InfrastructureLifecycle
                    )
                );
            #[cfg(any(windows, test))]
            let valid_method = valid_method
                || matches!(
                    (&kind, spec.class),
                    (RequestKind::EntryPreparation(_), JobClass::InfrastructureLifecycle)
                );
            #[cfg(windows)]
            let valid_method = valid_method
                || matches!(
                    (&kind, spec.class),
                    (RequestKind::SymbolNative { .. }, JobClass::NativeObservation)
                );
            let valid_method = valid_method
                || matches!(
                    (&kind, spec.class),
                    (RequestKind::SymbolCleanup { .. }, JobClass::InfrastructureLifecycle)
                        | (RequestKind::SymbolHelper { .. }, JobClass::InfrastructureOrdinary)
                );
            let valid_method = valid_method
                || matches!(
                    (&kind, spec.class),
                    (RequestKind::ReportExportCleanup { .. }, JobClass::InfrastructureLifecycle)
                        | (RequestKind::ReportExportMain { .. }, JobClass::InfrastructureOrdinary)
                );
            #[cfg(any(windows, test))]
            if matches!(&kind, RequestKind::DesktopCapture(_))
                && (spec.operation
                    != sugarsubstitute_contracts::execution::Operation::NativeLifecycle
                    || spec.reservation_bytes != 4_194_304
                    || spec.deadline.is_none()
                    || spec.replacement.is_some())
            {
                return Err(AdmissionError::InvalidCaptureAdmission);
            }
            #[cfg(all(feature = "k1-native-qualification", any(windows, test)))]
            let valid_method = valid_method
                || matches!(
                    (&kind, spec.class),
                    (RequestKind::RegisteredDesktopFault { .. }, JobClass::InfrastructureLifecycle)
                );
            if !valid_method || !spec.validates_class() {
                return Err(AdmissionError::WrongClass {
                    operation: spec.operation,
                    class: spec.class,
                });
            }
            if !spec.validates_replacement() {
                return Err(AdmissionError::InvalidReplacement {
                    class: spec.class,
                    replacement: spec.replacement,
                });
            }
            if spec.class == JobClass::NativeObservation {
                if !stored.native {
                    return Err(AdmissionError::NativeScopeRequired);
                }
                if spec.reservation_bytes < 4096 {
                    return Err(AdmissionError::NativeReservationTooSmall {
                        requested_bytes: spec.reservation_bytes,
                        minimum_bytes: 4096,
                    });
                }
            } else if stored.native {
                return Err(AdmissionError::WrongClass {
                    operation: spec.operation,
                    class: spec.class,
                });
            }
            #[cfg(any(windows, test))]
            if let RequestKind::CaptureAttach(run) | RequestKind::DesktopCapture(run) = &kind
                && state.jobs.values().any(|record| {
                    record
                        .native_custody
                        .as_ref()
                        .is_some_and(|custody| custody.full_target == *run && custody.held())
                        || record
                            .process_capture
                            .as_ref()
                            .is_some_and(|capture| capture.full_target == *run)
                })
            {
                return Err(AdmissionError::ConflictingNativeCaptureTarget(*run));
            }
            if state.jobs.contains_key(&spec.id) {
                return Err(AdmissionError::DuplicateJobId { job_id: spec.id });
            }
            if let Some(latest) = state.latest_job.filter(|latest| spec.id <= *latest) {
                return Err(AdmissionError::JobIdentityOrder { latest });
            }
            if let Some(key) = spec.replacement
                && let Some(current_revision) = state
                    .jobs
                    .values()
                    .filter_map(|record| record.spec.replacement)
                    .filter(|current| current.surface == key.surface)
                    .map(|current| current.revision)
                    .max()
                    .filter(|current| *current >= key.revision)
            {
                return Err(AdmissionError::StaleReplacement {
                    replacement: key,
                    current_revision,
                });
            }
            let replacement_index = spec.replacement.and_then(|key| {
                state.queue.iter().position(|queued| {
                    queued.context.spec().class == JobClass::CpuInteractive
                        && queued
                            .context
                            .spec()
                            .replacement
                            .is_some_and(|pending| pending.surface == key.surface)
                })
            });
            #[cfg(any(windows, test))]
            if let RequestKind::EntryPreparation(setup) = &kind
                && (spec.operation
                    != sugarsubstitute_contracts::execution::Operation::NativeLifecycle
                    || spec.reservation_bytes
                        != crate::entry_preparation::core_binding::PREPARATION_BYTES
                    || spec.deadline != Some(setup.until())
                    || spec.replacement.is_some()
                    || setup.started() > now)
            {
                return Err(AdmissionError::Unexpected(crate::runtime::error(
                    std::io::Error::other("Original entry preparation specification mismatch"),
                )));
            }
            crate::report_export::admission::validate(self, &state, scope, spec, &kind, now)?;
            crate::symbol_admission::validate(self, &state, scope, spec, &kind, now)?;
            #[cfg(all(feature = "k1-native-qualification", any(windows, test)))]
            if let RequestKind::RegisteredDesktopFault { custody, run } = &kind {
                crate::registered_desktop_fault::admission::validate(
                    self,
                    &state,
                    scope.id(),
                    spec,
                    custody,
                    *run,
                    now,
                )?;
            }
            Self::check_capacity(&mut state, spec, replacement_index.is_some())?;
            Ok((deadline, parent_cancel, replacement_index, timing))
        })();
        let (deadline, parent_cancel, replacement_index, timing) = match validated {
            Ok(validated) => validated,
            Err(error) => return Err((error, input)),
        };
        state.charge(scope.id(), &spec);
        let memory = MemoryLease::new(
            spec.reservation_bytes,
            Box::new(Release { core: self.clone(), scope_id: scope.id(), job_id: spec.id }),
        );
        let symbol_release = if matches!(&kind, RequestKind::SymbolHelper { .. }) {
            match crate::native_resources::release(self.clone(), spec.id, &memory) {
                Ok(release) => Some(release),
                Err(cause) => {
                    drop(state);
                    drop(memory);
                    return Err((AdmissionError::Unexpected(crate::runtime::error(cause)), input));
                }
            }
        } else {
            None
        };
        let cancel = Cancellation::new(Some(parent_cancel), Arc::downgrade(self));
        let context = JobContext::new(
            self.id,
            scope.id(),
            spec,
            deadline,
            cancel.clone(),
            self.clock.clone(),
            resources(spec.class, memory, symbol_release, &self.helpers),
        );
        // Declared before the Core guard so unwind also unlocks before final release.
        construction_guard = context.clone();
        let (queued, result) = match build(input, context, cancel, timing) {
            Ok(constructed) => constructed,
            Err(rejected) => {
                drop(state);
                drop(construction_guard);
                return Err(rejected);
            }
        };
        if let Some(lease) = construction_guard.native_handles() {
            state.symbol_resources.insert(
                spec.id,
                crate::native_resources::ResourceRecord {
                    bundle_issued: false,
                    reader_issued: false,
                    provider_issued: false,
                    scope_id: scope.id(),
                    observation: lease.observation(),
                },
            );
        }
        if let RequestKind::SymbolHelper { cleanup } = &kind
            && let Some(binding) =
                state.jobs.get_mut(cleanup).and_then(|record| record.symbol_cleanup.as_mut())
        {
            binding.paired = true;
        }
        if let RequestKind::ReportExportMain { cleanup } = &kind
            && let Some(binding) =
                state.jobs.get_mut(cleanup).and_then(|record| record.report_cleanup.as_mut())
        {
            binding.paired = true;
        }
        #[cfg(all(feature = "k1-native-qualification", any(windows, test)))]
        if let RequestKind::RegisteredDesktopFault { custody, .. } = &kind {
            lock(&custody.state).fault_job = Some(spec.id);
        }
        state.jobs.insert(
            spec.id,
            Record::admitted(&construction_guard, queued.job.clone(), &kind, Some(&queued.work)),
        );
        state.latest_job = Some(spec.id);
        let replaced = replacement_index.and_then(|index| state.queue.remove(index));
        if let Some(replaced) = replaced {
            if let Some(record) = state.jobs.get_mut(&replaced.context.job_id()) {
                record.retiring = true;
            }
            state.retired.push_back(Retirement::Factory(replaced, Stop::Coalesced(spec.id)));
        }
        state.queue.push_back(queued);
        drop(state);
        drop(construction_guard);
        self.changed();
        Ok(result)
    }
}

#[cfg(test)]
#[path = "admission_construction_tests.rs"]
mod construction_tests;

/// Lend bounded helpers to CPU work and ordinary storage transfers. Lifecycle jobs stay isolated.
fn resources(
    class: sugarsubstitute_contracts::execution::JobClass,
    memory: MemoryLease,
    symbol_release: Option<Box<dyn sugarsubstitute_contracts::execution::NativeHandleRelease>>,
    helpers: &Arc<crate::fork_join::Helpers>,
) -> sugarsubstitute_contracts::execution::AdmittedJobResources {
    use sugarsubstitute_contracts::execution::{AdmittedJobResources, JobClass};
    let resources = AdmittedJobResources::new(memory, symbol_release);
    if matches!(
        class,
        JobClass::CpuInteractive
            | JobClass::CpuDecode
            | JobClass::InfrastructureOrdinary
            | JobClass::ImageAcquisition
    ) {
        resources.with_fork_join(helpers.clone())
    } else {
        resources
    }
}
