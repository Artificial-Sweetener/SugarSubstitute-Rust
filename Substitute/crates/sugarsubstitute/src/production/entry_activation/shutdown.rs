// SPDX-License-Identifier: AGPL-3.0-or-later
// Copyright (C) 2026 Artificial Sweetener and contributors
//! Retire original child/profile/pipe ownership before coordinator claim closure.
use super::*;
use sugarsubstitute_contracts::lifecycle::ShutdownId;
use sugarsubstitute_supervision::{RegistryAdmissionError, profiles::PROFILE_OPERATION_BYTES};
/// How long the custody helper has to finish a window family handed to it at close.
const HANDED_OVER_FAMILY_WINDOW: std::time::Duration = std::time::Duration::from_secs(15);
impl ProductionActivation {
    pub(super) fn close_records(&mut self, resources: &mut EntryResources<'_>) -> Result<()> {
        let budget = self.shutdown.ok_or("Original activation shutdown budget missing")?;
        // An unlaunched source has no active captured consumer. Return its passive
        // transport loan before waiting for the very transport job it keeps alive.
        for record in self.records.iter_mut().flatten().map(|held| held.record.as_mut()) {
            if record.start.is_none()
                && let Some(completed) = &mut record.projected
            {
                projection::return_unused_source(&mut completed.outcome);
            }
        }
        let Some(retained_backend) = &mut self.backend else {
            for record in self.records.iter_mut().flatten().map(|retained| retained.record.as_mut())
            {
                record.closed = true;
            }
            return Ok(());
        };
        let backend = retained_backend.backend.as_mut();
        let mut failure = None;
        for record in self.records.iter_mut().flatten().map(|retained| retained.record.as_mut()) {
            if let Err(cause) =
                Self::close_record(record, backend, self.capture.as_ref(), resources, budget, true)
            {
                failure.get_or_insert(cause);
            }
        }
        let custody = backend
            .close_custody(
                budget,
                self.recovery_pending.as_ref().is_none_or(|pending| pending.settled())
                    && self.records.iter().flatten().all(|held| {
                        held.record
                            .start
                            .as_ref()
                            .is_none_or(|start| start.profile.snapshot().retirement_ready())
                    }),
                &mut progress::backend_resources(resources, self.capture.as_ref()),
            )
            .map_err(outer);
        if let Some(cause) = failure {
            if let Err(later) = custody {
                self.preserve(later);
            }
            Err(cause)
        } else {
            custody
        }
    }
    /// Advance the same actual native owners for explicit coordinator close or one failed desktop.
    /// The caller retains original collection/source custody until checked retirement permits this work.
    /// At coordinator close, a window family still exiting after its force is handed to the
    /// custody helper, which holds its Job and releases the profile once the family is gone.
    pub(super) fn close_record(
        record: &mut Record,
        backend: &mut CoordinatorBackend,
        capture: Option<&CaptureRegistration>,
        resources: &mut EntryResources<'_>,
        budget: ShutdownBudget,
        coordinator_closing: bool,
    ) -> Result<()> {
        let budget = record.parent.as_ref().map_or(budget, |parent| parent.cleanup_budget(budget));
        if record.closed {
            return super::normal_retirement::retire(record);
        }
        if record.collection.pending() {
            return Ok(());
        }
        if record.attach.is_some() {
            return Ok(());
        }
        if let Some(released) = &mut record.released_attach {
            if record.attach_retirement.is_none()
                && let JobOutcome::Success(observer) = &mut released.outcome
            {
                record.attach_retirement = observer.try_take_report();
            }
            match &record.attach_retirement {
                Some(Ok(actual))
                    if actual.target()
                        == sugarsubstitute_contracts::crash::CaptureTarget::Desktop(record.run)
                        && actual.execution_id() == resources.native.owner_id()
                        && actual.job_id() == released.spec.id => {}
                Some(Err(cause)) => return Err(Box::new(cause.clone())),
                Some(Ok(_)) => {
                    return Err("Actual released capture retirement identity mismatch".into());
                }
                None => return Ok(()),
            }
        }
        if let Some(retired) = &record.retired {
            // Native retirement already removed the ticket. Keep this receipt while
            // the independent backend cleanup owner finishes its current generation.
            record.closed = backend.settle_run(retired).map_err(outer)?;
            return super::normal_retirement::retire(record);
        }
        if record.start.is_none() {
            record.closed = true;
            return Ok(());
        }
        let now = resources.client.now()?;
        if record.parent.as_ref().is_some_and(|parent| parent.normal_close_handshake_pending(now)) {
            return Ok(());
        }
        // A live desktop closes itself through its ordinary close; its pipe stays open for that
        // handshake until the original grace expires.
        if record.parent.as_mut().is_some_and(|parent| parent.ask_child_to_close(now, budget)) {
            return Ok(());
        }
        if record.parent.is_some() {
            progress::with_parent(
                record,
                backend,
                capture,
                resources,
                false,
                |parent, borrowed| {
                    Ok(parent.request_cleanup(parent.cleanup_budget(budget), borrowed)?)
                },
            )?;
        }
        let start = record.start.as_mut().ok_or("Original desktop start missing")?;
        let recovery_retired = start.close_recovery(resources, &budget)?;

        if let Some(output) = &mut start.output {
            if record.parent.is_some() {
                output.observe_shutdown(
                    resources.client.now()?,
                    budget,
                    #[cfg(feature = "k1-native-qualification")]
                    record.parent.as_deref().and_then(ParentLifecycle::qualification_identity),
                )?;
            } else {
                output.request_close();
                output.observe(
                    #[cfg(feature = "k1-native-qualification")]
                    None,
                )?;
            }
        }
        let unlaunched_closed = record.parent.is_some() || start.close_unlaunched()?;
        // Held recovery creation owns direct bootstrap pins until the actual registry
        // observes cancellation. Both close owners must progress before joint settlement.
        if !unlaunched_closed && start.recovery.is_none() {
            return Ok(());
        }
        if let Some(ticket) = start.ticket {
            let registry =
                resources.authority.registry_mut().ok_or("Actual process registry missing")?;
            let actual = registry.snapshot(ticket.process())?;
            if !actual.settled {
                let now = resources.client.now()?;
                let family =
                    super::record::fixed_family_stop(&mut record.family_stop, budget, now)?;
                registry.begin_stop(
                    ticket.process(),
                    ShutdownId::new(record.run.instance.get())?,
                    family,
                )?;
                if coordinator_closing
                    && actual.forced
                    && super::record::family_handoff_at(family)
                        .is_some_and(|handoff_at| now >= handoff_at)
                {
                    if start.profile.custody_handoff_acknowledged() {
                        registry.relinquish(ticket.process())?;
                        // The still-exiting window may hold its output pipe open; nothing it
                        // writes after its force is reported, so its reader stops waiting too.
                        if let Some(output) = &mut start.output {
                            output.request_close();
                        }
                    } else if start.profile.release_submitted() || start.profile.snapshot().pending
                    {
                        tracing::info!(operation = "desktop_family_handoff_waiting", run = ?record.run,
                            submitted = start.profile.release_submitted(),
                            pending = start.profile.snapshot().pending,
                            "A forced window family waits for its profile owner before the hand-off");
                    } else {
                        let spec = JobSpec {
                            id: resources.jobs.allocate()?,
                            operation: Operation::NativeLifecycle,
                            class: JobClass::InfrastructureLifecycle,
                            deadline: Some(now.checked_add(HANDED_OVER_FAMILY_WINDOW)?),
                            reservation_bytes: PROFILE_OPERATION_BYTES,
                            replacement: None,
                        };
                        // A lease that cannot hand off keeps the ordinary wait for settlement.
                        match start.profile.submit_handoff(
                            resources.client,
                            resources.cleanup,
                            spec,
                            registry,
                        ) {
                            Ok(_) => tracing::info!(operation = "desktop_family_handoff_submitted",
                                run = ?record.run,
                                "A force-terminated window family is still exiting; the custody helper finishes it"),
                            Err(sugarsubstitute_supervision::ClaimAdmissionError::Busy) => {
                                tracing::info!(operation = "desktop_family_handoff_refused",
                                    run = ?record.run,
                                    "The window's profile owner cannot hand off; its family is waited for");
                            }
                            Err(cause) => return Err(Box::new(cause)),
                        }
                    }
                }
                if registry.snapshot(ticket.process())?.cleanup_step_due(resources.client.now()?) {
                    let member = if actual.member_watch_required {
                        Some(JobSpec {
                            id: resources.jobs.allocate()?,
                            operation: Operation::NativeLifecycle,
                            class: JobClass::NativeObservation,
                            deadline: None,
                            reservation_bytes: 4096,
                            replacement: None,
                        })
                    } else {
                        None
                    };
                    let spec = JobSpec {
                        id: resources.jobs.allocate()?,
                        operation: Operation::NativeLifecycle,
                        class: JobClass::InfrastructureLifecycle,
                        deadline: Some(budget.settle_until),
                        reservation_bytes: 4096,
                        replacement: None,
                    };
                    match registry.submit_cleanup_step(
                        resources.client,
                        ticket.process(),
                        resources.cleanup,
                        spec,
                        member,
                    ) {
                        Ok(_) => {}
                        Err(RegistryAdmissionError::Busy) => {}
                        Err(cause) => return Err(Box::new(cause)),
                    }
                }
                return Ok(());
            }
            while registry.take_observation(ticket.process())?.is_some() {}
        }
        if !start.profile.snapshot().retirement_ready() {
            if start.ticket.is_none() {
                let registry = resources
                    .authority
                    .registry_mut()
                    .ok_or("Actual prepared profile registry missing")?;
                if !start.profile.retire_prepared_family(registry)? {
                    return Ok(());
                }
            }
            if !start.profile.snapshot().pending && !start.profile.custody_release_pending() {
                let registry =
                    resources.authority.registry().ok_or("Actual process registry missing")?;
                let spec = JobSpec {
                    id: resources.jobs.allocate()?,
                    operation: Operation::NativeLifecycle,
                    class: JobClass::InfrastructureLifecycle,
                    deadline: Some(budget.settle_until),
                    reservation_bytes: PROFILE_OPERATION_BYTES,
                    replacement: None,
                };
                start.profile.submit_release(
                    resources.client,
                    resources.cleanup,
                    spec,
                    registry,
                )?;
                tracing::info!(operation = "desktop_profile_release_submitted", run = ?record.run,
                    "The settled window's profile release was submitted");
            }
            return Ok(());
        }
        if let Some(parent) = &record.parent {
            let registry =
                resources.authority.registry_mut().ok_or("Actual process registry missing")?;
            if let Some(retired) = retirement::retire(start, parent, registry)? {
                record.retired = Some(retired);
                record.closed = backend
                    .settle_run(record.retired.as_ref().ok_or("Actual retirement receipt missing")?)
                    .map_err(outer)?;
            }
        } else {
            record.closed = recovery_retired && unlaunched_closed;
            if record.closed && start.recovery.is_some() {
                let registry = resources
                    .authority
                    .registry_mut()
                    .ok_or("Actual rejected recovery registry missing")?;
                record.closed = retirement::retire_unparented_recovery(start, registry)?;
            }
        }
        super::normal_retirement::retire(record)
    }
}
