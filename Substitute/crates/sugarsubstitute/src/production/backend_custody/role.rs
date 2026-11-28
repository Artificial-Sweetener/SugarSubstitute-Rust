// SPDX-License-Identifier: AGPL-3.0-or-later
// Copyright (C) 2026 Artificial Sweetener and contributors
//! Validate the dedicated helper invocation without treating lexical facts as authority.
use std::{
    error::Error,
    ffi::{OsStr, OsString},
    path::PathBuf,
};
use sugarsubstitute_contracts::{
    backend_custody::{BackendCustodyKey, BackendCustodySession},
    configuration::LocaleId,
    lifecycle::{CoordinatorEpoch, CoordinatorKey, NamespaceId},
};
use sugarsubstitute_execution::windows_backend_custody::{
    InheritedLifecycleBootstrap, LifecyclePipeDeadline,
};
/// Retain inert role facts until the genuine inherited bootstrap authenticates them.
pub(super) struct Role {
    pub(super) input: Option<InheritedLifecycleBootstrap>,
    pub(super) original: LifecyclePipeDeadline,
    pub(super) key: BackendCustodyKey,
    /// The coordinator's presentation language, in which its death is reported.
    pub(super) locale: LocaleId,
    pub(super) installation: Option<PathBuf>,
}
impl Role {
    /// Require fixed field order and bounded canonical matching identities.
    pub(super) fn parse(
        arguments: impl IntoIterator<Item = OsString>,
    ) -> Result<Self, Box<dyn Error>> {
        let mut arguments = arguments.into_iter();
        if arguments.next().as_deref() != Some(OsStr::new("--internal-backend-custody")) {
            return Err("Dedicated custody role required".into());
        }
        let input =
            InheritedLifecycleBootstrap::new(field(&mut arguments, "--bootstrap")?.parse()?)?;
        let ticks = field(&mut arguments, "--until-qpc")?.parse()?;
        let frequency = field(&mut arguments, "--qpc-frequency")?.parse()?;
        let namespace = NamespaceId::new(hex(&field(&mut arguments, "--namespace")?)?);
        let epoch = CoordinatorEpoch::new(hex(&field(&mut arguments, "--epoch")?)?)?;
        let session = BackendCustodySession::new(field(&mut arguments, "--session")?.parse()?)?;
        let locale = LocaleId::new(&field(&mut arguments, "--locale")?)?;
        if arguments.next().as_deref() != Some(OsStr::new("--installation")) {
            return Err("Custody installation field missing".into());
        }
        let installation =
            PathBuf::from(arguments.next().ok_or("Custody installation value missing")?);
        if !installation.is_absolute()
            || installation.as_os_str().len() > 32766
            || arguments.next().is_some()
        {
            return Err("Custody role shape rejected".into());
        }
        Ok(Self {
            input: Some(input),
            original: LifecyclePipeDeadline::new(ticks, frequency)?,
            key: BackendCustodyKey::new(CoordinatorKey { namespace, epoch }, session),
            locale,
            installation: Some(installation),
        })
    }
}
/// Read one bounded ASCII field; capability bytes are never command arguments.
fn field(
    arguments: &mut impl Iterator<Item = OsString>,
    flag: &str,
) -> Result<String, Box<dyn Error>> {
    if arguments.next().as_deref() != Some(OsStr::new(flag)) {
        return Err("Custody field order rejected".into());
    }
    let value = arguments
        .next()
        .ok_or("Custody field absent")?
        .into_string()
        .map_err(|_| "Custody field must be ASCII")?;
    if !value.is_ascii() || value.len() > 64 {
        return Err("Custody field shape rejected".into());
    }
    Ok(value)
}
/// Decode exact lower-case canonical hexadecimal facts, without native effects.
fn hex<const N: usize>(value: &str) -> Result<[u8; N], Box<dyn Error>> {
    if value.len() != N * 2 {
        return Err("Custody identity length rejected".into());
    }
    let digit = |byte| match byte {
        b'0'..=b'9' => Ok(byte - b'0'),
        b'a'..=b'f' => Ok(byte - b'a' + 10),
        _ => Err("Custody identity character rejected"),
    };
    let mut result = [0; N];
    for (out, pair) in result.iter_mut().zip(value.as_bytes().chunks_exact(2)) {
        *out = digit(pair[0])? * 16 + digit(pair[1])?;
    }
    Ok(result)
}
#[cfg(test)]
mod tests {
    use super::*;

    fn arguments() -> Vec<OsString> {
        let namespace = "03".repeat(32);
        let epoch = "04".repeat(16);
        [
            "--internal-backend-custody",
            "--bootstrap",
            "1",
            "--until-qpc",
            "100",
            "--qpc-frequency",
            "10",
            "--namespace",
            &namespace,
            "--epoch",
            &epoch,
            "--session",
            "1",
            "--locale",
            "ja",
            "--installation",
            r"E:\Programs\SugarSubstitute",
        ]
        .into_iter()
        .map(OsString::from)
        .collect()
    }

    /// The helper reads the session's language from its fixed fields, before the installation.
    #[test]
    fn the_role_carries_the_sessions_language() -> Result<(), Box<dyn Error>> {
        let role = Role::parse(arguments())?;
        assert_eq!(role.locale.as_str(), "ja");
        assert_eq!(role.key.session().get(), 1);
        assert_eq!(
            role.installation.as_deref(),
            Some(std::path::Path::new(r"E:\Programs\SugarSubstitute"))
        );
        Ok(())
    }

    /// A missing, misplaced or unknown language rejects the invocation.
    #[test]
    fn the_role_rejects_a_missing_or_unknown_language() {
        for invalid in ["", "unknown", "JA", " ja"] {
            let mut input = arguments();
            input[14] = invalid.into();
            assert!(Role::parse(input).is_err(), "accepted {invalid:?}");
        }
        let mut missing = arguments();
        missing.drain(13..15);
        assert!(Role::parse(missing).is_err());
        let mut reordered = arguments();
        reordered.swap(13, 15);
        reordered.swap(14, 16);
        assert!(Role::parse(reordered).is_err());
    }
}
