// SPDX-License-Identifier: AGPL-3.0-or-later
// Copyright (C) 2026 Artificial Sweetener and contributors
//! Install the authenticated native release beside an existing Python installation.
use super::*;
use std::{
    num::NonZeroUsize,
    time::{Duration, Instant},
};
use sugarsubstitute_application::setup_flow::{Page, PathField, RuntimeMode};
use sugarsubstitute_contracts::execution::CompletionWake;
use sugarsubstitute_desktop::{HeadlessLifetime, HeadlessStep, StartupPreparationStep};

/// Values selected by the final Python release's existing installation repositories.
#[derive(Default)]
pub(in crate::setup) struct Locations {
    pub(in crate::setup) preferences:
        Option<sugarsubstitute_configuration::initial::PythonPreferences>,
    pub(in crate::setup) root: Option<PathBuf>,
    pub(in crate::setup) comfy: Option<PathBuf>,
    pub(in crate::setup) python: Option<PathBuf>,
    pub(in crate::setup) models: Option<PathBuf>,
    pub(in crate::setup) outputs: Option<PathBuf>,
}

pub(in crate::setup) fn run(
    bundle: PathBuf,
    workspace: PathBuf,
    distribution: &'static [u8],
    paths: Locations,
) -> Result<()> {
    let required = |path: Option<PathBuf>| -> Result<String> {
        let path = path
            .filter(|path| path.is_absolute())
            .ok_or("Python handoff requires absolute installation paths")?;
        events::path_text(path)
    };
    let root = required(paths.root)?;
    let mut install = Install {
        navigation: navigation::Navigation::new(root)?,
        controller: Controller::new(bundle, workspace, distribution),
        comfy: required(paths.comfy)?,
        interpreter: paths.python.map(|p| required(Some(p))).transpose()?,
        models: required(paths.models)?,
        outputs: required(paths.outputs)?,
        started: Instant::now(),
        complete: false,
    };
    install.controller.python_preferences = paths.preferences;
    sugarsubstitute_desktop::run_headless(&mut install)?;
    if !install.complete {
        return Err("Python handoff installer stopped before completing installation".into());
    }
    Ok(())
}

struct Install {
    navigation: navigation::Navigation,
    controller: Controller,
    comfy: String,
    interpreter: Option<String>,
    models: String,
    outputs: String,
    started: Instant,
    complete: bool,
}

impl HeadlessLifetime for Install {
    fn start(&mut self, wake: Arc<dyn CompletionWake>) -> Result<()> {
        self.controller.start(wake)
    }
    fn prepare_native_runtime(&mut self, _: NonZeroUsize) -> Result<StartupPreparationStep> {
        Ok(StartupPreparationStep::Ready)
    }
    fn activity(&mut self, _: NonZeroUsize) -> Result<HeadlessStep> {
        let now = self.started.elapsed();
        let events = self.controller.advance_events()?.events;
        self.navigation.advance(&mut self.controller, events, now)?;
        let flow = &mut self.navigation.flow;
        if let Some(failure) = flow.failure() {
            return Err(format!("Python handoff installation failed: {failure:?}").into());
        }
        if self.controller.unavailable {
            return Err("Python handoff installer unavailable".into());
        }
        if flow.busy() || self.controller.bundle.is_none() {
            return Ok(HeadlessStep::Active);
        }
        match flow.page() {
            Page::Runtime => flow.set_mode(RuntimeMode::Attached)?,
            Page::Configuration => {
                flow.set_path(PathField::Comfy, self.comfy.clone())?;
                if let Some(python) = &self.interpreter {
                    flow.set_path(PathField::Python, python.clone())?;
                }
            }
            Page::Folders => {
                flow.set_path(PathField::Models, self.models.clone())?;
                flow.set_path(PathField::Outputs, self.outputs.clone())?;
            }
            Page::Complete => {
                self.complete = self.controller.installed.is_some();
                return Ok(HeadlessStep::Shutdown);
            }
            Page::Progress => return Ok(HeadlessStep::Active),
            Page::Language | Page::Location | Page::Maintenance => {}
        }
        if let Some(request) = flow.primary(now)? {
            self.navigation.submit(&mut self.controller, request)?;
        }
        Ok(HeadlessStep::Active)
    }
    fn next_deadline(&self) -> Option<Instant> {
        Some(Instant::now() + Duration::from_millis(50))
    }
    fn request_shutdown(&mut self) -> Result<()> {
        self.controller.close()
    }
    fn poll_shutdown(&mut self) -> Result<bool> {
        self.controller.settled()
    }
    fn finish_shutdown(&mut self) -> Result<()> {
        self.controller.finish()
    }
}
