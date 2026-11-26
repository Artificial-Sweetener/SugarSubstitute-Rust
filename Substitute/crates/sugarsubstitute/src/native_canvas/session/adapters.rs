// SPDX-License-Identifier: AGPL-3.0-or-later
// Copyright (C) 2026 Artificial Sweetener and contributors
//! List the graphics adapters this machine offers, for the setting that chooses the canvas's
//! device. Listing selects nothing: the session's own renderer was fixed when it was created.
use super::*;
use sugarsubstitute_image_gpu::AdapterCatalog;

/// The one adapter listing a session runs: whether it was asked for, its job, and its answer.
#[derive(Default)]
pub(super) struct Listing {
    requested: bool,
    job: Option<OwnedJob<Vec<AdapterDescriptor>, WorkError>>,
    found: Option<Vec<AdapterDescriptor>>,
}

impl Listing {
    /// Whether the discovery is running.
    pub(super) const fn in_flight(&self) -> bool {
        self.job.is_some()
    }

    /// Stop a running discovery; its terminal outcome is still consumed.
    pub(super) fn cancel(&self) {
        if let Some(job) = &self.job {
            job.cancel();
        }
    }
}

impl Session {
    /// The renderer this session asked for: the CPU, or the adapter its request names.
    #[cfg_attr(not(all(windows, feature = "native-composition")), allow(dead_code))]
    pub(crate) fn requested_renderer(&self) -> crate::native_canvas::gpu_policy::EmbeddedGpuPolicy {
        use crate::native_canvas::gpu_policy::{EmbeddedGpuPolicy, GpuRequest};
        match self.config.gpu {
            None => EmbeddedGpuPolicy::Cpu,
            Some(GpuRequest::Embedded(policy)) => policy,
            Some(GpuRequest::Required(key)) => EmbeddedGpuPolicy::Adapter(key),
        }
    }

    /// Ask for the adapter list. The discovery runs once, after the session's own device is
    /// settled, and its answer is kept for the session.
    #[cfg_attr(
        not(all(
            windows,
            any(feature = "native-composition", feature = "windows-native-host", test)
        )),
        allow(dead_code)
    )]
    pub(crate) fn request_adapters(&mut self) {
        self.listing.requested = true;
    }

    /// The adapters one discovery found, once it finished; empty when it failed.
    #[cfg_attr(
        not(all(
            windows,
            any(feature = "native-composition", feature = "windows-native-host", test)
        )),
        allow(dead_code)
    )]
    pub(crate) fn adapters(&self) -> Option<&[AdapterDescriptor]> {
        self.listing.found.as_deref()
    }

    /// Submit the one discovery when it is asked for and nothing else is creating a device.
    pub(super) fn discover_adapters(&mut self) -> Result<(), Box<dyn Error>> {
        if !self.listing.requested
            || self.listing.found.is_some()
            || self.listing.job.is_some()
            || self.device_job.is_some()
            || !self.renderer_settled()
            || self.closing
        {
            return Ok(());
        }
        let Some(runtime) = self.runtime.as_ref() else {
            return Ok(());
        };
        let spec = self.event_spec(
            Operation::Infrastructure,
            JobClass::IoOrdinary,
            2 * 1024 * 1024,
            None,
        )?;
        match runtime.client.submit_async(&runtime.scope, spec, move |context| async move {
            let catalog = AdapterCatalog::discover(&context).await?;
            let mut adapters = Vec::new();
            adapters.try_reserve_exact(catalog.adapters().len()).map_err(std::io::Error::other)?;
            adapters.extend(catalog.adapters().cloned());
            Ok(adapters)
        }) {
            Ok(job) => self.listing.job = Some(job),
            Err(cause) if activity::retryable(&cause) => {}
            Err(cause) => return Err(cause.into()),
        }
        Ok(())
    }

    /// Keep the finished list. A failed discovery leaves an empty one: the setting then offers
    /// software drawing alone, and the canvas is unaffected.
    pub(super) fn consume_adapters(&mut self) {
        let Some(outcome) = Self::take(&mut self.listing.job) else {
            return;
        };
        match Self::terminal(outcome) {
            Ok(adapters) => self.listing.found = Some(adapters),
            Err(cause) if self.closing => {
                tracing::debug!(operation = "canvas_adapter_listing_stopped", cause = %cause,
                    "Adapter listing retired during close");
            }
            Err(cause) => {
                tracing::warn!(operation = "canvas_adapter_listing", cause = %cause,
                    "Graphics adapters could not be listed; only software drawing is offered");
                self.listing.found = Some(Vec::new());
            }
        }
    }
}
