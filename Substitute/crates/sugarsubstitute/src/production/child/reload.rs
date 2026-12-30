// SPDX-License-Identifier: AGPL-3.0-or-later
// Copyright (C) 2026 Artificial Sweetener and contributors
//! Replace one current native frontend through actual retirement and the same retained backend lease.
use super::*;
use sugarsubstitute_application::startup::{ConnectionBudget, ConnectionBudgetKind, StartupPhase};
use sugarsubstitute_desktop::MainReloadReason;
use sugarsubstitute_supervision::lifecycle_protocol::{
    DecodedPayload, FrameCodec, ReplyOutcome, WireMessage, WirePayload,
};

#[derive(Clone, Copy)]
enum Stage {
    Retiring,
    Request { header: WireHeader, until: Moment, admitted: bool },
    Granted,
}
/// Fixed correlation only. Native, profile, source and backend authority stay with their owners.
pub(super) struct FrontendReload {
    previous: MainIdentity,
    next: MainIdentity,
    lease: LeaseReference,
    origin: Option<sugarsubstitute_contracts::configuration::LoopbackOrigin>,
    stage: Stage,
}
impl FrontendReload {
    /// Only sending the request is bounded. The old page closes in its own time, and an admitted
    /// readiness reply waits for lifecycle.
    pub(super) fn deadline(&self) -> Option<Moment> {
        match self.stage {
            Stage::Request { until, admitted: false, .. } => Some(until),
            Stage::Retiring | Stage::Request { admitted: true, .. } | Stage::Granted => None,
        }
    }
    pub(super) const fn granted(&self) -> bool {
        matches!(self.stage, Stage::Granted)
    }
    /// Whether this reload has asked for the page it replaces to retire.
    pub(super) const fn retiring(&self) -> bool {
        matches!(self.stage, Stage::Retiring)
    }
}
impl ProductionChild {
    /// Retain the authenticated current lease; attached servers have no managed output owner.
    fn reload_backend_lease(&self, identity: MainIdentity) -> Result<LeaseReference> {
        if identity != self.identity {
            return Err("Frontend reload belongs to another Main".into());
        }
        let lease = self.lease.ok_or("Current backend lease absent")?;
        match self.connection_budget.ok_or("Current connection budget absent")?.kind() {
            ConnectionBudgetKind::Attached if self.running_backend.is_none() => Ok(lease),
            ConnectionBudgetKind::Managed => {
                let current = self
                    .running_backend
                    .as_ref()
                    .ok_or("Running managed backend absent")?
                    .reload_lease(identity)?;
                if current != lease {
                    return Err("Running managed backend lease differs from current grant".into());
                }
                Ok(lease)
            }
            ConnectionBudgetKind::Attached => {
                Err("Attached frontend has a managed backend binding".into())
            }
        }
    }
    /// The current lease as the parent knows it, whether or not its backend still lives.
    fn running_reload_lease(&self, identity: MainIdentity) -> Result<LeaseReference> {
        if self.running_backend.as_ref().is_some_and(backend::RunningBackendBinding::lost) {
            return self.lease.ok_or_else(|| "Current backend lease absent".into());
        }
        self.reload_backend_lease(identity)
    }
    /// End the attempt over a backend that could not serve the reloaded page. Its page is
    /// gone, so the start window returns and starts ComfyUI and the page again.
    fn reload_failed(
        &mut self,
        header: WireHeader,
        cause: attempt::AcquisitionFailure,
    ) -> Result<()> {
        self.bootstrap.channel_mut().consume_reply(header)?;
        self.grant = None;
        self.reload = None;
        self.fail_attempt(StartupFailure::new(cause.classification(), Box::new(cause)))
    }
    /// Allow a reload the whole preparation budget of the connection it reuses.
    ///
    /// The parent inspects the installed frontend and probes the backend again before it
    /// answers, exactly as it did when this connection was first prepared.
    fn reload_until(&self, now: Moment) -> Result<Moment> {
        let kind = self.connection_budget.ok_or("Current connection budget absent")?.kind();
        Ok(ConnectionBudget::new(kind, now)?.until())
    }
    /// Whether a reload waits for ComfyUI to be back. A page that is still there keeps its work
    /// and its offer to restart ComfyUI, so its reload waits however ComfyUI went away. A page
    /// whose browser died offers nothing: its reload waits only for a ComfyUI that is already
    /// returning, and otherwise fails the attempt, which starts both again.
    pub(in crate::production) fn reload_waits(&self, reason: MainReloadReason) -> bool {
        self.running_backend.as_ref().is_some_and(|running| {
            let returning = running.returning() || self.shutdown.restart_unanswered();
            returning || (running.lost() && matches!(reason, MainReloadReason::Navigation))
        })
    }
    /// Coalesce this exact native request without closing the backend/output/capture owners.
    /// The Main replaced is the running one, or a replacement whose browser died or whose page
    /// could not be loaded before it was shown. That second kind keeps the backend lease only while the application
    /// admits another replacement; otherwise it fails the attempt like any failed page load.
    pub(super) fn request_reload(
        &mut self,
        identity: MainIdentity,
        reason: MainReloadReason,
        prepared: Option<&PreparedChildStartup>,
    ) -> Result<()> {
        if self.shutdown.closing() {
            return Ok(());
        }
        if let Some(reload) = &self.reload {
            return if reload.previous == identity {
                Ok(())
            } else {
                Err("Frontend reload belongs to another Main".into())
            };
        }
        if identity != self.identity {
            return Err("Frontend reload belongs to another Main".into());
        }
        let replaceable = self.attempt.is_none()
            && !self.main.pending()
            && self.main.profile().is_some_and(profile_transaction::ProfileTransaction::authorized);
        let lease = if self.phase == Some(StartupPhase::Running) {
            if !replaceable {
                return Err("Frontend reload requires the actual current running Main".into());
            }
            self.running_reload_lease(identity)?
        } else {
            let Some(session) = prepared.map(PreparedChildStartup::session) else {
                return Ok(());
            };
            if session.launch() != identity.launch {
                return Ok(());
            }
            let lease = (replaceable && session.admits_unshown_replacement())
                .then(|| self.reload_backend_lease(identity).ok())
                .flatten();
            tracing::warn!(
                operation = "frontend_unshown_replacement",
                identity = ?identity,
                ?reason,
                admitted = lease.is_some(),
                "A replacement window failed before its page was shown"
            );
            let Some(lease) = lease else {
                // An attempt that is already failing or closing retires this Main itself.
                if session.admits_adapter_failure() {
                    self.push_event(StartupEvent::new(
                        identity.launch,
                        StartupObservation::Failed(StartupFailure::new(
                            StartupFailureCode::Presentation,
                            Box::new(std::io::Error::other(match reason {
                                MainReloadReason::PageFailed => {
                                    "The page could not be loaded before it was shown"
                                }
                                MainReloadReason::Navigation | MainReloadReason::ProcessFailed => {
                                    "The browser failed before its page was shown"
                                }
                            })),
                        )),
                    ))?;
                }
                return Ok(());
            };
            self.push_event(StartupEvent::new(
                identity.launch,
                StartupObservation::FrontendReplacing,
            ))?;
            lease
        };
        let next = MainIdentity {
            run: identity.run,
            launch: LaunchId::new(identity.launch.get().checked_add(1).ok_or("Launch exhausted")?)?,
            navigation: Generation::new(
                identity.navigation.get().checked_add(1).ok_or("Navigation exhausted")?,
            )?,
        };
        self.reload = Some(FrontendReload {
            previous: identity,
            next,
            lease,
            stage: Stage::Retiring,
            origin: None,
        });
        self.push_command(DesktopStartupCommand::RetireMain {
            identity,
            reason: sugarsubstitute_desktop::MainRetirementReason::FrontendReload,
        })
    }
    /// Retain late closed-operation replies for disposal, never fresh Main admission.
    /// Already-admitted writes keep their original order; a current late grant requires
    /// actual native absence before Root can settle its fresh profile authorization.
    ///
    /// A close and the cleanup of a failed attempt both end the open reload here. The cleanup
    /// retires the page itself and consumes a grant like any other attempt's, so what stays of
    /// the reload is only a request the parent already has: its reply is still to come.
    pub(super) fn retire_reload_reply(&mut self) -> Result<()> {
        if !self.shutdown.closing() && self.attempt.is_none() {
            return Ok(());
        }
        let Some(reload) = &self.reload else {
            return Ok(());
        };
        let (header, admitted) = match reload.stage {
            Stage::Request { header, admitted, .. } => (header, admitted),
            Stage::Retiring | Stage::Granted if !self.shutdown.closing() => {
                self.reload = None;
                return Ok(());
            }
            Stage::Granted => (self.grant_header.ok_or("Reload grant header absent")?, true),
            Stage::Retiring => return Ok(()),
        };
        if !admitted {
            self.bootstrap.channel_mut().withdraw_prepared(header)?;
            self.reload = None;
            return Ok(());
        }
        let (next, lease, origin) = (reload.next, reload.lease, reload.origin);
        self.bootstrap.channel_mut().retire_frontend_reload(header)?;
        if self.grant.is_none() && self.bootstrap.channel_mut().received_header()? == Some(header) {
            self.grant = self.bootstrap.channel_mut().take_frame();
        }
        let Some(frame) = &self.grant else {
            return Ok(());
        };
        let decoded = FrameCodec::decode(frame.as_bytes())?;
        if decoded.header != header {
            return Err("Retiring reload frame changed".into());
        }
        match decoded.payload {
            DecodedPayload::Reply(ReplyOutcome::Reloaded(context))
                if context.identity == next
                    && context.lease == lease
                    && Some(context.origin) == origin =>
            {
                if !self.main.construction_pending()
                    && self.main.profile().is_none()
                    && !self.shutdown.main_retired
                    && !self.shutdown.main_absence_pending
                {
                    self.push_command(DesktopStartupCommand::ConfirmMainAbsent(next))?;
                    self.shutdown.main_absence_pending = true;
                }
            }
            DecodedPayload::Reply(
                ReplyOutcome::Cancelled | ReplyOutcome::Rejected(_) | ReplyOutcome::Failed(_),
            ) => (),
            _ => return Err("Retiring reload disposition changed".into()),
        }
        self.bootstrap.channel_mut().consume_retired_reload(header)?;
        self.grant = None;
        self.reload = None;
        Ok(())
    }
    /// The composing owner calls after genuine child/native progression; no unrelated completion is required.
    /// Every pending write retains the original header; a close or a failed attempt prevents any
    /// new-generation effect.
    pub(in crate::production) fn advance_reload(
        &mut self,
        prepared: &mut PreparedChildStartup,
    ) -> Result<()> {
        if self.shutdown.closing() || self.failed || self.attempt.is_some() {
            return Ok(());
        }
        let Some(reload) = &self.reload else {
            return Ok(());
        };
        let now = self.client()?.now()?;
        if reload.deadline().is_some_and(|until| now >= until) {
            return Err("Original frontend reload operation expired".into());
        }
        if matches!(reload.stage, Stage::Granted) {
            return Ok(());
        }
        if matches!(reload.stage, Stage::Retiring) {
            if !self.shutdown.main_retired || !self.shutdown.main_retirement_ack {
                return Ok(());
            }
            let (previous, next) = (reload.previous, reload.next);
            // The backend may have died while its page retired. The parent knows, and answers
            // this request accordingly.
            let lease = self.running_reload_lease(previous)?;
            let mut input = self.main.take_reusable_input()?;
            if let Err(cause) = prepared.restore_main_input(&mut input) {
                self.main.restore_reusable_input(&mut input)?;
                return Err(cause);
            }
            prepared.session_mut().reload_frontend(next.launch, next.navigation)?;
            if let Some(running) = &mut self.running_backend {
                running.reload_main(previous, next)?;
            }
            // The output owner serves the same backend to the replacement Main.
            if let Some(owner) = self.output.owner_mut() {
                owner.reload_main(previous, next)?;
            }
            self.panel_deliveries.clear();
            self.identity = next;
            self.phase = Some(prepared.session().phase());
            self.main = main::MainPreparation::new(self.main.settings);
            self.grant_header = None;
            self.shutdown.main_retired = false;
            self.shutdown.main_retirement_ack = false;
            self.shutdown.main_absence_pending = false;
            let until = self.reload_until(self.client()?.now()?)?;
            let header = self.bootstrap.channel_mut().prepare_request(until)?;
            self.bootstrap.channel_mut().frontend_reload(header)?;
            let reload = self.reload.as_mut().ok_or("Reload absent")?;
            reload.lease = lease;
            reload.origin = prepared.session().connection_origin();
            reload.stage = Stage::Request { header, until, admitted: false };
        }
        let reload = self.reload.as_ref().ok_or("Reload absent")?;
        let Stage::Request { header, until, admitted } = reload.stage else {
            return Ok(());
        };
        let (next, lease) = (reload.next, reload.lease);
        if !admitted {
            if !self.bootstrap.channel_mut().try_send(
                &WireMessage { header, payload: WirePayload::Reload { lease, identity: next } },
                until,
            )? {
                return Ok(());
            }
            self.reload.as_mut().ok_or("Reload absent")?.stage =
                Stage::Request { header, until, admitted: true };
        }
        if self.bootstrap.channel_mut().received_header()? != Some(header) {
            return Ok(());
        }
        self.grant = self.bootstrap.channel_mut().take_frame();
        let frame =
            FrameCodec::decode(self.grant.as_ref().ok_or("Reload reply absent")?.as_bytes())?;
        let context = match frame.payload {
            DecodedPayload::Reply(ReplyOutcome::Reloaded(context)) => context,
            DecodedPayload::Reply(ReplyOutcome::Failed(code)) if frame.header == header => {
                return self.reload_failed(header, attempt::AcquisitionFailure::Failed(code));
            }
            DecodedPayload::Reply(ReplyOutcome::Rejected(code)) if frame.header == header => {
                return self.reload_failed(header, attempt::AcquisitionFailure::Rejected(code));
            }
            _ => return Err("Reload did not receive current frontend authorization".into()),
        };
        if frame.header != header
            || context.identity != next
            || context.lease != lease
            || Some(context.origin) != prepared.session().connection_origin()
            || Some(context.backend_binding) != self.backend_binding
            || self.bootstrap.channel_mut().backend_data_disposition()
                != Some(context.backend_data_disposition())
            || self
                .session_installation
                .as_ref()
                .is_none_or(|identity| identity.as_str() != context.installation)
        {
            return Err("Reload authorization changed identity, lease or origin".into());
        }
        let origin = context.origin;
        self.backend_grant = Some(super::backend::BackendGrant {
            identity: next,
            origin,
            peer: Some(context.backend_peer),
        });
        self.grant_header = Some(header);
        self.reload.as_mut().ok_or("Reload absent")?.stage = Stage::Granted;
        self.push_event(StartupEvent::new(next.launch, StartupObservation::ConnectionReady(origin)))
    }
}

#[cfg(test)]
#[path = "reload/tests.rs"]
mod tests;
