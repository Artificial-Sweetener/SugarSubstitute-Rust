// SPDX-License-Identifier: AGPL-3.0-or-later
// Copyright (C) 2026 Artificial Sweetener and contributors
//! Retain one immutable authenticated request through native write contention and exact reply consumption.
use super::*;
use crate::close_diagnostic::{
    CloseTrace, Control as CloseControl, ControlStage, DeadlineSource, Prepared,
};
use sugarsubstitute_contracts::lifecycle::LifecycleRejection;
impl Control {
    /// Name only finite lifecycle controls; normal activity never floods close diagnostics.
    pub(super) fn diagnostic_label(self) -> Option<CloseControl> {
        match self {
            Self::MainRetired(_) => Some(CloseControl::MainRetired),
            Self::Release(_) => Some(CloseControl::Release),
            Self::ExitIntent => Some(CloseControl::ExitIntent),
            Self::RestartToApply => Some(CloseControl::RestartToApply),
            Self::CheckForUpdates | Self::RestartBackend(..) => None,
            Self::ExitCompleted => Some(CloseControl::ExitCompleted),
            Self::Activity { .. } => None,
        }
    }
    /// The Main whose restart request this reply refuses.
    pub(super) fn refused_restart(self, reply: &DecodedPayload) -> Option<MainIdentity> {
        match (self, reply) {
            (
                Self::RestartBackend(identity, _),
                DecodedPayload::Reply(ReplyOutcome::Rejected(LifecycleRejection::WrongPhase)),
            ) => Some(identity),
            _ => None,
        }
    }
}
impl ProductionChild {
    pub(in super::super) fn advance_control(&mut self) -> Result<()> {
        self.advance_readiness()?;
        self.retire_reload_reply()?;
        if !self.bootstrap.channel_mut().admitted() {
            return Ok(());
        }
        if self.shutdown.closing
            && let Some(header) = self.bootstrap.channel_mut().received_header()?
            && self.shutdown.pending.is_none_or(|pending| pending.header != header)
            && !self.output.owns_reply(header)
            && self.acquire.is_none_or(|acquire| acquire.header != header)
        {
            let frame = self
                .bootstrap
                .channel_mut()
                .take_frame()
                .ok_or("Actual abandoned reply disappeared")?;
            self.failed_frame = Some(frame);
            let decoded = FrameCodec::decode(
                self.failed_frame.as_ref().ok_or("Retained abandoned reply absent")?.as_bytes(),
            )?;
            if !matches!(decoded.payload, DecodedPayload::Reply(_)) {
                return Err("Abandoned frame is not an authenticated original reply".into());
            }
            self.bootstrap.channel_mut().consume_reply(decoded.header)?;
            self.failed_frame = None;
        }
        if let Some(pending) = self.shutdown.pending
            && pending.admitted
            && self.bootstrap.channel_mut().received_header()? == Some(pending.header)
        {
            let frame = self
                .bootstrap
                .channel_mut()
                .take_frame()
                .ok_or("Actual lifecycle reply missing")?;
            self.failed_frame = Some(frame);
            let decoded = FrameCodec::decode(
                self.failed_frame.as_ref().ok_or("Retained lifecycle reply absent")?.as_bytes(),
            )?;
            let refused_restart = pending.control.refused_restart(&decoded.payload);
            let acknowledged = match pending.control {
                _ if refused_restart.is_some() => true,
                Control::Release(_) => {
                    matches!(decoded.payload, DecodedPayload::Reply(ReplyOutcome::Released))
                }
                _ => matches!(decoded.payload, DecodedPayload::Reply(ReplyOutcome::Acknowledged)),
            };
            if decoded.header != pending.header || !acknowledged {
                return Err("Actual lifecycle disposition was not acknowledged".into());
            }
            if let Some(control) = pending.control.diagnostic_label() {
                CloseTrace::Control {
                    stage: ControlStage::ReplyReceived,
                    control,
                    request: pending.header.request.map(|r| r.get()).unwrap_or(0),
                    deadline_qpc: pending.header.deadline_qpc,
                    prepared: None,
                }
                .emit();
            }
            self.bootstrap.channel_mut().consume_reply(decoded.header)?;
            if let Some(control) = pending.control.diagnostic_label() {
                CloseTrace::Control {
                    stage: ControlStage::ReplyConsumed,
                    control,
                    request: pending.header.request.map(|r| r.get()).unwrap_or(0),
                    deadline_qpc: pending.header.deadline_qpc,
                    prepared: None,
                }
                .emit();
            }
            match pending.control {
                Control::Release(_) => self.shutdown.released = true,
                Control::MainRetired(_) => self.shutdown.main_retirement_ack = true,
                Control::ExitIntent => self.shutdown.intent_done = true,
                Control::ExitCompleted => self.shutdown.completed_done = true,
                Control::RestartBackend(identity, _)
                    if refused_restart.is_none() && identity == self.identity =>
                {
                    if let Some(running) = &mut self.running_backend {
                        running.restart_accepted();
                    }
                }
                _ => {}
            }
            self.shutdown.pending = None;
            self.failed_frame = None;
            if let Some(identity) = refused_restart.filter(|_| !self.shutdown.closing) {
                self.push_command(DesktopStartupCommand::RefuseBackendRestart(identity))?;
            }
        }
        if self.shutdown.pending.is_none()
            && let Some(control) = take_first(&mut self.shutdown.queued)
        {
            self.shutdown.pending = Some(self.prepare_control(control)?);
        }
        if let Some(pending) = self.shutdown.pending
            && !pending.admitted
        {
            let payload = match pending.control {
                Control::Activity { revision, activity } => {
                    WirePayload::NativeActivity { revision, activity }
                }
                Control::MainRetired(identity) => WirePayload::MainRetired(identity),
                Control::Release(lease) => WirePayload::Release(lease),
                Control::ExitIntent => self.shutdown.exit_intent_payload()?,
                Control::RestartToApply => WirePayload::RestartToApply,
                Control::CheckForUpdates => WirePayload::CheckForUpdates,
                Control::RestartBackend(identity, current) => {
                    WirePayload::RestartBackend { identity, current }
                }
                Control::ExitCompleted => WirePayload::ExitCompleted(
                    self.shutdown.shutdown.ok_or("Actual shutdown identity absent")?,
                ),
            };
            if self
                .bootstrap
                .channel_mut()
                .try_send(&WireMessage { header: pending.header, payload }, pending.original)?
            {
                self.shutdown
                    .pending
                    .as_mut()
                    .ok_or("Original control request disappeared")?
                    .admitted = true;
                if let Some(control) = pending.control.diagnostic_label() {
                    CloseTrace::Control {
                        stage: ControlStage::Admitted,
                        control,
                        request: pending.header.request.map(|r| r.get()).unwrap_or(0),
                        deadline_qpc: pending.header.deadline_qpc,
                        prepared: None,
                    }
                    .emit();
                }
            }
        }
        Ok(())
    }
    /// Prepare one queued control with the cutoff retained by its authoritative owner.
    pub(super) fn prepare_control(&mut self, control: Control) -> Result<Pending> {
        let (original, deadline_source) = if matches!(control, Control::ExitIntent) {
            (
                self.shutdown.intent_deadline.ok_or("Original exit notification cutoff absent")?,
                DeadlineSource::ExitNotification,
            )
        } else if let Some(budget) = self.shutdown.budget {
            (budget.settle_until, DeadlineSource::ShutdownTotal)
        } else if matches!(control, Control::MainRetired(_)) && self.attempt.is_some() {
            (
                self.attempt.as_ref().ok_or("Original attempt absent")?.original_deadline(),
                DeadlineSource::AttemptCleanup,
            )
        } else if matches!(control, Control::MainRetired(_)) && self.reload.is_some() {
            (
                self.reload.as_ref().ok_or("Original reload absent")?.until(),
                DeadlineSource::ControlInterval,
            )
        } else {
            (
                self.client()?.now()?.checked_add(Duration::from_secs(30))?,
                DeadlineSource::ControlInterval,
            )
        };
        let header = self.bootstrap.channel_mut().prepare_request(original)?;
        if let Some(control) = control.diagnostic_label() {
            CloseTrace::Control {
                stage: ControlStage::Prepared,
                control,
                request: header.request.map(|r| r.get()).unwrap_or(0),
                deadline_qpc: header.deadline_qpc,
                prepared: Some(Prepared {
                    original_ns: original.as_nanos(),
                    source: deadline_source,
                    phase: self.phase,
                    attempt_present: self.attempt.is_some(),
                    attempt_complete: self.attempt.as_ref().is_some_and(|a| a.complete()),
                    shutdown_budget_present: self.shutdown.budget.is_some(),
                }),
            }
            .emit();
        }
        Ok(Pending { header, original, control, admitted: false })
    }
    pub(in super::super) fn completion_intent(&self) -> CompletionIntent {
        let handled_attempt = self.phase
            == Some(sugarsubstitute_application::startup::StartupPhase::Stopped)
            && self.attempt.as_ref().is_some_and(|attempt| attempt.settled_without_failure());
        let running =
            self.phase == Some(sugarsubstitute_application::startup::StartupPhase::Running);
        if self.failure.is_some() || self.failed && !handled_attempt {
            CompletionIntent::StartupFailed
        } else if self.window_failed {
            // The window closed itself over a failure: never a deliberate close.
            if running { CompletionIntent::Failed } else { CompletionIntent::StartupFailed }
        } else if running {
            CompletionIntent::Normal
        } else {
            CompletionIntent::StartupCancelled
        }
    }
}
