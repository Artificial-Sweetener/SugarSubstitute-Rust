// SPDX-License-Identifier: AGPL-3.0-or-later
// Copyright (C) 2026 Artificial Sweetener and contributors
//! Retain fresh reload source/HTTP custody separately from the unchanged shared backend.
use super::*;
#[path = "frontend_refresh/source_close.rs"]
mod source_close;
use crate::production::coordinator_backend::BackendResources;
use source_close::SourceClose;
use sugarsubstitute_application::startup::{
    ConnectionBudget, ConnectionBudgetKind, FrontendBudget,
};
use sugarsubstitute_comfy::{
    readiness_campaign::{CampaignStep, ReadinessCampaign},
    readiness_transport::{READINESS_CLOSE_BYTES, READINESS_TRANSPORT_BYTES, VerifiedReadiness},
};
use sugarsubstitute_contracts::lifecycle::BackendTarget;
use sugarsubstitute_contracts::{
    execution::{JobClass, JobOutcome, Operation, OwnedJob},
    lifecycle::{LeaseKey, ShutdownBudget},
    startup::MainIdentity,
};
use sugarsubstitute_supervision::installed_frontend::{
    FRONTEND_SOURCE_BYTES, FRONTEND_SOURCE_CLOSE_BYTES, FrontendSourceError,
    InstalledFrontendLease, InstalledFrontendOwner,
};

/// Preserve both original cleanup failures when independent retirements reject together.
#[derive(Debug)]
struct CleanupFailure {
    original: Cause,
    independent: Cause,
}
impl std::fmt::Display for CleanupFailure {
    fn fmt(&self, formatter: &mut std::fmt::Formatter<'_>) -> std::fmt::Result {
        write!(
            formatter,
            "Frontend retirement failed: {}; independent retirement failed: {}",
            self.original, self.independent
        )
    }
}
impl Error for CleanupFailure {
    fn source(&self) -> Option<&(dyn Error + 'static)> {
        Some(self.original.as_ref())
    }
}

fn combine_retirement(original: Result<()>, independent: Result<()>) -> Result<()> {
    match (original, independent) {
        (Err(original), Err(independent)) => {
            Err(Box::new(CleanupFailure { original, independent }))
        }
        (Err(cause), _) | (_, Err(cause)) => Err(cause),
        (Ok(()), Ok(())) => Ok(()),
    }
}

pub(super) struct FrontendRefresh {
    index: usize,
    identity: MainIdentity,
    lease: LeaseKey,
    until: Moment,
    source: InstalledFrontendOwner,
    inspecting: bool,
    /// Admission refused the inspection for capacity in use; a wake submits it again.
    awaiting_inspection: bool,
    source_failure: Option<FrontendSourceError>,
    /// The reload's request has its final answer.
    answered: bool,
    source_lease: Option<InstalledFrontendLease>,
    source_close: SourceClose,
    campaign: ReadinessCampaign,
    proof: Option<VerifiedReadiness>,
    published: bool,
    shutdown: Option<ShutdownBudget>,
    pub(super) absent_ack: Option<usize>,
}
impl FrontendRefresh {
    pub(super) fn retired(&self) -> bool {
        self.source_close.closed() && self.campaign.settled()
    }
    pub(super) fn deadline(&self) -> Option<Moment> {
        if self.retired() {
            None
        } else if let Some(shutdown) = self.shutdown {
            Some(shutdown.settle_until)
        } else if self.published {
            None
        } else if self.inspecting || self.awaiting_inspection {
            Some(self.until)
        } else {
            self.campaign.next_deadline()
        }
    }
    pub(super) fn close(&mut self, shutdown: ShutdownBudget) {
        let first = *self.shutdown.get_or_insert(shutdown);
        if std::mem::take(&mut self.awaiting_inspection) {
            self.source_close.nothing_retained();
        }
        self.source.request_cancel();
        self.campaign.cancel(first);
        self.proof = None;
    }
    pub(super) fn proof(
        &self,
        identity: MainIdentity,
        lease: LeaseKey,
    ) -> Result<&VerifiedReadiness> {
        if self.identity != identity || self.lease != lease || self.shutdown.is_some() {
            return Err(ParentError::ForeignPeer.into());
        }
        let proof = self.proof.as_ref().ok_or(ParentError::WrongPhase)?;
        proof.validate_current()?;
        Ok(proof)
    }
    /// Whether the source inspection still waits for execution capacity. Any other refusal
    /// fails the refresh.
    fn inspection_awaits_capacity(
        admitted: std::result::Result<
            sugarsubstitute_contracts::execution::JobId,
            sugarsubstitute_contracts::execution::AdmissionError,
        >,
    ) -> Result<bool> {
        match admitted {
            Ok(_) => Ok(false),
            Err(cause) if cause.awaits_capacity() => {
                tracing::debug!(
                    operation = "frontend_refresh_capacity",
                    cause = %cause,
                    "Frontend refresh waits for execution capacity"
                );
                Ok(true)
            }
            Err(cause) => Err(cause.into()),
        }
    }
    /// Keep the refresh waiting when a probe phase was refused only for capacity in use.
    fn probe_admitted(
        admitted: std::result::Result<
            sugarsubstitute_contracts::execution::JobId,
            sugarsubstitute_comfy::readiness_campaign::CampaignError,
        >,
    ) -> Result<()> {
        match admitted {
            Ok(_) => Ok(()),
            Err(cause) if cause.awaits_capacity() => {
                tracing::debug!(
                    operation = "frontend_refresh_capacity",
                    cause = %cause,
                    "Frontend refresh waits for execution capacity"
                );
                Ok(())
            }
            Err(cause) => Err(cause.into()),
        }
    }
    fn spec(resources: &BackendResources<'_>, bytes: u64, until: Moment) -> Result<JobSpec> {
        Ok(JobSpec {
            id: resources.jobs.allocate()?,
            operation: Operation::Readiness,
            class: JobClass::InfrastructureLifecycle,
            deadline: Some(until),
            reservation_bytes: bytes,
            replacement: None,
        })
    }
    /// Admit cleanup immediately on the actual closing edge; pending native work wakes its own owner.
    pub(super) fn schedule_cleanup(
        &mut self,
        resources: &mut ParentResources<'_, '_>,
    ) -> Result<()> {
        let now = resources.execution.client.now()?;
        if !self.inspecting && self.source_close.needs_submission() {
            let spec = Self::spec(
                resources.execution,
                FRONTEND_SOURCE_CLOSE_BYTES,
                self.shutdown.ok_or(ParentError::WrongPhase)?.settle_until,
            )?;
            self.source_close.submit(
                &self.source,
                resources.execution.client,
                resources.execution.cleanup,
                spec,
            )?;
        }
        // Return the source close's fixed credit before admitting HTTP retirement.
        if self.source_close.awaiting_source() {
            return Ok(());
        }
        if !self.campaign.settled() {
            let spec = Self::spec(
                resources.execution,
                READINESS_CLOSE_BYTES,
                self.campaign.cleanup_deadline(now)?,
            )?;
            match self.campaign.submit_cleanup(
                resources.execution.client,
                resources.execution.cleanup,
                spec,
            ) {
                Ok(_) => (),
                Err(sugarsubstitute_comfy::readiness_campaign::CampaignError::Rejected(
                    sugarsubstitute_comfy::readiness_campaign::CampaignRejection::WrongPhase,
                )) => (),
                // Returned capacity wakes this owner, which submits the close again before the
                // shutdown deadline.
                Err(cause) if cause.awaits_capacity() => (),
                Err(cause) => return Err(cause.into()),
            }
        }
        Ok(())
    }
    fn progress(
        &mut self,
        batch: &CompletionBatch,
        resources: &mut ParentResources<'_, '_>,
    ) -> Result<bool> {
        let now = resources.execution.client.now()?;
        if self.awaiting_inspection {
            let spec = Self::spec(resources.execution, FRONTEND_SOURCE_BYTES, self.until)?;
            self.awaiting_inspection = Self::inspection_awaits_capacity(
                self.source.submit_inspection(resources.execution.client, resources.finite, spec),
            )?;
            self.inspecting = !self.awaiting_inspection;
        }
        if self.inspecting {
            match self.source.take_inspection() {
                Ok(Some(source)) => {
                    self.inspecting = false;
                    self.source_lease = Some(source.clone());
                    if self.shutdown.is_none() {
                        // Revalidate the retained backend/source/listener before lifting preparation expiry.
                        let _input = resources.backend.frontend_reload_probe(
                            self.lease.resource,
                            source,
                            resources.execution,
                        )?;
                        self.campaign.admit_readiness_wait(resources.finite, now)?;
                    }
                }
                Ok(None) => (),
                Err(cause) => {
                    self.inspecting = false;
                    self.source_failure = Some(cause.clone());
                    if self.shutdown.is_none()
                        || !matches!(
                            cause.terminal_kind(),
                            Some(TerminalKind::Cancelled | TerminalKind::TimedOut)
                        )
                    {
                        return Err(cause.into());
                    }
                }
            }
        }
        let step = self.campaign.consume(batch, now);
        if self.shutdown.is_some() {
            let source_result = self.source_close.consume();
            let cleanup_result = self.schedule_cleanup(resources);
            combine_retirement(
                combine_retirement(step.map(|_| ()).map_err(Into::into), source_result),
                cleanup_result,
            )?;
            return Ok(false);
        }
        let step = step?;
        if self.published {
            return Ok(false);
        }
        if (self.inspecting || self.awaiting_inspection) && now >= self.until {
            return Err(ParentError::WrongPhase.into());
        }
        if step == CampaignStep::Ready {
            self.proof = self.campaign.take_readiness();
            let proof = self.proof(self.identity, self.lease)?;
            if proof.managed_resource()
                != matches!(resources.target, BackendTarget::Managed(_))
                    .then_some(self.lease.resource)
            {
                return Err(ParentError::ForeignPeer.into());
            }
            return Ok(true);
        }
        if step == CampaignStep::Failed
            && let Some(cause) = self.campaign.take_failure()
        {
            return Err(cause.into());
        }
        if self.campaign.retry_awaits_close() {
            // A failed attempt keeps its transport until closed; the settled close admits the
            // retry. Capacity in use leaves the close for the next wake.
            let spec = Self::spec(
                resources.execution,
                READINESS_CLOSE_BYTES,
                self.campaign.cleanup_deadline(now)?,
            )?;
            Self::probe_admitted(self.campaign.submit_cleanup(
                resources.execution.client,
                resources.execution.cleanup,
                spec,
            ))?;
        } else if self.campaign.needs_continuation(now)? {
            let spec = Self::spec(
                resources.execution,
                READINESS_TRANSPORT_BYTES,
                self.campaign.probe_until(now)?,
            )?;
            Self::probe_admitted(self.campaign.submit_continuation(
                resources.execution.client,
                resources.finite,
                spec,
            ))?;
        } else if let Some(source) = &self.source_lease
            && self.campaign.needs_input(now)?
        {
            let input = resources.backend.frontend_reload_probe(
                self.lease.resource,
                source.clone(),
                resources.execution,
            )?;
            let spec = Self::spec(
                resources.execution,
                READINESS_TRANSPORT_BYTES,
                self.campaign.probe_until(now)?,
            )?;
            Self::probe_admitted(self.campaign.submit_attempt(
                resources.execution.client,
                resources.finite,
                spec,
                input,
            ))?;
        }
        Ok(false)
    }
}
/// Record what holds the execution budget as a reload begins, grouped by operation, largest first.
fn trace_memory_holdings(client: &sugarsubstitute_execution::ExecutionClient) {
    let holdings = client.memory_holdings();
    let mut holders: Vec<(Operation, u64, usize)> = Vec::new();
    for held in &holdings.held {
        match holders.iter_mut().find(|(operation, ..)| *operation == held.operation) {
            Some((_, bytes, jobs)) => {
                *bytes += held.bytes;
                *jobs += 1;
            }
            None => holders.push((held.operation, held.bytes, 1)),
        }
    }
    holders.sort_by(|left, right| right.1.cmp(&left.1));
    tracing::info!(
        operation = "frontend_refresh_memory",
        limit_bytes = holdings.limit_bytes,
        charged_bytes = holdings.charged_bytes,
        holders = ?holders,
        "Execution budget held as a frontend refresh begins"
    );
}

impl ParentLifecycle {
    pub(super) fn begin_frontend_refresh(
        &mut self,
        index: usize,
        identity: MainIdentity,
        lease: LeaseKey,
        until: Moment,
        resources: &mut ParentResources<'_, '_>,
    ) -> Result<()> {
        if self.frontend_refresh.is_some()
            || self.main.stage()
                != sugarsubstitute_application::supervision::MainAuthorizationStage::Retired
        {
            return Err(ParentError::WrongPhase.into());
        }
        trace_memory_holdings(resources.execution.client);
        let (source, target) = match resources.backend.frontend_reload_source(lease.resource) {
            Ok(current) => current,
            Err(cause) => return self.answer_failed_refresh(index, identity, cause.as_ref()),
        };
        let now = resources.execution.client.now()?;
        let kind = match resources.target {
            BackendTarget::Managed(_) => ConnectionBudgetKind::Managed,
            BackendTarget::Attached(_) => ConnectionBudgetKind::Attached,
        };
        let budget = ConnectionBudget::from_until(kind, now, until)?;
        let campaign = ReadinessCampaign::new(target, budget)?;
        let spec = FrontendRefresh::spec(resources.execution, FRONTEND_SOURCE_BYTES, until)?;
        let mut source = source;
        let awaiting_inspection = FrontendRefresh::inspection_awaits_capacity(
            source.submit_inspection(resources.execution.client, resources.finite, spec),
        )?;
        self.requests.defer_reply(index)?;
        self.frontend_refresh = Some(FrontendRefresh {
            index,
            identity,
            lease,
            until,
            source,
            inspecting: !awaiting_inspection,
            awaiting_inspection,
            source_failure: None,
            answered: false,
            source_lease: None,
            source_close: SourceClose::default(),
            campaign,
            proof: None,
            published: false,
            shutdown: None,
            absent_ack: None,
        });
        Ok(())
    }
    /// Tell the desktop why its reload could not reuse the running backend, for the person
    /// waiting to read; the attempt it belongs to ends there and settles like any failed start.
    fn answer_failed_refresh(
        &mut self,
        index: usize,
        identity: MainIdentity,
        cause: &(dyn Error + 'static),
    ) -> Result<()> {
        let code = crate::production::coordinator_backend::failure::preparation_code(cause);
        tracing::warn!(operation="frontend_refresh_failed",run=?self.run,identity=?identity,
            ?code,cause=%cause,"A reload could not verify its backend; the desktop starts again");
        self.requests.get_mut(index)?.reply = Some(Reply::Failed(code));
        Ok(())
    }
    pub(super) fn progress_frontend_refresh(
        &mut self,
        batch: &CompletionBatch,
        resources: &mut ParentResources<'_, '_>,
    ) -> Result<()> {
        let Some(refresh) = &mut self.frontend_refresh else {
            return Ok(());
        };
        if self.closed || self.cleanup.is_some() {
            refresh.close(
                self.cleanup.unwrap_or(ShutdownBudget::new(resources.execution.client.now()?)?),
            );
        }
        if refresh.shutdown.is_some() && !refresh.published && !refresh.answered {
            self.requests.get_mut(refresh.index)?.reply = Some(Reply::Cancelled);
            refresh.answered = true;
        }
        let ready = match refresh.progress(batch, resources) {
            Err(cause) if refresh.shutdown.is_none() && !refresh.published => {
                // Only this reload failed: its own work retires, and the desktop starts again.
                refresh.answered = true;
                refresh.close(ShutdownBudget::new(resources.execution.client.now()?)?);
                refresh.schedule_cleanup(resources)?;
                let (index, identity) = (refresh.index, refresh.identity);
                return self.answer_failed_refresh(index, identity, cause.as_ref());
            }
            progress => progress?,
        };
        if refresh.retired()
            && let Some(index) = refresh.absent_ack
        {
            self.requests.get_mut(index)?.reply = Some(Reply::Acknowledged);
            self.frontend_refresh = None;
            return Ok(());
        }
        if !ready {
            return Ok(());
        }
        let (index, identity, lease) = (refresh.index, refresh.identity, refresh.lease);
        let proof = refresh.proof(identity, lease)?;
        let origin =
            resources.backend.ready_origin(lease.resource)?.ok_or(ParentError::WrongPhase)?;
        let manifest = proof.source().manifest();
        let document = recovery::MountedDocument::new(
            origin,
            manifest.frontend_version(),
            manifest.cube_version(),
        )?;
        let frontend = FrontendBudget::new(resources.execution.client.now()?)?;
        self.main.begin(identity, lease, frontend.until())?;
        resources.profile.begin_main_attempt(identity)?;
        self.folders.begin(identity);
        self.lease = Some(lease);
        self.recovery.running.as_mut().ok_or(ParentError::WrongPhase)?.document = document;
        self.requests.get_mut(index)?.reply = Some(Reply::Reloaded { lease, identity });
        self.frontend_refresh.as_mut().ok_or(ParentError::WrongPhase)?.published = true;
        Ok(())
    }
}
