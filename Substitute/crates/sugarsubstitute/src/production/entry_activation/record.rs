// SPDX-License-Identifier: AGPL-3.0-or-later
// Copyright (C) 2026 Artificial Sweetener and contributors
//! Construct one inert retained run; native capabilities are transferred by their owners.
use super::*;
use sugarsubstitute_contracts::execution::Moment;
pub(super) struct Record {
    pub(super) qualification: crate::production::qualification::QualificationIntent,
    pub(super) run: RunKey,
    pub(super) launch: LaunchId,
    pub(super) navigation: Generation,
    pub(super) connection: ConnectionId,
    pub(super) projected: Option<JobCompletion<ProjectedEntry, ProjectionFailure>>,
    pub(super) attach: Option<OwnedJob<CaptureAttachLaunchPin, CaptureAttachFailure>>,
    pub(super) attached_memory: Option<MemoryLease>,
    pub(super) attach_failure: Option<JobCompletion<CaptureAttachLaunchPin, CaptureAttachFailure>>,
    pub(super) released_attach:
        Option<JobCompletion<CaptureAttachRetirement, CaptureAttachFailure>>,
    pub(super) attach_retirement:
        Option<std::result::Result<CaptureAttachRetirementReport, CaptureAttachFailure>>,
    pub(super) start: Option<DesktopStart>,
    pub(super) profile_predecessor:
        Option<sugarsubstitute_supervision::profiles::ProfileRetirement>,
    pub(super) parent: Option<Box<ParentLifecycle>>,
    pub(super) retained_causes: Option<crate::production::parent_lifecycle::causes::BackendCauses>,
    pub(super) preparation: Option<BackendPreparation>,
    pub(super) retired: Option<retirement::RetiredDesktop>,
    pub(super) completed_normal: Option<normal_retirement::CompletedNormal>,
    pub(super) forwarded: Option<forwarding::Forwarded>,
    pub(super) ui_suspected: bool,
    pub(super) replied: bool,
    pub(super) closed: bool,
    pub(super) seed: incident_seed::SeedPreparation,
    pub(super) seeded: bool,
    pub(super) collection: incident_collection::IncidentCollection,
    pub(super) failed: Option<sugarsubstitute_application::supervision::FailedDesktopFact>,
    pub(super) failed_cause: Option<Box<dyn Error>>,
    pub(super) failed_shutdown: Option<ShutdownBudget>,
    pub(super) failed_family_adopted: bool,
    pub(super) pending_desktop_failure: Option<incident_reporting::PendingDesktopFailure>,
    pub(super) restart: restart::RestartState,
    /// The window family's stop budget, fixed when its registry stop first begins.
    pub(super) family_stop: Option<ShutdownBudget>,
}
/// How long a window family whose stop has begun may take to end on its own before it is
/// forced. The stop begins once the window has finished its close, so nothing is left to wait for.
const FINISHED_WINDOW_GRACE: std::time::Duration = std::time::Duration::from_secs(2);
/// The earliest a forced family that is still exiting goes to the custody helper.
const FAMILY_HANDOFF_AFTER_FORCE: std::time::Duration = std::time::Duration::from_secs(1);
/// A closing family still exiting is waited for by the coordinator itself, as the close is not
/// visible, so a relaunch waits for it and finds its profile free. Only one still exiting this
/// long before the close's hang watchdog is handed to the custody helper, leaving the
/// coordinator time to finish its own close.
const FAMILY_HANDOFF_BEFORE_WATCHDOG: std::time::Duration = std::time::Duration::from_secs(8);
pub(super) struct PendingProjection {
    pub(super) source: Option<super::source_preparation::Preparation>,
    pub(super) qualification: crate::production::qualification::QualificationIntent,
    pub(super) run: RunKey,
    pub(super) launch: LaunchId,
    pub(super) navigation: Generation,
    pub(super) connection: ConnectionId,
    pub(super) job: Option<OwnedJob<ProjectedEntry, ProjectionFailure>>,
    pub(super) completion: Option<JobCompletion<ProjectedEntry, ProjectionFailure>>,
    pub(super) restart: bool,
    /// A repeated launch's probe of the existing desktop's responsiveness.
    pub(super) probe: super::reactivation::ResponsivenessProbe,
}
pub(super) struct RetainedRecord {
    pub(super) record: Box<Record>,
    pub(super) _storage: MemoryClaim,
}
impl PendingProjection {
    /// Failed source-only preparation retains its original completion until activation disposal.
    /// Its observed terminal and returned frame loan permit shutdown without losing that cause.
    pub(super) fn source_terminal(&self) -> bool {
        self.job.is_none()
            && self.completion.is_none()
            && self.source.as_ref().is_some_and(super::source_preparation::Preparation::settled)
    }
}

impl Record {
    /// Initialize the same bounded run state for original and genuinely admitted recovery starts.
    pub(super) fn new(
        identity: sugarsubstitute_contracts::startup::MainIdentity,
        connection: ConnectionId,
        qualification: crate::production::qualification::QualificationIntent,
        replied: bool,
        restart: bool,
    ) -> Self {
        Self {
            qualification,
            run: identity.run,
            launch: identity.launch,
            navigation: identity.navigation,
            connection,
            projected: None,
            attach: None,
            attached_memory: None,
            attach_failure: None,
            released_attach: None,
            attach_retirement: None,
            start: None,
            profile_predecessor: None,
            parent: None,
            retained_causes: None,
            preparation: None,
            retired: None,
            completed_normal: None,
            forwarded: None,
            ui_suspected: false,
            replied,
            closed: false,
            seed: incident_seed::SeedPreparation::new(),
            seeded: false,
            collection: incident_collection::IncidentCollection::new(),
            failed: None,
            failed_cause: None,
            failed_shutdown: None,
            failed_family_adopted: false,
            pending_desktop_failure: None,
            restart: restart::RestartState::for_projection(restart),
            family_stop: None,
        }
    }
    /// When this closing window family must be revisited: its force and its hand-off. These hold
    /// whatever state its pipe is in, because a window that finished its close can fail to exit.
    pub(super) fn family_deadlines(&self) -> impl Iterator<Item = Moment> + '_ {
        let closing = !self.closed
            && self.retired.is_none()
            && self.start.as_ref().is_some_and(|start| start.ticket.is_some());
        self.family_stop
            .into_iter()
            .flat_map(|budget| [Some(budget.graceful_until), family_handoff_at(budget)])
            .flatten()
            .filter(move |_| closing)
    }
}
/// The window family's stop budget held in `slot`: `role`'s, but forced two seconds after the
/// stop begins at `now` when that is before `role`'s grace. Fixed by the first call, so every
/// later step and wake uses the same force and hand-off times.
/// # Errors
/// Rejects overflowing clocks.
pub(super) fn fixed_family_stop(
    slot: &mut Option<ShutdownBudget>,
    role: ShutdownBudget,
    now: Moment,
) -> Result<ShutdownBudget> {
    if let Some(fixed) = *slot {
        return Ok(fixed);
    }
    let fixed = family_stop_budget(role, now)?;
    *slot = Some(fixed);
    Ok(fixed)
}
/// When a forced family still exiting under `stop` goes to the custody helper: near the close's
/// hang watchdog, and never sooner than a second after its force.
pub(super) fn family_handoff_at(stop: ShutdownBudget) -> Option<Moment> {
    let after_force = stop.graceful_until.checked_add(FAMILY_HANDOFF_AFTER_FORCE).ok()?;
    let near_watchdog = Moment::from_nanos(
        stop.settle_until
            .as_nanos()
            .checked_sub(u64::try_from(FAMILY_HANDOFF_BEFORE_WATCHDOG.as_nanos()).ok()?)?,
    );
    Some(after_force.max(near_watchdog))
}
fn family_stop_budget(role: ShutdownBudget, now: Moment) -> Result<ShutdownBudget> {
    let force = now.checked_add(FINISHED_WINDOW_GRACE)?.min(role.graceful_until).max(role.started);
    Ok(ShutdownBudget { graceful_until: force, ..role })
}
#[cfg(test)]
mod tests {
    use super::*;
    fn at(seconds: u64) -> Moment {
        Moment::from_nanos(seconds * 1_000_000_000)
    }
    /// A window whose stop begins after its close is forced two seconds later, not at the
    /// role's ten-second grace, and never later than that grace or past the total.
    #[test]
    fn finished_window_is_forced_two_seconds_after_its_stop_begins() -> Result<()> {
        let role = ShutdownBudget::new(at(100))?;
        let early = family_stop_budget(role, at(101))?;
        assert_eq!(early.graceful_until, at(103));
        assert_eq!(early.settle_until, role.settle_until, "the total is unchanged");
        early.validate()?;
        // A stop that begins near the role's grace keeps that grace.
        assert_eq!(family_stop_budget(role, at(109))?.graceful_until, role.graceful_until);
        assert_eq!(family_stop_budget(role, at(112))?.graceful_until, role.graceful_until);
        Ok(())
    }
    /// A forced family still exiting is waited for until eight seconds before the watchdog, so
    /// an ordinary slow exit ends inside the coordinator; a later force waits one second.
    #[test]
    fn still_exiting_family_goes_to_the_helper_only_near_the_watchdog() -> Result<()> {
        let role = ShutdownBudget::new(at(100))?;
        let early = family_stop_budget(role, at(101))?;
        assert_eq!(family_handoff_at(early), Some(at(122)));
        let late = ShutdownBudget { graceful_until: at(125), ..role };
        assert_eq!(family_handoff_at(late), Some(at(126)));
        Ok(())
    }
}
