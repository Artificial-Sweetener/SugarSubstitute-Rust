// SPDX-License-Identifier: AGPL-3.0-or-later
// Copyright (C) 2026 Artificial Sweetener and contributors
//! Share the sole Reporter invocation grammar without accepting storage paths or privileges.
use std::{
    error::Error,
    ffi::{OsStr, OsString},
    os::windows::io::AsRawHandle,
};
use sugarsubstitute_contracts::configuration::LocaleId;
use sugarsubstitute_contracts::incident::DiagnosticRole;
use sugarsubstitute_desktop::report::ReportOwnerProcess;
use sugarsubstitute_execution::windows_purpose_pipe::{
    InheritedLifecycleBootstrap, LifecyclePipeDeadline, PurposePipeBootstrap,
};

/// Lexical data is inert until the actual inherited section verifies parent and role.
pub(in crate::production) struct ReporterRole {
    pub(in crate::production) bootstrap: InheritedLifecycleBootstrap,
    pub(in crate::production) original: LifecyclePipeDeadline,
    pub(in crate::production) locale: LocaleId,
    /// The verified desktop whose window an earlier run's report opens over, when there is one.
    pub(in crate::production) owner: Option<ReportOwnerProcess>,
}
impl ReporterRole {
    /// Require one exact dedicated role and the original counter, before native adoption.
    pub(in crate::production) fn parse(
        arguments: impl IntoIterator<Item = OsString>,
    ) -> Result<Self, Box<dyn Error>> {
        let mut arguments = arguments.into_iter();
        if arguments.next().as_deref() != Some(OsStr::new("--internal-production-reporter")) {
            return Err("Dedicated Reporter role required".into());
        }
        let token = value(&mut arguments, "--bootstrap")?.parse()?;
        let ticks = value(&mut arguments, "--until-qpc")?.parse()?;
        let frequency = value(&mut arguments, "--qpc-frequency")?.parse()?;
        let locale = LocaleId::new(&value(&mut arguments, "--locale")?)?;
        let owner = match arguments.next() {
            None => None,
            Some(flag) if flag == OsStr::new("--owner-process") => {
                let process_id = arguments
                    .next()
                    .and_then(|value| value.into_string().ok())
                    .ok_or("Reporter owner process missing")?
                    .parse::<std::num::NonZeroU32>()?;
                let creation_time_100ns = value(&mut arguments, "--owner-created")?.parse()?;
                if arguments.next().is_some() {
                    return Err("Unexpected Reporter role arguments".into());
                }
                Some(ReportOwnerProcess { process_id, creation_time_100ns })
            }
            Some(_) => return Err("Unexpected Reporter role arguments".into()),
        };
        Ok(Self {
            bootstrap: InheritedLifecycleBootstrap::new(token)?,
            original: LifecyclePipeDeadline::new(ticks, frequency)?,
            locale,
            owner,
        })
    }
}
fn value(
    arguments: &mut impl Iterator<Item = OsString>,
    flag: &str,
) -> Result<String, Box<dyn Error>> {
    if arguments.next().as_deref() != Some(OsStr::new(flag)) {
        return Err("Reporter role field order mismatch".into());
    }
    let value = arguments
        .next()
        .ok_or("Reporter role field missing")?
        .into_string()
        .map_err(|_| "Reporter role field must be ASCII")?;
    if !value.is_ascii() {
        return Err("Reporter role field must be ASCII".into());
    }
    Ok(value)
}
/// Encode only the original pinned inherited section, its actual original counter and, for an
/// earlier run's report, the verified desktop it opens over. The composing owner runs this under
/// its existing bounded launch-input reservation.
pub(in crate::production) fn arguments(
    bootstrap: &PurposePipeBootstrap,
    locale: LocaleId,
    owner: Option<ReportOwnerProcess>,
) -> Result<Vec<Vec<u16>>, Box<dyn Error + Send + Sync>> {
    if bootstrap.key().diagnostic().is_none_or(|key| key.role() != DiagnosticRole::Reporter) {
        return Err("Reporter bootstrap role mismatch".into());
    }
    let original = bootstrap.deadline().ok_or("Reporter bootstrap deadline unavailable")?;
    let inheritance = bootstrap.borrow_inheritance();
    let token = inheritance.section.as_raw_handle() as usize;
    let mut output = Vec::new();
    output.try_reserve_exact(13)?;
    let owner = owner.map(|owner| {
        [
            "--owner-process".to_owned(),
            owner.process_id.to_string(),
            "--owner-created".to_owned(),
            owner.creation_time_100ns.to_string(),
        ]
    });
    for value in [
        "--internal-production-reporter".to_owned(),
        "--bootstrap".to_owned(),
        token.to_string(),
        "--until-qpc".to_owned(),
        original.ticks().to_string(),
        "--qpc-frequency".to_owned(),
        original.frequency().to_string(),
        "--locale".to_owned(),
        locale.as_str().to_owned(),
    ]
    .into_iter()
    .chain(owner.into_iter().flatten())
    {
        let mut units = Vec::new();
        units.try_reserve_exact(value.len())?;
        units.extend(value.encode_utf16());
        output.push(units);
    }
    Ok(output)
}

#[cfg(test)]
mod tests {
    use super::*;
    fn values(extra: &[&str]) -> Vec<OsString> {
        [
            "--internal-production-reporter",
            "--bootstrap",
            "1",
            "--until-qpc",
            "100",
            "--qpc-frequency",
            "10",
            "--locale",
            "ja",
        ]
        .into_iter()
        .chain(extra.iter().copied())
        .map(OsString::from)
        .collect()
    }
    #[test]
    fn lexical_role_accepts_only_exact_original_counter_without_storage_paths()
    -> Result<(), Box<dyn Error>> {
        let role = ReporterRole::parse(values(&[]))?;
        assert_eq!(role.original.ticks(), 100);
        assert_eq!(role.original.frequency(), 10);
        assert_eq!(role.locale.as_str(), "ja");
        assert!(ReporterRole::parse(values(&["--storage-root", "E:\\private"])).is_err());
        let mut wrong = values(&[]);
        wrong[3] = "--qpc-frequency".into();
        assert!(ReporterRole::parse(wrong).is_err());
        let mut zero = values(&[]);
        zero[2] = "0".into();
        assert!(ReporterRole::parse(zero).is_err());
        let mut frequency = values(&[]);
        frequency[6] = "0".into();
        assert!(ReporterRole::parse(frequency).is_err());
        Ok(())
    }
    /// An earlier run's report names the verified desktop it opens over; any other trailing
    /// field, a missing creation time or a zero process is refused.
    #[test]
    fn an_earlier_runs_report_names_the_desktop_it_opens_over() -> Result<(), Box<dyn Error>> {
        assert!(ReporterRole::parse(values(&[]))?.owner.is_none());
        let role =
            ReporterRole::parse(values(&["--owner-process", "4242", "--owner-created", "99"]))?;
        let owner = role.owner.ok_or("owner missing")?;
        assert_eq!((owner.process_id.get(), owner.creation_time_100ns), (4242, 99));
        for invalid in [
            &["--owner-process", "0", "--owner-created", "99"][..],
            &["--owner-process", "4242"],
            &["--owner-process", "4242", "--owner-created"],
            &["--owner-process", "4242", "--created", "99"],
            &["--owner-process", "4242", "--owner-created", "99", "x"],
            &["--owner-window", "1"],
        ] {
            assert!(ReporterRole::parse(values(invalid)).is_err(), "{invalid:?}");
        }
        Ok(())
    }
    #[test]
    fn lexical_reporter_locale_rejects_missing_reordered_repeated_and_invalid_fields() {
        for invalid in ["", "unknown", "JA", " ja", "ja ", "日本語"] {
            let mut arguments = values(&[]);
            arguments[8] = invalid.into();
            assert!(ReporterRole::parse(arguments).is_err());
        }
        let mut absent = values(&[]);
        absent.truncate(7);
        assert!(ReporterRole::parse(absent).is_err());
        let mut missing = values(&[]);
        missing.pop();
        assert!(ReporterRole::parse(missing).is_err());
        let mut reordered = values(&[]);
        reordered.swap(5, 7);
        assert!(ReporterRole::parse(reordered).is_err());
        assert!(ReporterRole::parse(values(&["--locale", "ja"])).is_err());
    }
}
