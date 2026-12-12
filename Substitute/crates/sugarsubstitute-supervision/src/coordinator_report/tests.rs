// SPDX-License-Identifier: AGPL-3.0-or-later
// Copyright (C) 2026 Artificial Sweetener and contributors
//! A report left by a coordinator reaches its helper once, and only its own.
use super::*;
use sugarsubstitute_contracts::lifecycle::{CoordinatorEpoch, NamespaceId};

type Result = std::result::Result<(), Box<dyn std::error::Error>>;

fn owner(epoch: u8) -> std::result::Result<CoordinatorKey, Box<dyn std::error::Error>> {
    Ok(CoordinatorKey {
        namespace: NamespaceId::new([7; 32]),
        epoch: CoordinatorEpoch::new([epoch; 16])?,
    })
}

/// The helper takes exactly what its coordinator left, once; another coordinator's report is
/// not its own.
#[test]
fn a_left_report_is_taken_once_by_its_own_helper() -> Result {
    let installation = tempfile::tempdir()?;
    assert_eq!(take(installation.path(), &owner(1)?)?, None);
    leave(installation.path(), &owner(1)?, "## first")?;
    leave(installation.path(), &owner(1)?, "## SugarSubstitute closed unexpectedly")?;
    assert_eq!(take(installation.path(), &owner(2)?)?, None);
    assert_eq!(
        take(installation.path(), &owner(1)?)?.as_deref(),
        Some("## SugarSubstitute closed unexpectedly")
    );
    assert_eq!(take(installation.path(), &owner(1)?)?, None);
    Ok(())
}

/// A death shown to the user is remembered for that coordinator only, beside the report it
/// left, until it is cleared; clearing twice, or before anything was shown, changes nothing.
#[test]
fn a_shown_death_is_remembered_for_its_own_coordinator_until_cleared() -> Result {
    let installation = tempfile::tempdir()?;
    assert!(!presented(installation.path(), &owner(1)?)?);
    clear_presented(installation.path(), &owner(1)?)?;
    leave(installation.path(), &owner(1)?, "## left")?;
    mark_presented(installation.path(), &owner(1)?)?;
    mark_presented(installation.path(), &owner(1)?)?;
    assert!(presented(installation.path(), &owner(1)?)?);
    assert!(!presented(installation.path(), &owner(2)?)?);
    assert_eq!(take(installation.path(), &owner(1)?)?.as_deref(), Some("## left"));
    assert!(presented(installation.path(), &owner(1)?)?);
    clear_presented(installation.path(), &owner(1)?)?;
    clear_presented(installation.path(), &owner(1)?)?;
    assert!(!presented(installation.path(), &owner(1)?)?);
    Ok(())
}

/// A report over the bound is refused rather than cut.
#[test]
fn an_oversized_report_is_refused() -> Result {
    let installation = tempfile::tempdir()?;
    assert!(leave(installation.path(), &owner(1)?, &"x".repeat(REPORT_BYTES + 1)).is_err());
    assert_eq!(take(installation.path(), &owner(1)?)?, None);
    Ok(())
}

#[test]
fn multiple_windows_preserve_the_first_report_per_backend_generation() -> Result {
    use sugarsubstitute_contracts::lifecycle::{ResourceGeneration, ResourceId};
    let root = tempfile::tempdir()?;
    let key = ResourceKey {
        owner: owner(4)?,
        id: ResourceId::new(5)?,
        generation: ResourceGeneration::new(6)?,
    };
    let other = ResourceKey { generation: ResourceGeneration::new(7)?, ..key };
    use sugarsubstitute_configuration::layout::InstallationLayout;
    let layout = InstallationLayout::for_image_directory(
        &root.path().join("releases/0123456789abcdef0123456789abcdef"),
    );
    let direct = InstallationLayout::for_image_directory(root.path());
    assert_eq!(layout.root(), root.path());
    leave_backend(&layout, key, "first")?;
    leave_backend(&direct, key, "later")?;
    leave_backend(&layout, other, "next")?;
    assert!(!root.path().join("user/user").exists());
    let folder = root.path().join("user/runtime/backend-incidents-v1");
    assert_eq!(std::fs::read_to_string(folder.join(backend_leaf(key)))?, "first");
    assert_eq!(std::fs::read_to_string(folder.join(backend_leaf(other)))?, "next");
    assert!(leave_backend(&layout, other, &"x".repeat(REPORT_BYTES + 1)).is_err());
    Ok(())
}
