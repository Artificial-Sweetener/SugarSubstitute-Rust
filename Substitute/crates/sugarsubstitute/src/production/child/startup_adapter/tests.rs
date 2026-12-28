// SPDX-License-Identifier: AGPL-3.0-or-later
// Copyright (C) 2026 Artificial Sweetener and contributors
//! Fence copied Comfy connection facts across actual mounted binding changes.

use super::*;
use crate::production_output::OutputBinding;
use sugarsubstitute_application::startup::{ConnectionBudgetKind, StartupPhase};
use sugarsubstitute_contracts::configuration::LoopbackOrigin;
use sugarsubstitute_supervision::lifecycle_protocol::BackendPeer;

/// The grant the parent gave the page for `backend`.
fn granted(backend: crate::startup::CanvasBackend) -> Option<backend::BackendGrant> {
    Some(backend::BackendGrant {
        identity: backend.identity,
        origin: backend.origin,
        peer: Some(backend.peer),
    })
}

fn listener(process: u32, birth: u64) -> Result<BackendPeer> {
    Ok(BackendPeer {
        process_id: std::num::NonZeroU32::new(process).ok_or("zero PID")?,
        creation_time_100ns: std::num::NonZeroU64::new(birth).ok_or("zero process birth")?,
    })
}

fn backend_fixture(
    identity: MainIdentity,
) -> Result<(crate::startup::CanvasBackend, OutputBinding)> {
    let resource = ResourceKey {
        owner: identity.run.owner,
        id: ResourceId::new(1)?,
        generation: ResourceGeneration::new(1)?,
    };
    let lease = LeaseReference {
        resource: resource.id,
        generation: resource.generation,
        lease: LeaseId::new(1)?,
    };
    let binding =
        OutputBinding { run: identity.run, resource, connection: ConnectionId::new(1)?, lease };
    let peer = listener(47, 53)?;
    let backend = crate::startup::CanvasBackend {
        identity,
        lease,
        origin: LoopbackOrigin::parse("http://127.0.0.1:8188", 8188)?,
        peer,
    };
    Ok((backend, binding))
}

#[test]
fn attached_canvas_backend_uses_the_current_grant_without_managed_output() -> Result<()> {
    let (mut child, _owner, _clock) = test_support::child()?;
    let identity = child.identity;
    let (backend, _) = backend_fixture(identity)?;
    child.backend_grant = granted(backend);
    assert!(child.canvas_backend(identity).is_none());
    child.phase = Some(StartupPhase::Running);
    child.connection_budget =
        Some(ConnectionBudget::new(ConnectionBudgetKind::Attached, Moment::from_nanos(0))?);
    child.lease = Some(backend.lease);
    assert_eq!(child.canvas_backend(identity), Some(backend));
    child.lease = None;
    assert!(child.canvas_backend(identity).is_none());
    child.lease = Some(backend.lease);
    let foreign = MainIdentity { navigation: Generation::new(2)?, ..identity };
    assert!(child.canvas_backend(foreign).is_none());
    Ok(())
}

#[test]
fn managed_canvas_backend_requires_current_healthy_main_and_lease() -> Result<()> {
    let (mut child, _owner, _clock) = test_support::child()?;
    let identity = child.identity;
    let (backend, binding) = backend_fixture(identity)?;
    let lease = backend.lease;
    child.backend_grant = granted(backend);
    child.phase = Some(StartupPhase::Running);
    child.connection_budget =
        Some(ConnectionBudget::new(ConnectionBudgetKind::Managed, Moment::from_nanos(0))?);
    child.lease = Some(lease);
    assert!(child.canvas_backend(identity).is_none());
    child.running_backend = Some(backend::RunningBackendBinding::new(identity, binding)?);
    assert_eq!(child.canvas_backend(identity), Some(backend));
    let foreign = MainIdentity { navigation: Generation::new(2)?, ..identity };
    assert!(child.canvas_backend(foreign).is_none());

    let running = child.running_backend.as_mut().ok_or("Mounted backend absent")?;
    let failed = running.key(lease);
    assert!(running.unavailable(lease, false)?.is_some());
    assert!(child.canvas_backend(identity).is_none());
    let next = LeaseReference {
        resource: ResourceId::new(2)?,
        generation: ResourceGeneration::new(1)?,
        lease: LeaseId::new(2)?,
    };
    let running = child.running_backend.as_mut().ok_or("Mounted backend absent")?;
    assert_eq!(running.replacing(identity, lease, next)?, failed);
    let answering = listener(59, 61)?;
    child.follow_successor(identity, lease, next, Some(answering))?;
    assert!(child.canvas_backend(identity).is_none(), "the successor has not answered yet");
    let running = child.running_backend.as_mut().ok_or("Mounted backend absent")?;
    assert_eq!(running.positive(next)?, Some(failed));
    assert_eq!(
        child.canvas_backend(identity),
        Some(crate::startup::CanvasBackend { lease: next, peer: answering, ..backend }),
        "the page kept, the canvas reads from the ComfyUI that answers now"
    );
    Ok(())
}

#[test]
fn a_successor_that_ended_before_its_hand_off_serves_nothing_until_the_next_one() -> Result<()> {
    let (mut child, _owner, _clock) = test_support::child()?;
    let identity = child.identity;
    let (backend, binding) = backend_fixture(identity)?;
    let successor = |id| -> Result<LeaseReference> {
        Ok(LeaseReference {
            resource: ResourceId::new(id)?,
            generation: ResourceGeneration::new(1)?,
            lease: LeaseId::new(id)?,
        })
    };
    child.backend_grant = granted(backend);
    child.phase = Some(StartupPhase::Running);
    child.connection_budget =
        Some(ConnectionBudget::new(ConnectionBudgetKind::Managed, Moment::from_nanos(0))?);
    child.lease = Some(backend.lease);
    let mut running = backend::RunningBackendBinding::new(identity, binding)?;
    running.unavailable(backend.lease, false)?;
    child.running_backend = Some(running);

    let (dead, live) = (successor(2)?, successor(3)?);
    child.follow_successor(identity, backend.lease, dead, None)?;
    let running = child.running_backend.as_mut().ok_or("Mounted backend absent")?;
    running.unavailable(dead, false)?;
    assert!(child.canvas_backend(identity).is_none());

    let answering = listener(59, 61)?;
    child.follow_successor(identity, dead, live, Some(answering))?;
    child.running_backend.as_mut().ok_or("Mounted backend absent")?.positive(live)?;
    assert_eq!(
        child.canvas_backend(identity),
        Some(crate::startup::CanvasBackend { lease: live, peer: answering, ..backend })
    );
    Ok(())
}

#[test]
fn a_retried_attempt_mounts_its_own_backend_instead_of_the_settled_one() -> Result<()> {
    let (mut child, _owner, _clock) = test_support::child()?;
    let identity = child.identity;
    let (backend, binding) = backend_fixture(identity)?;
    child.phase = Some(StartupPhase::Running);
    child.lease = Some(backend.lease);
    child.running_backend = Some(backend::RunningBackendBinding::new(identity, binding)?);
    let retried = LeaseReference {
        resource: ResourceId::new(2)?,
        generation: ResourceGeneration::new(1)?,
        lease: LeaseId::new(2)?,
    };
    let settled = child.running_backend.as_mut().ok_or("Mounted backend absent")?;
    assert!(settled.positive(retried).is_err());

    let next =
        MainIdentity { launch: LaunchId::new(2)?, navigation: Generation::new(2)?, ..identity };
    child.replace_attempt(next);
    assert!(child.running_backend.is_none());
    assert_eq!(child.identity, next);
    assert!(child.output.binding.is_none());
    Ok(())
}
