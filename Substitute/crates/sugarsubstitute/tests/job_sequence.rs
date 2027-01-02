// SPDX-License-Identifier: AGPL-3.0-or-later
// Copyright (C) 2026 Artificial Sweetener and contributors
//! Exercise the public job sequence on every platform, including headless hosts.

use sugarsubstitute::job_sequence::JobSequence;
use sugarsubstitute_contracts::execution::IdentityError;

/// Interleaving root and rendering calls uses the same monotonically ordered identities.
#[test]
fn clones_share_allocation_and_rejected_identities_are_never_reused() -> Result<(), IdentityError> {
    let root = JobSequence::new();
    let render = root.clone();
    assert_eq!(root.allocate()?.get(), 1);
    assert_eq!(render.allocate()?.get(), 2);
    let rejected = root.allocate()?;
    assert_eq!(rejected.get(), 3);
    assert_eq!(render.allocate()?.get(), 4);
    Ok(())
}
