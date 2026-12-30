// SPDX-License-Identifier: AGPL-3.0-or-later
// Copyright (C) 2026 Artificial Sweetener and contributors
//! Actual child request/control ownership with external native observations and deterministic time.
use super::*;

/// Supply authenticated connection facts while preserving the actual child reload owner.
fn connection_fixture(child: &mut ProductionChild, kind: ConnectionBudgetKind) -> Result<()> {
    child.connection_budget = Some(ConnectionBudget::new(kind, Moment::from_nanos(0))?);
    child.lease = Some(LeaseReference {
        resource: ResourceId::new(1)?,
        generation: ResourceGeneration::new(1)?,
        lease: LeaseId::new(1)?,
    });
    Ok(())
}

#[test]
fn attached_reload_retains_current_grant_without_a_managed_backend() -> Result<()> {
    let (mut child, _owner, _) = super::super::test_support::child()?;
    connection_fixture(&mut child, ConnectionBudgetKind::Attached)?;
    let identity = child.identity;
    assert_eq!(Some(child.reload_backend_lease(identity)?), child.lease);
    let foreign = MainIdentity { navigation: Generation::new(2)?, ..identity };
    assert!(child.reload_backend_lease(foreign).is_err());
    child.lease = None;
    assert!(child.reload_backend_lease(identity).is_err());
    Ok(())
}

/// A reload repeats the source inspection and readiness probe of the first connection, which a
/// busy disk can hold far longer than an ordinary control request.
#[test]
fn reload_is_allowed_as_long_as_the_connection_it_reuses() -> Result<()> {
    let (mut child, _owner, _) = super::super::test_support::child()?;
    let now = Moment::from_nanos(7_000_000_000);
    assert!(child.reload_until(now).is_err());
    for kind in [ConnectionBudgetKind::Managed, ConnectionBudgetKind::Attached] {
        connection_fixture(&mut child, kind)?;
        assert_eq!(child.reload_until(now)?, ConnectionBudget::new(kind, now)?.until());
    }
    Ok(())
}

#[test]
fn managed_reload_requires_healthy_binding_matching_the_current_grant() -> Result<()> {
    let (mut child, _owner, _) = super::super::test_support::child()?;
    connection_fixture(&mut child, ConnectionBudgetKind::Managed)?;
    let identity = child.identity;
    let lease = child.lease.ok_or("Fixture lease absent")?;
    assert!(child.reload_backend_lease(identity).is_err());
    let binding = crate::production_output::OutputBinding {
        run: identity.run,
        resource: ResourceKey {
            owner: identity.run.owner,
            id: lease.resource,
            generation: lease.generation,
        },
        connection: ConnectionId::new(1)?,
        lease,
    };
    child.running_backend = Some(backend::RunningBackendBinding::new(identity, binding)?);
    assert_eq!(child.reload_backend_lease(identity)?, lease);
    child.lease = Some(LeaseReference { lease: LeaseId::new(2)?, ..lease });
    assert!(child.reload_backend_lease(identity).is_err());
    child.lease = Some(lease);
    child.running_backend.as_mut().ok_or("Fixture binding absent")?.unavailable(lease, false)?;
    assert!(child.reload_backend_lease(identity).is_err());
    child.connection_budget =
        Some(ConnectionBudget::new(ConnectionBudgetKind::Attached, Moment::from_nanos(0))?);
    assert!(child.reload_backend_lease(identity).is_err());
    Ok(())
}

#[test]
fn reload_requires_current_authorized_main_before_any_command_or_binding_change() -> Result<()> {
    let (mut child, owner, _) = super::super::test_support::child()?;
    let original = child.identity;
    // Without a startup session there is no attempt to replace or fail.
    child.request_reload(original, MainReloadReason::Navigation, None)?;
    assert!(child.take_startup_event()?.is_none());
    child.phase = Some(StartupPhase::Running);
    assert!(child.request_reload(original, MainReloadReason::Navigation, None).is_err());
    assert!(child.reload.is_none());
    assert!(child.commands.iter().all(Option::is_none));
    assert_eq!(child.identity, original);
    drop((child, owner));
    Ok(())
}
#[test]
fn actual_main_retired_without_profile_never_manufactures_root_ack_or_new_main() -> Result<()> {
    let (mut child, owner, _) = super::super::test_support::child()?;
    let original = child.identity;
    child.observe(DesktopStartupObservation::MainRetired(original), None)?;
    assert!(child.shutdown.main_retired);
    assert!(!child.shutdown.main_retirement_ack);
    assert_eq!(child.identity, original);
    assert!(child.commands.iter().all(Option::is_none));
    drop((child, owner));
    Ok(())
}
#[test]
fn duplicate_native_reload_keeps_the_first_and_foreign_identity_has_no_effect() -> Result<()> {
    let (mut child, owner, _) = super::super::test_support::child()?;
    let original = child.identity;
    let next =
        MainIdentity { launch: LaunchId::new(2)?, navigation: Generation::new(2)?, ..original };
    let lease = LeaseReference {
        resource: ResourceId::new(1)?,
        generation: ResourceGeneration::new(1)?,
        lease: LeaseId::new(1)?,
    };
    // Retained correlation is inert: this fixture supplies no profile, source or backend authority.
    child.reload = Some(FrontendReload {
        previous: original,
        next,
        lease,
        stage: Stage::Retiring,
        origin: None,
    });
    child.request_reload(original, MainReloadReason::Navigation, None)?;
    let kept = child.reload.as_ref().ok_or("Reload correlation lost")?;
    assert_eq!((kept.previous, kept.next), (original, next));
    assert!(matches!(kept.stage, Stage::Retiring));
    assert!(child.request_reload(next, MainReloadReason::Navigation, None).is_err());
    assert_eq!(child.identity, original);
    assert!(child.commands.iter().all(Option::is_none));
    drop((child, owner));
    Ok(())
}

#[test]
fn only_sending_the_reload_request_is_bounded() -> Result<()> {
    let (child, owner, _) = super::super::test_support::child()?;
    let identity = child.identity;
    let lease = LeaseReference {
        resource: ResourceId::new(1)?,
        generation: ResourceGeneration::new(1)?,
        lease: LeaseId::new(1)?,
    };
    let until = Moment::from_nanos(30_000_000_000);
    let header = WireHeader {
        run: identity.run,
        connection: Some(ConnectionId::new(1)?),
        request: Some(RequestId::new(1)?),
        deadline_qpc: 300,
    };
    let mut reload = FrontendReload {
        previous: identity,
        next: identity,
        lease,
        origin: None,
        stage: Stage::Retiring,
    };
    assert_eq!(reload.deadline(), None);
    reload.stage = Stage::Request { header, until, admitted: false };
    assert_eq!(reload.deadline(), Some(until));
    reload.stage = Stage::Request { header, until, admitted: true };
    assert_eq!(reload.deadline(), None);
    reload.stage = Stage::Granted;
    assert_eq!(reload.deadline(), None);
    drop((child, owner));
    Ok(())
}

/// How far a reload came before its attempt failed.
#[derive(Clone, Copy, Debug, PartialEq)]
enum Reached {
    Retiring,
    Prepared,
    Admitted,
    Granted,
}

/// A child whose reload came as far as `reached`, with the request its ledger holds for it.
fn reloading(
    reached: Reached,
) -> Result<(ProductionChild, sugarsubstitute_execution::ExecutionOwner, WireHeader)> {
    let (mut child, owner, _) = super::super::test_support::child()?;
    connection_fixture(&mut child, ConnectionBudgetKind::Attached)?;
    let client = child.client()?.clone();
    let channel = child.bootstrap.channel_mut();
    channel.output_polling_fixture(&client, ConnectionId::new(1)?)?;
    let until = Moment::from_nanos(30_000_000_000);
    let header = channel.prepare_request(until)?;
    channel.frontend_reload(header)?;
    if matches!(reached, Reached::Admitted | Reached::Granted) {
        channel.admitted_fixture(header)?;
    }
    child.reload = Some(FrontendReload {
        previous: child.identity,
        next: child.identity,
        lease: child.lease.ok_or("Fixture lease absent")?,
        origin: None,
        stage: match reached {
            Reached::Retiring => Stage::Retiring,
            Reached::Prepared => Stage::Request { header, until, admitted: false },
            Reached::Admitted => Stage::Request { header, until, admitted: true },
            Reached::Granted => Stage::Granted,
        },
    });
    Ok((child, owner, header))
}

/// A busy PC may need minutes to close the old page. The window waits for it: a clock that ran
/// out here closed the whole application over a reload.
#[test]
fn the_old_page_may_take_its_time_to_close() -> Result<()> {
    let (child, owner, _) = reloading(Reached::Retiring)?;
    assert_eq!(child.reload.as_ref().ok_or("Reload absent")?.deadline(), None);
    drop((child, owner));
    Ok(())
}

/// ComfyUI ended while its page was being reloaded: the start failed, its cleanup made the
/// parent cancel the reload, and the window took that cancellation for a broken reload and closed.
#[test]
fn a_failed_attempt_takes_its_open_reload_with_it() -> Result<()> {
    for reached in [Reached::Retiring, Reached::Prepared, Reached::Admitted, Reached::Granted] {
        let (mut child, owner, header) = reloading(reached)?;
        // The attempt is still live, so its reload is too.
        child.retire_reload_reply()?;
        assert!(child.reload.is_some(), "{reached:?}");
        child.attempt = Some(attempt::AttemptCleanup::boundary_fixture(false, false, false));
        child.retire_reload_reply()?;
        // Only a request the parent already has keeps its place, for the reply that ends it.
        assert_eq!(child.reload.is_some(), reached == Reached::Admitted, "{reached:?}");
        assert_eq!(
            child.bootstrap.channel_mut().retiring_fixture(header),
            reached == Reached::Admitted,
            "{reached:?}"
        );
        if reached == Reached::Prepared {
            assert!(child.bootstrap.channel_mut().request_prepared(header).is_err());
        }
        drop((child, owner));
    }
    Ok(())
}
