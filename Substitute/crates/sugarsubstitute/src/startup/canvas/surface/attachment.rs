// SPDX-License-Identifier: AGPL-3.0-or-later
// Copyright (C) 2026 Artificial Sweetener and contributors
//! Preserve the committed binding while an exact-address candidate prepares or rolls back.

use super::*;

impl NativeSurface {
    /// Whether the request's attachment still has a surface here, as the one being presented or
    /// staged, or as the one a staged candidate would roll back to.
    pub(super) fn holds(&self, identity: MainIdentity, request: &CanvasSurfaceRequest) -> bool {
        [&self.binding, &self.retained]
            .into_iter()
            .flatten()
            .any(|binding| binding.identity == identity && binding.address == *request.address())
    }

    /// Admit an ordered mutation for the exact current attachment. An operation that cannot run
    /// on that attachment does not advance its revision.
    pub(super) fn admit_attachment(
        &mut self,
        identity: MainIdentity,
        request: &CanvasSurfaceRequest,
        available: impl FnOnce(&Binding) -> bool,
    ) -> Result<(), CanvasSurfaceReplyStatus> {
        let binding = self.binding.as_mut().ok_or(CanvasSurfaceReplyStatus::Stale)?;
        if binding.identity != identity
            || binding.address != *request.address()
            || request.revision() <= binding.revision
        {
            return Err(CanvasSurfaceReplyStatus::Stale);
        }
        if !available(binding) {
            return Err(CanvasSurfaceReplyStatus::Unavailable);
        }
        binding.revision = request.revision();
        Ok(())
    }

    /// Admit a single candidate without destroying the preceding native presentation.
    pub(super) fn prepare(
        &mut self,
        identity: MainIdentity,
        request: Box<CanvasSurfaceRequest>,
        claim: MemoryClaim,
        session: &mut Session,
    ) -> Result<(), Box<dyn Error>> {
        if self.binding.as_ref().is_some_and(|binding| {
            binding.identity == identity && binding.address == *request.address()
        }) {
            return self.reply(identity, &request, CanvasSurfaceReplyStatus::Stale, claim);
        }
        // Another candidate is still staging: this one is early, not unavailable.
        if self.prepare_blocked() {
            return self.defer_prepare(identity, request, claim);
        }
        self.fence_previews(session)?;
        session.input(Input::Drawable(false))?;
        self.retained = self.binding.take();
        self.binding = Some(Binding {
            document: None,
            identity,
            backend: self.backend,
            address: request.address().clone(),
            revision: request.revision(),
            placement: None,
            allocation: None,
            backdrops: Vec::new(),
            backdrop_generation: 0,
            rejected_frames: 0,
            occlusions: Vec::new(),
            modal: false,
            selected: false,
            selection_revision: 0,
            source_intent_revision: None,
            presented_selection_revision: 0,
            presented_viewport: None,
            overview: false,
            presented_overview: false,
            drag_name: None,
            committed: false,
            presented: None,
            presented_input: false,
            offered: None,
        });
        self.hold(identity, request, claim, PendingKind::Prepare);
        self.poll_attachment(session)?;
        Ok(())
    }

    /// Release a candidate through observed rollback, or withdraw the committed attachment.
    pub(super) fn release(
        &mut self,
        identity: MainIdentity,
        request: Box<CanvasSurfaceRequest>,
        claim: MemoryClaim,
        session: &mut Session,
    ) -> Result<(), Box<dyn Error>> {
        self.fence_previews(session)?;
        if let Some(token) = self.binding.as_ref().and_then(|binding| binding.document) {
            session.restore_document(token)?;
            self.restoring = true;
            self.hold(identity, request, claim, PendingKind::Restore);
            return Ok(());
        }
        self.binding = None;
        session.set_backdrops(Vec::new())?;
        session.revoke_acquirer()?;
        session.revoke_presentation()?;
        session.forget_retained();
        self.reply(identity, &request, CanvasSurfaceReplyStatus::Applied, claim)
    }

    /// Resolve preparation/restoration only after the session transferred complete custody.
    pub(super) fn poll_attachment(
        &mut self,
        session: &mut Session,
    ) -> Result<bool, Box<dyn Error>> {
        if self.restoring {
            let token = self
                .binding
                .as_ref()
                .and_then(|binding| binding.document)
                .ok_or("Restoring canvas document identity disappeared")?;
            if session.document_transaction_pending(token) {
                return Ok(true);
            }
            self.binding = self.retained.take();
            self.restoring = false;
            self.resume_document(session)?;
            if let Some(pending) = self.pending.take() {
                self.reply(
                    pending.identity,
                    &pending.request,
                    CanvasSurfaceReplyStatus::Applied,
                    pending.claim,
                )?;
            }
            return Ok(true);
        }
        if !self
            .pending
            .as_ref()
            .is_some_and(|pending| matches!(pending.kind, PendingKind::Prepare))
        {
            return Ok(false);
        }
        if let Some(token) = session.prepare_document()? {
            self.binding.as_mut().ok_or("Preparing canvas binding disappeared")?.document =
                Some(token);
            let pending = self.pending.take().ok_or("Canvas preparation disappeared")?;
            self.reply(
                pending.identity,
                &pending.request,
                CanvasSurfaceReplyStatus::Ready,
                pending.claim,
            )?;
        }
        Ok(true)
    }

    /// Resume presentation only when the preceding binding remains committed and visible.
    pub(super) fn resume_document(&mut self, session: &mut Session) -> Result<(), Box<dyn Error>> {
        if let Some(binding) = self.binding.as_mut() {
            binding.backdrop_generation = session.set_backdrops(binding.backdrops.clone())?;
        }
        session.input(Input::Drawable(
            self.binding
                .as_ref()
                .is_some_and(|binding| binding.committed && binding.placement.is_some()),
        ))
    }

    /// Revoke all presentation authority while the session retains native cleanup custody.
    pub(super) fn discard_attachment(
        &mut self,
        session: Option<&mut Session>,
    ) -> Result<(), Box<dyn Error>> {
        if let Some(session) = session {
            self.fence_previews(session)?;
            if let Some(token) = self.binding.as_ref().and_then(|binding| binding.document) {
                session.restore_document(token)?;
            } else {
                session.cancel_document_preparation();
            }
            session.revoke_acquirer()?;
            session.revoke_presentation()?;
            session.forget_retained();
        }
        self.binding = None;
        self.retained = None;
        self.restoring = false;
        Ok(())
    }
}
