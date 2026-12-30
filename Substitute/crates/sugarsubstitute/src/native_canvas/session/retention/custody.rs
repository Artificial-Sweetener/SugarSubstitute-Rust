// SPDX-License-Identifier: AGPL-3.0-or-later
// Copyright (C) 2026 Artificial Sweetener and contributors
//! Enumerate off-screen owners for lookup, physical accounting and pressure.
use super::*;
use std::collections::HashSet;

#[derive(Clone, Copy, PartialEq, Eq)]
pub(in crate::native_canvas::session) enum Holder {
    Output,
    Surface,
    Covered,
    Rollback,
}

#[derive(Default)]
struct Charge {
    cpu: HashSet<*const CpuSurface>,
    gpu: Vec<FrameStamp>,
    bytes: u64,
    video: u64,
}

impl Charge {
    fn include(&mut self, document: &document::DocumentState) {
        for surface in [&document.front, &document.fallback_front, &document.navigation_front]
            .into_iter()
            .flatten()
        {
            if self.cpu.insert(Arc::as_ptr(surface)) {
                self.bytes = self.bytes.saturating_add(surface.extent().pixels().saturating_mul(4));
            }
        }
        for surface in
            [&document.gpu_front, &document.fallback_gpu_front, &document.navigation_gpu_front]
                .into_iter()
                .flatten()
        {
            // A cloned GPU surface shares one immutable completed frame. A declaration
            // without a completed frame has no allocation yet.
            if let Some(stamp) = surface.current()
                && !self.gpu.contains(&stamp)
            {
                self.gpu.push(stamp);
                let size = surface.extent().pixels().saturating_mul(4);
                self.video = self.video.saturating_add(size);
                self.bytes = self.bytes.saturating_add(size);
            }
        }
        if let Some(projection) = &document.cpu_projection {
            self.bytes = self
                .bytes
                .saturating_add(projection.view().target().surface().pixels().saturating_mul(4));
        }
        for spare in document.display_buffers.iter().flatten() {
            self.bytes = self.bytes.saturating_add(spare.extent().pixels().saturating_mul(4));
        }
    }
}

impl Session {
    pub(in crate::native_canvas::session) fn parked_documents(
        &self,
    ) -> impl Iterator<Item = (Holder, &document::DocumentState)> {
        self.inputs
            .parked()
            .map(|doc| (Holder::Surface, doc))
            .chain(self.covered_final().map(|doc| (Holder::Covered, doc)))
            .chain(self.rollback_document().map(|doc| (Holder::Rollback, doc)))
            .chain(self.retained.entries.iter().map(|entry| (Holder::Output, &*entry.document)))
    }

    pub(in crate::native_canvas::session) fn parked_source(
        &self,
        key: &RetentionKey,
    ) -> Option<&document::DocumentState> {
        self.parked_documents().find_map(|(holder, doc)| {
            (holder != Holder::Rollback
                && doc.input.is_none()
                && doc.retention.as_ref() == Some(key)
                && (holder != Holder::Surface || self.input_shown()))
            .then_some(doc)
        })
    }

    fn charge(&self) -> Charge {
        let mut total = Charge::default();
        for (_, doc) in self.parked_documents() {
            total.include(doc);
        }
        total
    }

    /// Unique retained allocations, including pinned predecessor projections.
    pub(crate) fn retained_bytes(&self) -> u64 {
        self.charge().bytes
    }
    pub(in crate::native_canvas::session) fn parked_video_bytes(&self) -> u64 {
        self.charge().video
    }

    /// Rollback is pinned until commit. Recoverable input and covered-final documents keep
    /// their authored state and source, even when pressure removes all prepared pixels.
    pub(in crate::native_canvas::session) fn shed_parked(&mut self, limit: u64, video: bool) {
        let mut excess = if video { self.parked_video_bytes() } else { self.retained_bytes() }
            .saturating_sub(limit);
        if excess == 0 {
            return;
        }
        let before = if video { self.retained.gpu_bytes() } else { self.retained.bytes() };
        let target = before.saturating_sub(excess);
        let awaited = self.pending_restore.as_ref().map(|(key, _)| key);
        if video {
            self.retained.shed_gpu(target, awaited);
        } else {
            self.retained.shed(target, awaited);
        }
        for detail in [true, false] {
            let used = if video { self.parked_video_bytes() } else { self.retained_bytes() };
            excess = used.saturating_sub(limit);
            if excess == 0 {
                return;
            }
            let retiring = &mut self.retained.retiring;
            let documents = self.inputs.parked_documents_mut().chain(self.preview.covered_mut());
            for doc in documents {
                let size = |doc: &document::DocumentState| {
                    if video { doc.retained_gpu_bytes() } else { doc.retained_bytes() }
                };
                let prior = size(doc);
                if prior == 0 {
                    continue;
                }
                doc.release_backings(detail, video, retiring);
                excess = excess.saturating_sub(prior.saturating_sub(size(doc)));
                if excess == 0 {
                    break;
                }
            }
        }
    }
}

impl document::DocumentState {
    pub(in crate::native_canvas::session) fn retained_bytes(&self) -> u64 {
        let mut total = Charge::default();
        total.include(self);
        total.bytes
    }
    pub(in crate::native_canvas::session) fn retained_gpu_bytes(&self) -> u64 {
        let mut total = Charge::default();
        total.include(self);
        total.video
    }

    fn release_backings(&mut self, detail: bool, video: bool, retiring: &mut Retiring) {
        if !video || self.gpu_front.is_some() {
            if !video {
                retiring.surfaces.extend(self.front.take());
            }
            retiring.gpu_surfaces.extend(self.gpu_front.take());
            if self.front.is_none() {
                self.presented = None;
            }
        }
        if detail {
            return;
        }
        retiring.gpu_surfaces.extend(self.fallback_gpu_front.take());
        retiring.gpu_surfaces.extend(self.navigation_gpu_front.take());
        if !video {
            retiring.surfaces.extend(self.fallback_front.take());
            retiring.surfaces.extend(self.navigation_front.take());
            if let Some(projection) = self.cpu_projection.take() {
                retiring.buffers.push(projection.into_buffer());
            }
            retiring.buffers.extend(self.display_buffers.iter_mut().filter_map(Option::take));
            self.display_buffer_extent = None;
            self.projection_base = None;
            self.display_evidence = None;
            self.native_presented = None;
        }
        if self.fallback_front.is_none() {
            self.fallback_presented = None;
        }
        if self.navigation_front.is_none() {
            self.navigation_presented = None;
        }
        if self.presented.is_none()
            && self.fallback_presented.is_none()
            && self.navigation_presented.is_none()
        {
            self.presented_documents = [None, None, None];
        }
    }
}
