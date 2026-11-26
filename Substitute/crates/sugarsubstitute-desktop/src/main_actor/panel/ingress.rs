// SPDX-License-Identifier: AGPL-3.0-or-later
// Copyright (C) 2026 Artificial Sweetener and contributors
//! Attribute framed browser input and transfer only its preclaimed lane allocation.

use crate::{
    DesktopError, DesktopStartupObservation,
    main_actor::{MainActor, MainReadiness},
};

/// Keep decoded application input separate from native publication after callback-queue borrowing.
pub(in crate::main_actor) enum Ingress {
    Panel(crate::PanelObservation),
    Surface(crate::SurfaceObservation),
    Native(crate::CanvasNativeObservation),
    Memory(crate::MemoryObservation),
    Updates(crate::UpdatesObservation),
    ReleaseNotes(crate::ReleaseNotesObservation),
    SessionNotice(crate::SessionNoticeObservation),
    CanvasRenderer(crate::CanvasRendererObservation),
    /// A backend watch or retry, which this adapter answers itself from its recovery owner.
    Backend {
        message: sugarsubstitute_contracts::host_backend::BackendClientMessage,
        claim: sugarsubstitute_contracts::execution::MemoryClaim,
    },
    /// An update report watch or open, which this adapter answers itself from its offer.
    UpdateReport {
        message: sugarsubstitute_contracts::host_update_report::UpdateReportClientMessage,
        claim: sugarsubstitute_contracts::execution::MemoryClaim,
    },
    /// A request for a file dialog, which this adapter holds for the application to show.
    FileChoice {
        message: sugarsubstitute_contracts::host_file_choice::FileChoiceClientMessage,
        claim: sugarsubstitute_contracts::execution::MemoryClaim,
    },
}

impl MainActor {
    /// Decode and consume tickets using authored bounded work only; never call native effects here.
    pub(in crate::main_actor) fn decode_panel_ingress(
        &mut self,
        payload: &str,
    ) -> Result<Option<Ingress>, DesktopError> {
        if !self.revealed {
            return Ok(None);
        }
        let Some(context) = self.readiness.as_ref().and_then(MainReadiness::panel_context) else {
            return Ok(None);
        };
        let Some(frame) = crate::main_panel_ingress::frame(payload, Some(context)) else {
            return Ok(None);
        };
        if !self.panel_transport.issued(context, frame.lane, frame.ticket) {
            return Ok(None);
        }
        // An envelope names a body uploaded under this ordinary credit; the token is spent
        // either way, and the body takes the same decode, lane and credit checks below.
        let upload = match crate::main_bulk::Envelope::decode(frame.payload()) {
            None => None,
            Some(envelope) => {
                let upload = (frame.lane == crate::main_panel_ingress::Lane::Ordinary)
                    .then(|| {
                        let now = std::time::Instant::now();
                        self.bulk.take_upload(context, frame.ticket, envelope, now)
                    })
                    .flatten();
                if upload.is_none() {
                    tracing::debug!(
                        operation = "bulk_envelope_rejected",
                        "Bulk envelope named no matching upload for its credit"
                    );
                    self.panel_transport.reject(frame.lane, frame.ticket);
                    return Ok(None);
                }
                upload
            }
        };
        let payload = upload.as_ref().map_or(frame.payload(), crate::main_bulk::Upload::text);
        let session = sugarsubstitute_contracts::panel::PanelSession::for_main(self.identity())
            .map_err(|cause| DesktopError::new("panel_session_identity", cause))?;
        let Some(message) = crate::main_panel_ingress::decode_payload(payload, &session) else {
            self.panel_transport.reject(frame.lane, frame.ticket);
            return Ok(None);
        };
        if message.lane() != frame.lane {
            self.panel_transport.reject(frame.lane, frame.ticket);
            return Ok(None);
        }
        let claim = match self.panel_transport.consume(
            context,
            frame.lane,
            frame.ticket,
            message.request_id(),
        )? {
            Some(claim) => claim,
            None => {
                tracing::debug!(operation="panel_ticket_rejected", request_id=?message.request_id(),
                    "Cancellation no longer owns the active ordinary request");
                self.panel_transport.reject(frame.lane, frame.ticket);
                return Ok(None);
            }
        };
        let lease = self.request()?.storage_lease().clone();
        let hosting = self.hosting();
        // A request decoded from an upload keeps the upload's storage; other messages are
        // bounded by their inline schema and release it here.
        let upload = upload.map(crate::main_bulk::Upload::into_claims).unwrap_or_default();
        Ok(Some(match message {
            crate::main_panel_ingress::ClientMessage::Panel(message) => Ingress::Panel(
                crate::PanelObservation::new(self.identity(), message, lease, claim, hosting),
            ),
            crate::main_panel_ingress::ClientMessage::Surface(message) => Ingress::Surface(
                crate::SurfaceObservation::new(self.identity(), message, lease, claim, hosting),
            ),
            crate::main_panel_ingress::ClientMessage::Memory(message) => Ingress::Memory(
                crate::MemoryObservation::new(self.identity(), message, lease, claim),
            ),
            crate::main_panel_ingress::ClientMessage::Updates(message, protocol) => {
                Ingress::Updates(crate::UpdatesObservation::new(
                    self.identity(),
                    message,
                    protocol,
                    lease,
                    claim,
                ))
            }
            crate::main_panel_ingress::ClientMessage::ReleaseNotes(message) => {
                Ingress::ReleaseNotes(crate::ReleaseNotesObservation::new(
                    self.identity(),
                    message,
                    lease,
                    claim,
                ))
            }
            crate::main_panel_ingress::ClientMessage::SessionNotice(message) => {
                Ingress::SessionNotice(crate::SessionNoticeObservation::new(
                    self.identity(),
                    message,
                    lease,
                    claim,
                ))
            }
            crate::main_panel_ingress::ClientMessage::Backend(message) => {
                Ingress::Backend { message, claim }
            }
            crate::main_panel_ingress::ClientMessage::UpdateReport(message) => {
                Ingress::UpdateReport { message, claim }
            }
            crate::main_panel_ingress::ClientMessage::FileChoice(message) => {
                Ingress::FileChoice { message, claim }
            }
            crate::main_panel_ingress::ClientMessage::CanvasRenderer(message) => {
                Ingress::CanvasRenderer(crate::CanvasRendererObservation::new(
                    self.identity(),
                    message,
                    lease,
                    claim,
                ))
            }
            crate::main_panel_ingress::ClientMessage::Native(request) => {
                Ingress::Native(crate::CanvasNativeObservation::new(
                    self.identity(),
                    request,
                    lease,
                    claim,
                    upload,
                    hosting,
                ))
            }
        }))
    }

    /// Publish after queue borrowing ends so native geometry getters cannot reenter a borrowed queue.
    /// A backend message is answered here and publishes only the retry it admits.
    pub(in crate::main_actor) fn publish_panel_ingress(
        &mut self,
        ingress: Ingress,
    ) -> Result<Option<DesktopStartupObservation>, DesktopError> {
        Ok(Some(match ingress {
            Ingress::Backend { message, claim } => return self.answer_backend_page(message, claim),
            Ingress::UpdateReport { message, claim } => {
                return self.answer_update_report_page(message, claim).map(|()| None);
            }
            Ingress::FileChoice { message, claim } => {
                return self.answer_file_choice_page(message, claim).map(|()| None);
            }
            Ingress::Panel(observation) => DesktopStartupObservation::PanelMessage(observation),
            Ingress::Memory(observation) => DesktopStartupObservation::MemoryMessage(observation),
            Ingress::Updates(observation) => DesktopStartupObservation::UpdatesMessage(observation),
            Ingress::ReleaseNotes(observation) => {
                DesktopStartupObservation::ReleaseNotesMessage(observation)
            }
            Ingress::CanvasRenderer(observation) => {
                DesktopStartupObservation::CanvasRendererMessage(observation)
            }
            Ingress::SessionNotice(observation) => {
                DesktopStartupObservation::SessionNoticeMessage(observation)
            }
            Ingress::Surface(observation) => {
                #[cfg(feature = "native-composition")]
                let mut observation = observation;
                #[cfg(feature = "native-composition")]
                if observation.hosting().presents_native_canvas()
                    && matches!(observation.message(), sugarsubstitute_contracts::canvas_surface::CanvasSurfaceMessage::Request(request)
                    if matches!(request.operation(), sugarsubstitute_contracts::canvas_surface::CanvasSurfaceOperation::Geometry(_)))
                {
                    match self.canvas_allocation() {
                        Ok(allocation) => observation.set_allocation(allocation),
                        Err(cause) => {
                            tracing::warn!(operation="canvas_geometry_observation", cause=%cause, "Native WebView allocation is unavailable")
                        }
                    }
                }
                DesktopStartupObservation::SurfaceMessage(observation)
            }
            Ingress::Native(observation) => {
                #[cfg(feature = "k1-native-qualification")]
                if matches!(
                    observation.request(),
                    sugarsubstitute_contracts::canvas_native::CanvasNativeRequest::Context(_)
                ) {
                    crate::qualification_trace::progress(
                        crate::qualification_trace::Progress::CanvasContextObserved,
                        self.identity(),
                    );
                }
                DesktopStartupObservation::CanvasNativeMessage(observation)
            }
        }))
    }
}
