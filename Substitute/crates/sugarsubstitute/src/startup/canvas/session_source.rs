// SPDX-License-Identifier: AGPL-3.0-or-later
// Copyright (C) 2026 Artificial Sweetener and contributors
//! Acquire host-owned retained finals through the existing native image/cache lifetime.
mod original;
use crate::native_canvas::session::{
    OverviewOriginals, OverviewSelection, SelectedOriginals, acquisition::SourceAcquirer,
};
use original::Original;
use sugarsubstitute_comfy::output_media::{LiveOriginals, OutputIdentity};
use sugarsubstitute_contracts::canvas_surface::{CanvasSurfaceOperation, CanvasSurfaceRequest};

use std::{
    io,
    path::PathBuf,
    sync::{
        Arc,
        atomic::{AtomicBool, Ordering},
    },
};
use sugarsubstitute_comfy::output_media::{ComfyViewTarget, OutputArtifactIdentity};
use sugarsubstitute_contracts::{
    desktop_session::wire::SessionAsset,
    execution::{JobContext, MemoryClaim, MemoryLease},
};
use sugarsubstitute_supervision::cache::RuntimeCache;

/// Exact root-verified originals in the same order as one current native request. The root
/// matches output UUID, descriptor and the independently adopted runtime/generation first.
pub(in crate::startup) enum OriginalSpec {
    /// Known original whose current runtime has no native acquisition admission.
    Unavailable,
    Retained {
        path: PathBuf,
        asset: SessionAsset,
    },
    Backend {
        occurrence: String,
        backend: super::super::CanvasBackend,
        target: ComfyViewTarget,
        expected: Option<OutputArtifactIdentity>,
    },
}
/// Inert request-scoped adapter data. It grants no path selection from canvas messages.
pub(in crate::startup) struct SessionSource {
    originals: Vec<OriginalSpec>,
    memory: Option<Arc<MemoryClaim>>,
}
impl SessionSource {
    pub(in crate::startup) fn new(originals: Vec<OriginalSpec>, memory: MemoryClaim) -> Self {
        Self { originals, memory: Some(Arc::new(memory)) }
    }
    /// Keep a bounded selection's correlation charged after its request is answered.
    pub(super) fn correlation_memory(&self) -> Option<Arc<MemoryClaim>> {
        self.memory.clone()
    }
    /// An explicit refusal also fences retained pixels before any acquisition is attempted.
    pub(super) fn unavailable(&self) -> bool {
        self.originals.iter().any(|original| matches!(original, OriginalSpec::Unavailable))
    }
    /// Bind an unarchived selection to output occurrences on this grant.
    pub(super) fn live(
        backend: super::super::CanvasBackend,
        request: &CanvasSurfaceRequest,
    ) -> Option<Self> {
        let originals = outputs(request)
            .map(|(id, file)| {
                Some(OriginalSpec::Backend {
                    backend,
                    target: ComfyViewTarget::new(file).ok()?,
                    occurrence: id.to_owned(),
                    expected: None,
                })
            })
            .collect::<Option<Vec<_>>>()?;
        (!originals.is_empty()).then_some(Self { originals, memory: None })
    }
    /// Input descriptors without output IDs must fetch current bytes on a miss.
    pub(super) fn files(
        backend: super::super::CanvasBackend,
        target: ComfyViewTarget,
        compared: Option<ComfyViewTarget>,
    ) -> Self {
        let originals = std::iter::once(target)
            .chain(compared)
            .map(|target| OriginalSpec::Backend {
                backend,
                target,
                occurrence: String::new(),
                expected: None,
            })
            .collect();
        Self { originals, memory: None }
    }
    pub(super) fn live_key(&self) -> Option<crate::native_canvas::session::RetentionKey> {
        let [original] = self.originals.as_slice() else { return None };
        original
            .live_identity()
            .map(|identity| crate::native_canvas::session::RetentionKey::new(identity.key()))
    }
    /// Expected original hashes already admitted by the root's current receipt classifier.
    pub(super) fn original_hashes(&self) -> Option<Vec<[u8; 32]>> {
        self.originals.iter().map(|spec| Some(*spec.artifact()?.digest())).collect()
    }
    pub(super) fn retention_key(&self) -> Option<crate::native_canvas::session::RetentionKey> {
        if self.originals.is_empty() || self.originals.len() > 2 {
            return None;
        }
        let mut key = String::new();
        for spec in &self.originals {
            key.push_str(OutputIdentity::verified(spec.artifact()?).key());
        }
        Some(crate::native_canvas::session::RetentionKey::new(&key))
    }
    pub(super) fn single(self, live: &LiveOriginals) -> io::Result<Arc<dyn SourceAcquirer>> {
        if self.originals.is_empty() || self.originals.len() > 2 {
            return Err(io::ErrorKind::InvalidData.into());
        }
        self.acquire(None, live)
    }
    pub(super) fn overview(
        self,
        selection: OverviewSelection<ComfyViewTarget>,
        live: &LiveOriginals,
    ) -> io::Result<Arc<dyn SourceAcquirer>> {
        if self.originals.len() != selection.cells.len() + 1 {
            return Err(io::ErrorKind::InvalidData.into());
        }
        let geometry = Geometry {
            extent: selection.extent,
            primary: selection.primary.1,
            cells: selection.cells.into_iter().map(|(_, rect)| rect).collect(),
        };
        self.acquire(Some(geometry), live)
    }
    fn acquire(
        self,
        overview: Option<Geometry>,
        live: &LiveOriginals,
    ) -> io::Result<Arc<dyn SourceAcquirer>> {
        let mut unique = std::collections::BTreeMap::new();
        let mut originals = Vec::new();
        let mut order = Vec::new();
        for spec in self.originals {
            let index = spec
                .reuse_key()
                .map_or(originals.len(), |key| *unique.entry(key).or_insert(originals.len()));
            order.push(index);
            if index == originals.len() {
                originals.push(Original::new(spec, live)?);
            }
        }
        Ok(Arc::new(Acquisition {
            originals,
            order,
            overview,
            cancelled: AtomicBool::new(false),
            _memory: self.memory,
        }))
    }
}
impl OriginalSpec {
    fn artifact(&self) -> Option<OutputArtifactIdentity> {
        match self {
            Self::Retained { asset, .. } => {
                OutputArtifactIdentity::new(&asset.digest, asset.bytes).ok()
            }
            Self::Backend { expected, .. } => *expected,
            Self::Unavailable => None,
        }
    }
    fn live_identity(&self) -> Option<OutputIdentity> {
        let Self::Backend { backend, target, occurrence, expected: None } = self else {
            return None;
        };
        (!occurrence.is_empty())
            .then(|| OutputIdentity::live(backend.origin, backend.peer, target, occurrence))
    }
    fn reuse_key(&self) -> Option<(String, &'static str)> {
        let format = match self {
            Self::Retained { asset, .. } => {
                sugarsubstitute_comfy::output_media::ComfyOutputFormat::from_filename(&format!(
                    "original.{}",
                    asset.extension
                ))?
            }
            Self::Backend { target, .. } => target.format(),
            Self::Unavailable => return None,
        };
        let key = self.artifact().map(OutputIdentity::verified).or_else(|| self.live_identity())?;
        Some((key.key().to_owned(), format.content_type()))
    }
}
struct Geometry {
    extent: sugarsubstitute_image_ops::Extent,
    primary: [f64; 4],
    cells: Vec<[f64; 4]>,
}
struct Acquisition {
    originals: Vec<Original>,
    order: Vec<usize>,
    overview: Option<Geometry>,
    cancelled: AtomicBool,
    _memory: Option<Arc<MemoryClaim>>,
}
/// Issue at most one worker-width wave at a time. Return in request order even if workers finish out of order.
pub(super) fn acquire_cells<T: Send>(
    count: usize,
    cancelled: &AtomicBool,
    context: &JobContext,
    fetch: impl Fn(usize) -> io::Result<T> + Sync,
) -> io::Result<Vec<T>> {
    let controls = || -> io::Result<()> {
        if cancelled.load(Ordering::Acquire) || context.cancellation_requested() {
            return Err(io::ErrorKind::Interrupted.into());
        }
        if context.deadline().is_none_or(|until| context.now() >= until) {
            return Err(io::ErrorKind::TimedOut.into());
        }
        Ok(())
    };
    controls()?;
    let mut slots: Vec<_> = (0..count).map(|_| None).collect();
    for (wave, slots) in slots.chunks_mut(CELL_WIDTH).enumerate() {
        context.try_for_each_chunk_mut(slots, 1, |offset, slot| {
            controls()?;
            slot[0] = Some(fetch(wave * CELL_WIDTH + offset)?);
            controls()
        })?;
    }
    controls()?;
    slots.into_iter().map(|slot| slot.ok_or_else(|| io::ErrorKind::InvalidData.into())).collect()
}
// Admit one transfer workspace per concurrent cell. Never dispatch the next wave after cancellation.
const CELL_WIDTH: usize = 3;
impl SourceAcquirer for Acquisition {
    fn reservation_bytes(&self) -> u64 {
        sugarsubstitute_comfy::output_media::OUTPUT_TRANSFER_BYTES
            * self.originals.len().min(CELL_WIDTH) as u64
    }
    fn acquire(
        &self,
        cache: RuntimeCache,
        resident: &MemoryLease,
        context: &JobContext,
    ) -> io::Result<SelectedOriginals> {
        let slots = acquire_cells(self.originals.len(), &self.cancelled, context, |index| {
            self.originals[index].fetch(cache.clone(), resident, context)
        })?;
        let mut sources = self
            .order
            .iter()
            .map(|index| slots.get(*index).cloned().ok_or(io::ErrorKind::InvalidData))
            .collect::<Result<Vec<_>, _>>()?
            .into_iter();
        let primary = sources.next().ok_or(io::ErrorKind::InvalidData)?;
        match &self.overview {
            Some(geometry) => Ok(SelectedOriginals {
                primary,
                compared: None,
                overview: Some(OverviewOriginals {
                    extent: geometry.extent,
                    primary_cell: geometry.primary,
                    cells: sources.zip(geometry.cells.iter().copied()).collect(),
                }),
            }),
            None => Ok(SelectedOriginals { primary, compared: sources.next(), overview: None }),
        }
    }
    fn cancel(&self) {
        self.cancelled.store(true, Ordering::Release);
    }
    fn retire(&self, context: &JobContext) -> io::Result<()> {
        let mut outcome = Ok(());
        for original in &self.originals {
            let retired = original.retire(context);
            outcome = outcome.and(retired);
        }
        outcome
    }
    fn settled(&self) -> bool {
        self.originals.iter().all(Original::settled)
    }
}

pub(in crate::startup) fn outputs(
    request: &CanvasSurfaceRequest,
) -> impl Iterator<Item = (&str, &sugarsubstitute_contracts::canvas_surface::CanvasFileReference)> {
    let (primary, compared, overview) = match request.operation() {
        CanvasSurfaceOperation::Select { item_id, file, comparison, .. } => (
            Some((item_id.as_str(), file)),
            comparison.as_ref().map(|compared| (compared.item_id.as_str(), &compared.file)),
            None,
        ),
        CanvasSurfaceOperation::Overview(cells) => (None, None, Some(cells.as_slice())),
        _ => (None, None, None),
    };
    primary
        .into_iter()
        .chain(compared)
        .chain(overview.into_iter().flatten().map(|cell| (cell.item_id.as_str(), &cell.file)))
}
