// SPDX-License-Identifier: AGPL-3.0-or-later
// Copyright (C) 2026 Artificial Sweetener and contributors
//! Stable installed entry point; the selected application owns the only visible startup window.
//!
//! Run from the installation root with no arguments, this is the stable entry: it starts the
//! launch engine the launch pointer names and exits. Run from a generation folder with the
//! engine argument, it is that generation's launch engine and owns the rest of startup.
mod lifetime;
mod root;
#[cfg(test)]
mod test_support;
use std::{
    error::Error,
    ffi::OsString,
    path::{Path, PathBuf},
    process::ExitCode,
};

/// Run a newer accepted updater as the launch engine once, authenticating its own image first.
/// Called on the native main thread under the updater entry's diagnostics lifetime.
pub(crate) fn run_update_engine(
    installation: PathBuf,
    executable: PathBuf,
    repository: [u8; 32],
) -> Result<(), Box<dyn Error>> {
    sugarsubstitute_desktop::run_headless(&mut lifetime::Launcher::update_engine(
        installation,
        executable,
        repository,
    ))?;
    Ok(())
}

/// Run beside the installation record without acquiring the application run lock.
/// Must be called once on the native main thread. Selected application startup is independent
/// after creation; this process retires its own worker scopes and inherited-handle duplicates.
pub fn run(
    engine: std::io::Result<Option<sugarsubstitute_supervision::application_launch::EngineLaunch>>,
) -> ExitCode {
    crate::panic_record::install();
    crate::installation_alias::adopt_running();
    let result = crate::diagnostics::Diagnostics::run(
        crate::diagnostics::RecordsBase::RunningImage,
        |_health| {
            let mut report_locale = None;
            let Err(cause) = run_inner(engine, &mut report_locale) else { return Ok(()) };
            let details = crate::failure_details::Details(cause.as_ref());
            tracing::error!(operation="stable_launcher_failed",cause=%details,"Installed application could not start");
            let copy = sugarsubstitute_contracts::localization::messages(
                report_locale.as_ref().map_or("en", |locale| locale.as_str()),
            );
            if let Err(secondary) = sugarsubstitute_desktop::show_startup_failure(
                copy,
                crate::APPLICATION_NAME,
                if needs_reinstall(cause.as_ref()) {
                    copy.report.reinstall_needed
                } else {
                    copy.report.startup_failed
                },
                format_args!("{}", launch_report(&details.to_string(), copy.report)),
            ) {
                tracing::error!(operation="stable_launcher_failure_presentation",cause=?secondary,"Startup failure presentation failed");
                return Err(crate::failure_details::retain_presentation(cause, secondary));
            }
            Err(cause)
        },
    );
    match result {
        Ok(()) => ExitCode::SUCCESS,
        Err(_retained) => ExitCode::FAILURE,
    }
}

/// Run the stable entry or this generation's launch engine while the caller retains diagnostics.
///
/// A launch engine sets `report_locale` to the language its release saved, once read; the stable
/// entry reads only the launch pointer and leaves it unset, so its failures read in English.
fn run_inner(
    engine: std::io::Result<Option<sugarsubstitute_supervision::application_launch::EngineLaunch>>,
    report_locale: &mut Option<sugarsubstitute_contracts::configuration::LocaleId>,
) -> Result<(), Box<dyn Error>> {
    let executable =
        user_spelling(&sugarsubstitute_contracts::windows_long_paths::alias::own_image()?)?;
    match engine? {
        Some(launch) => {
            let root = engine_installation(&executable, &user_spelling(launch.installation())?)?;
            let generation = executable
                .parent()
                .and_then(Path::file_name)
                .and_then(|name| name.to_str())
                .ok_or("Launch engine generation folder is unnamed")?;
            let generation =
                sugarsubstitute_contracts::installation::GenerationId::new(generation.to_owned())?;
            let mut launcher = lifetime::Launcher::engine(root, generation, launch.hops());
            let ran = sugarsubstitute_desktop::run_headless(&mut launcher);
            *report_locale = launcher.report_locale();
            ran?;
        }
        None => {
            let root = installation_root(&executable, std::env::args_os().skip(1))?;
            crate::installation_alias::establish(&root);
            sugarsubstitute_desktop::run_headless(&mut root::Root::new(root))?;
        }
    }
    Ok(())
}

/// The spelling of `path` that setup saved: an image deeper than the legacy Windows path limit
/// is started under the extended-length namespace, and the records an installation saved name
/// the same folders without that prefix.
fn user_spelling(path: &Path) -> Result<PathBuf, Box<dyn Error>> {
    use std::os::windows::ffi::{OsStrExt as _, OsStringExt as _};
    let units: Vec<u16> = path.as_os_str().encode_wide().collect();
    let logical = sugarsubstitute_contracts::windows_long_paths::logical(&units)?;
    Ok(PathBuf::from(OsString::from_wide(&logical)))
}

/// A launch engine runs from `<installation>\releases\<generation>` of the installation its
/// creator named; any other placement is refused.
fn engine_installation(executable: &Path, named: &Path) -> Result<PathBuf, Box<dyn Error>> {
    let releases = executable
        .parent()
        .and_then(Path::parent)
        .filter(|releases| {
            releases.file_name().is_some_and(|name| name.eq_ignore_ascii_case("releases"))
        })
        .ok_or("Launch engine must run from a generation folder")?;
    let installation = releases.parent().ok_or("Launch engine installation is absent")?;
    if !installation.as_os_str().eq_ignore_ascii_case(named.as_os_str()) {
        return Err("Launch engine belongs to a different installation".into());
    }
    Ok(installation.to_path_buf())
}

/// Whether startup stopped because the installation needs reinstalling rather than a retry: the
/// launch pointer is missing, damaged or in a format this release cannot read, no pointed
/// engine could take over, the installation has no accepted release, or the selection record
/// uses an incompatible schema. Reinstalling keeps user files and settings.
fn needs_reinstall(cause: &(dyn Error + 'static)) -> bool {
    use sugarsubstitute_contracts::installation::Rejection;
    use sugarsubstitute_supervision::{
        application_launch::StartupRefused,
        setup_storage::{PointerFailure, RouteFailure, SelectionFailure},
    };
    let mut next = Some(cause);
    while let Some(current) = next {
        if let Some(inner) =
            current.downcast_ref::<std::io::Error>().and_then(std::io::Error::get_ref)
            && needs_reinstall(inner)
        {
            return true;
        }
        if matches!(
            current.downcast_ref::<StartupRefused>(),
            Some(
                StartupRefused::Pointer(
                    PointerFailure::Missing
                        | PointerFailure::Incompatible
                        | PointerFailure::Damaged
                ) | StartupRefused::NoEngine(_)
            )
        ) || matches!(
            current.downcast_ref::<RouteFailure>(),
            Some(
                RouteFailure::NeedsInstallation
                    | RouteFailure::Selection(SelectionFailure::Record(Rejection::Schema))
            )
        ) {
            return true;
        }
        next = current.source();
    }
    false
}

/// The stable executable's parent is the installation identity; callers cannot redirect it.
fn installation_root(
    executable: &Path,
    arguments: impl IntoIterator<Item = OsString>,
) -> Result<PathBuf, Box<dyn Error>> {
    if arguments.into_iter().next().is_some() {
        return Err("Installed launcher does not accept startup overrides".into());
    }
    let root = executable
        .parent()
        .filter(|path| path.is_absolute() && path.parent().is_some())
        .ok_or("Installed launcher must reside in an installation directory")?;
    Ok(root.to_path_buf())
}

/// The report of a launch that did not start the application, with its cause chain and the lines
/// the launcher logged leading up to it.
fn launch_report(
    chain: &str,
    words: &sugarsubstitute_contracts::localization::incident::ReportMessages,
) -> String {
    use sugarsubstitute_contracts::incident::{
        FailedPart, FailureActivity, FailureCause, PlainFailure,
    };
    crate::failure_report::SelfReport {
        plain: PlainFailure {
            part: FailedPart::Launcher,
            cause: FailureCause::FailedStart,
            activity: Some(FailureActivity::Starting),
        },
        exit: None,
        failure: chain.lines().last().unwrap_or_default(),
        cause: chain,
        with_log: true,
        sections: Vec::new(),
    }
    .markdown(words)
}

#[cfg(test)]
mod tests {
    use super::*;
    #[test]
    fn entry_uses_its_own_directory_without_reading_or_creating_state() -> Result<(), Box<dyn Error>>
    {
        assert_eq!(
            installation_root(Path::new(r"E:\unopened\SugarSubstitute.exe"), [])?,
            Path::new(r"E:\unopened")
        );
        Ok(())
    }
    #[test]
    fn an_image_started_under_the_extended_namespace_names_the_folders_setup_saved()
    -> Result<(), Box<dyn Error>> {
        let deep = format!(
            r"E:\{}\Sugar",
            ["a-folder-name-of-fifty-characters-long-0000000000"; 6].join(r"\")
        );
        use std::os::windows::ffi::{OsStrExt as _, OsStringExt as _};
        let engine = format!(r"{deep}\releases\0123\sugarsubstitute-launcher.exe");
        let units: Vec<u16> = std::ffi::OsStr::new(&engine).encode_wide().collect();
        // The spelling the stable entry starts a deep engine under.
        let started = PathBuf::from(OsString::from_wide(
            &sugarsubstitute_contracts::windows_long_paths::subprocess_executable(&units)?,
        ));
        assert_ne!(started, Path::new(&engine));
        let executable = user_spelling(&started)?;
        assert_eq!(executable, Path::new(&engine));
        assert_eq!(engine_installation(&executable, Path::new(&deep))?, Path::new(&deep));
        assert_eq!(
            user_spelling(Path::new(r"E:\Sugar\SugarSubstitute.exe"))?,
            Path::new(r"E:\Sugar\SugarSubstitute.exe")
        );
        Ok(())
    }
    #[test]
    fn an_engine_runs_only_from_a_generation_of_the_installation_its_creator_named()
    -> Result<(), Box<dyn Error>> {
        let engine = Path::new(r"E:\Sugar\releases\0123\sugarsubstitute-launcher.exe");
        assert_eq!(engine_installation(engine, Path::new(r"e:\sugar"))?, Path::new(r"E:\Sugar"));
        assert!(engine_installation(engine, Path::new(r"E:\Other")).is_err());
        for misplaced in [
            r"E:\Sugar\sugarsubstitute-launcher.exe",
            r"E:\Sugar\other\0123\sugarsubstitute-launcher.exe",
        ] {
            assert!(engine_installation(Path::new(misplaced), Path::new(r"E:\Sugar")).is_err());
        }
        Ok(())
    }
    #[test]
    fn an_unreadable_installation_asks_for_a_reinstall_and_other_failures_do_not() {
        use sugarsubstitute_contracts::installation::Rejection;
        use sugarsubstitute_supervision::{
            application_launch::StartupRefused,
            setup_storage::{PointerFailure, RouteFailure, SelectionFailure},
        };
        let wrapped = |cause: Box<dyn Error + Send + Sync>| -> Box<dyn Error> {
            Box::new(std::io::Error::other(cause))
        };
        for cause in [
            wrapped(Box::new(StartupRefused::Pointer(PointerFailure::Incompatible))),
            wrapped(Box::new(StartupRefused::Pointer(PointerFailure::Missing))),
            wrapped(Box::new(StartupRefused::Pointer(PointerFailure::Damaged))),
            wrapped(Box::new(StartupRefused::NoEngine(Vec::new()))),
            wrapped(Box::new(RouteFailure::Selection(SelectionFailure::Record(Rejection::Schema)))),
            wrapped(Box::new(RouteFailure::NeedsInstallation)),
        ] {
            assert!(needs_reinstall(cause.as_ref()), "{cause}");
        }
        for cause in [
            wrapped(Box::new(StartupRefused::Pointer(PointerFailure::Storage(
                std::io::Error::other("disk"),
            )))),
            wrapped(Box::new(RouteFailure::Foreign)),
            wrapped(Box::new(RouteFailure::Selection(SelectionFailure::LockTimeout))),
            Box::new(std::io::Error::other("storage failed")) as Box<dyn Error>,
        ] {
            assert!(!needs_reinstall(cause.as_ref()), "{cause}");
        }
    }
    /// The launcher's own failure names the launcher, in the reader's language, with its cause.
    #[test]
    fn a_launch_failure_names_the_launcher() {
        let words = sugarsubstitute_contracts::localization::messages("en").report;
        let report = launch_report("Installation selection storage failed\nrecord denied", words);
        assert!(
            report.contains("**SugarSubstitute's launcher could not finish starting.**"),
            "{report}"
        );
        assert!(report.contains("| What failed | The launcher |"), "{report}");
        assert!(report.contains("| Failure | record denied |"), "{report}");
        let ja = launch_report("x", sugarsubstitute_contracts::localization::messages("ja").report);
        assert!(ja.contains("SugarSubstitute のランチャー"), "{ja}");
    }
    #[test]
    fn entry_cannot_redirect_to_a_foreign_installation_or_use_a_drive_root() {
        assert!(
            installation_root(
                Path::new(r"E:\unopened\SugarSubstitute.exe"),
                [OsString::from("--installation-root")]
            )
            .is_err()
        );
        assert!(installation_root(Path::new(r"E:\SugarSubstitute.exe"), []).is_err());
        assert!(installation_root(Path::new("relative.exe"), []).is_err());
    }
}
