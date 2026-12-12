// SPDX-License-Identifier: AGPL-3.0-or-later
// Copyright (C) 2026 Artificial Sweetener and contributors
//! Keep force termination an explicit choice, separate from ordinary shutdown and waiting.
use std::time::Duration;
use sugarsubstitute_contracts::execution::Moment;
use sugarsubstitute_contracts::instance_conflict::{
    ConflictAction, ConflictOperation as Op, ConflictPhase, ConflictView,
};

/// Ordinary shutdown is given this long before ending the previous copy outright is offered.
pub const FORCE_OFFER_DELAY: Duration = Duration::from_secs(15);

#[derive(Clone, Copy, Debug, Eq, PartialEq)]
/// Current conflict-resolution phase; elapsed time alone never authorizes termination.
pub enum Phase {
    /// Verifying actual ownership.
    Checking,
    /// Verified owner awaiting a user decision.
    Ready,
    /// Ordinary shutdown requested at the retained moment of the controller's execution clock.
    Closing(Moment),
    /// Explicit force request in progress.
    Forcing,
    /// An original operation failed; cancellation still retires custody.
    Failed,
    /// Retiring custody; the flag records whether continuation was requested.
    Retiring(bool),
    /// All work retired; the flag records continuation.
    Done(bool),
}
impl Phase {
    /// Offer force only after ordinary shutdown has been given fifteen seconds.
    ///
    /// `now` comes from the same execution clock that stamped [`Phase::Closing`]; a clock that
    /// reads earlier than that stamp never offers force.
    pub fn can_force(self, now: Moment) -> bool {
        matches!(self, Self::Closing(started)
            if now.checked_duration_since(started).is_ok_and(|waited| waited >= FORCE_OFFER_DELAY))
    }
    /// Apply an explicit action and return the native operation it authorizes.
    pub fn choose(&mut self, action: ConflictAction, now: Moment) -> Option<Op> {
        match action {
            ConflictAction::Cancel if *self == Self::Retiring(true) => {
                *self = Self::Retiring(false);
                None
            }
            ConflictAction::Close if *self == Self::Ready => {
                *self = Self::Closing(now);
                Some(Op::Close)
            }
            ConflictAction::Force if self.can_force(now) => {
                *self = Self::Forcing;
                Some(Op::Force)
            }
            ConflictAction::Cancel if !matches!(self, Self::Done(_) | Self::Retiring(_)) => {
                *self = Self::Retiring(false);
                Some(Op::Retire)
            }
            _ => None,
        }
    }
    /// Project the phase a conflict surface presents at `now`, without native authority.
    pub fn view(self, now: Moment) -> ConflictView {
        let phase = match self {
            Self::Checking => ConflictPhase::Checking,
            Self::Ready => ConflictPhase::AwaitingDecision,
            Self::Closing(_) if self.can_force(now) => ConflictPhase::ForceOffered,
            Self::Closing(_) => ConflictPhase::Closing,
            Self::Forcing => ConflictPhase::Forcing,
            Self::Failed => ConflictPhase::Failed,
            Self::Retiring(continuing) => ConflictPhase::Retiring { continuing },
            Self::Done(_) => ConflictPhase::Done,
        };
        ConflictView { phase }
    }
}
#[cfg(test)]
mod tests {
    use super::*;
    fn at(seconds: u64) -> Moment {
        Moment::from_nanos(seconds * 1_000_000_000)
    }
    #[test]
    fn force_requires_verified_owner_normal_close_wait_and_a_separate_choice() {
        for mut phase in [
            Phase::Checking,
            Phase::Ready,
            Phase::Failed,
            Phase::Retiring(false),
            Phase::Done(true),
        ] {
            assert_eq!(phase.choose(ConflictAction::Force, at(100)), None);
        }
        let mut phase = Phase::Ready;
        assert_eq!(phase.choose(ConflictAction::Close, at(1)), Some(Op::Close));
        assert_eq!(phase.choose(ConflictAction::Force, at(15)), None);
        assert!(phase.can_force(at(16)));
        assert!(matches!(phase, Phase::Closing(_)));
        assert_eq!(phase.choose(ConflictAction::Force, at(16)), Some(Op::Force));
        assert_eq!(phase.choose(ConflictAction::Force, at(30)), None);
    }
    #[test]
    fn a_clock_reading_before_the_close_request_never_offers_force() {
        let phase = Phase::Closing(at(20));
        assert!(!phase.can_force(at(5)));
        assert_eq!(phase.view(at(5)).phase, ConflictPhase::Closing);
    }
    #[test]
    fn cancellation_never_implies_termination_or_launch() {
        let now = at(1);
        for mut phase in
            [Phase::Checking, Phase::Ready, Phase::Closing(now), Phase::Forcing, Phase::Failed]
        {
            assert_eq!(phase.choose(ConflictAction::Cancel, now), Some(Op::Retire));
            assert_eq!(phase, Phase::Retiring(false));
            assert_eq!(phase.choose(ConflictAction::Close, now), None);
            assert_eq!(phase.choose(ConflictAction::Force, at(99)), None);
        }
        let mut retiring = Phase::Retiring(true);
        assert_eq!(retiring.choose(ConflictAction::Cancel, now), None);
        assert_eq!(retiring, Phase::Retiring(false));
    }
    #[test]
    fn the_view_names_every_phase_and_offers_only_what_the_phase_permits() {
        let closing = Phase::Closing(at(0));
        let cases = [
            (Phase::Checking, at(0), ConflictPhase::Checking, (false, false, false)),
            (Phase::Ready, at(0), ConflictPhase::AwaitingDecision, (true, false, false)),
            (closing, at(14), ConflictPhase::Closing, (false, false, false)),
            (closing, at(15), ConflictPhase::ForceOffered, (false, true, false)),
            (Phase::Forcing, at(0), ConflictPhase::Forcing, (false, false, false)),
            (Phase::Failed, at(0), ConflictPhase::Failed, (false, false, false)),
            (
                Phase::Retiring(true),
                at(0),
                ConflictPhase::Retiring { continuing: true },
                (false, false, false),
            ),
            (
                Phase::Retiring(false),
                at(0),
                ConflictPhase::Retiring { continuing: false },
                (false, false, false),
            ),
            (Phase::Done(true), at(0), ConflictPhase::Done, (false, false, true)),
        ];
        for (phase, now, expected, (close, force, done)) in cases {
            let view = phase.view(now);
            assert_eq!(view.phase, expected);
            assert_eq!(view.close_enabled(), close, "{expected:?}");
            assert_eq!(view.force_enabled(), force, "{expected:?}");
            assert_eq!(view.done(), done, "{expected:?}");
        }
    }
}
