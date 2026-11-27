// SPDX-License-Identifier: AGPL-3.0-or-later
// Copyright (C) 2026 Artificial Sweetener and contributors
//! Start the main window's canvas session on the device decided from the stored preference and
//! the device its page states, and report what it draws with for the setting that chooses it.

use super::*;

/// What starts the canvas session once its renderer is decided.
#[cfg_attr(
    not(all(windows, any(feature = "native-composition", feature = "windows-native-host", test))),
    allow(dead_code)
)]
pub(super) struct Armed {
    client: ExecutionClient,
    locale: String,
    /// The stored preference's policy, used when the page states no device.
    stored: EmbeddedGpuPolicy,
}

impl EmbeddedCanvas {
    /// Prepare the start the revealed main window allows. A composition-hosted canvas waits for
    /// its page: the session's renderer is fixed when it is created, and the page states the
    /// person's device as its channel opens, before it first uses the canvas. Other hosts
    /// present CPU frames whatever is stated, so they start at once.
    pub(in crate::startup) fn arm(
        &mut self,
        client: ExecutionClient,
        locale: &str,
        stored: EmbeddedGpuPolicy,
    ) -> Result<(), Box<dyn Error>> {
        if self.session.is_some() || self.armed.is_some() {
            return Ok(());
        }
        if cfg!(all(windows, feature = "native-composition")) {
            if self.cutoff.is_some() {
                return Err("Application canvas has closed admission".into());
            }
            self.armed = Some(Armed { client, locale: locale.to_owned(), stored });
            // A page that stated its device before the window was revealed is not asked again.
            return if self.stated.is_some() { self.start_armed() } else { Ok(()) };
        }
        self.start(client, locale, stored)
    }

    /// Whether the main window has been revealed to this canvas. The desktop delivers nothing
    /// to a page before then, so the canvas's device state is owed to the page from here on.
    #[cfg(all(windows, any(feature = "windows-native-host", test)))]
    pub(in crate::startup) const fn revealed(&self) -> bool {
        self.armed.is_some() || self.session.is_some()
    }

    /// Hear the device the page's setting states; none leaves the stored preference. It decides
    /// the renderer of a canvas that has not started and starts it. A canvas already started
    /// keeps its renderer: the page states its device again at the next launch.
    #[cfg(all(windows, any(feature = "windows-native-host", test)))]
    pub(in crate::startup) fn prefer_renderer(
        &mut self,
        stated: Option<EmbeddedGpuPolicy>,
    ) -> Result<(), Box<dyn Error>> {
        if self.session.is_none() {
            self.stated = stated;
        }
        self.start_armed()
    }

    /// Start an armed canvas with the stated device, or the stored preference when none was
    /// stated. A closing application starts nothing.
    #[cfg_attr(
        not(all(
            windows,
            any(feature = "native-composition", feature = "windows-native-host", test)
        )),
        allow(dead_code)
    )]
    pub(super) fn start_armed(&mut self) -> Result<(), Box<dyn Error>> {
        let Some(armed) = self.armed.take() else {
            return Ok(());
        };
        if self.cutoff.is_some() {
            return Ok(());
        }
        self.start(armed.client, &armed.locale, self.stated.unwrap_or(armed.stored))?;
        if self.adapters_requested
            && let Some(session) = &mut self.session
        {
            session.request_adapters();
        }
        Ok(())
    }

    /// List the machine's adapters for the device setting, now or once the session exists.
    #[cfg(all(windows, any(feature = "windows-native-host", test)))]
    pub(in crate::startup) fn request_adapters(&mut self) {
        self.adapters_requested = true;
        if let Some(session) = &mut self.session {
            session.request_adapters();
        }
    }

    /// What the canvas draws with and could draw with. It is known at once, so a page that
    /// waits for it before using the canvas is never kept: before the session exists it is the
    /// device the session will start with, and the adapters join once they are listed. Until
    /// then the device in use is offered under its own value, so it is never missing.
    #[cfg(all(windows, any(feature = "windows-native-host", test)))]
    pub(in crate::startup) fn renderer_status(
        &self,
    ) -> crate::startup::canvas_renderer::RendererStatus {
        let fallback = self.session.as_ref().and_then(Session::gpu_fallback);
        let active = match &self.session {
            Some(_) if fallback.is_some() => EmbeddedGpuPolicy::Cpu,
            Some(session) => session.requested_renderer(),
            None => {
                self.stated.or(self.armed.as_ref().map(|armed| armed.stored)).unwrap_or_default()
            }
        };
        let mut adapters: Vec<(String, String)> = Vec::new();
        // Only an adapter the composition can share textures with can present canvas frames.
        for adapter in self
            .session
            .as_ref()
            .and_then(Session::adapters)
            .unwrap_or_default()
            .iter()
            .filter(|adapter| adapter.compatible && (adapter.shared_textures || !cfg!(windows)))
        {
            let key = adapter.key().to_string();
            if !adapters.iter().any(|(known, _)| *known == key) {
                adapters.push((key, adapter.name.clone()));
            }
        }
        if let EmbeddedGpuPolicy::Adapter(key) = active
            && !adapters.iter().any(|(known, _)| *known == key.to_string())
        {
            adapters.push((key.to_string(), String::new()));
        }
        crate::startup::canvas_renderer::RendererStatus {
            active: active.value(),
            fallback: fallback.unwrap_or(""),
            adapters,
        }
    }

    /// Start once on the application's existing executor; a reload retains the same session.
    /// The renderer policy is fixed for the session; an unavailable GPU presents CPU frames.
    pub(in crate::startup) fn start(
        &mut self,
        client: ExecutionClient,
        locale: &str,
        gpu: EmbeddedGpuPolicy,
    ) -> Result<(), Box<dyn Error>> {
        if self.cutoff.is_some() {
            return Err("Application canvas has closed admission".into());
        }
        if self.session.is_some() {
            return Ok(());
        }
        // Only the composition can present GPU frames; other hosts keep CPU presentation.
        #[cfg(all(windows, feature = "native-composition"))]
        let gpu = gpu.request();
        #[cfg(not(all(windows, feature = "native-composition")))]
        let gpu = {
            let _ = gpu;
            None
        };
        let config = Config {
            gpu,
            capture: false,
            verify_native: false,
            cache: sugarsubstitute_configuration::layout::InstallationLayout::for_image_directory(
                &self.anchor,
            )
            .user(),
            initial: InitialSource::AwaitHost,
            locale: locale.to_owned(),
            extent: Extent::new(1, 1)?,
            maximum_extent: self.funding.maximum_extent,
            retained_document_bytes: self.funding.retained_document_bytes,
            early_publication: self.early_publication,
        };
        let mut session =
            Session::new(config, self.health.clone(), self.clock.clone(), self.jobs.clone())?;
        #[cfg(all(windows, feature = "native-composition"))]
        session.attach_composition_surface()?;
        #[cfg(not(all(windows, feature = "native-composition")))]
        session.attach_cpu_surface()?;
        session.input(Input::Drawable(false))?;
        #[cfg(feature = "native-composition")]
        if let Some(limit) = self.retained_limit {
            session.set_retained_limit(limit);
        }
        #[cfg(feature = "native-composition")]
        if let Some(hertz) = self.display {
            session.input(Input::DisplayRefresh(hertz))?;
        }
        #[cfg(feature = "native-composition")]
        {
            let directory = self.input_directory.clone().unwrap_or_else(|| {
                sugarsubstitute_configuration::layout::InstallationLayout::for_image_directory(
                    &self.anchor,
                )
                .user()
                .join(INPUT_DOCUMENTS)
            });

            self.surface.retained_bases =
                Some(crate::input_documents::bases::RetainedBases::new(&directory));
            session.persist_inputs(
                crate::input_documents::InputDocumentStore::new(directory)?,
                self.input_plan.clone(),
            );
        }
        self.session = Some(session);
        let runtime = Runtime::shared(client, self.scope)?;
        self.session.as_mut().ok_or("Application canvas disappeared")?.start_runtime(runtime)
    }
}
