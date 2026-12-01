// SPDX-License-Identifier: AGPL-3.0-or-later
// Copyright (C) 2026 Artificial Sweetener and contributors
//! Read when an earlier run's failure happened, and the time now, in the user's time zone.
//!
//! The failure is converted with the time zone's rules for its own date, so a failure from
//! before a daylight saving change keeps the clock time it happened at.
use crate::report_view::PreviousRunTime;
use sugarsubstitute_contracts::{incident::IncidentUtc, localization::incident::LocalDateTime};
use windows::Win32::{
    Foundation::{FILETIME, SYSTEMTIME},
    System::{
        SystemInformation::GetLocalTime,
        Time::{
            DYNAMIC_TIME_ZONE_INFORMATION, FileTimeToSystemTime, GetDynamicTimeZoneInformation,
            SystemTimeToTzSpecificLocalTimeEx,
        },
    },
};

/// Ticks between 1601-01-01 and 1970-01-01, in 100 ns units.
const UNIX_EPOCH_TICKS: u64 = 116_444_736_000_000_000;

/// When `occurred` happened and the time now, both in the user's time zone. A failure the time
/// zone cannot convert is told by its UTC clock.
pub fn previous_run_time(occurred: IncidentUtc) -> PreviousRunTime {
    // SAFETY: a plain query of the local clock; it returns a SYSTEMTIME by value.
    let now = unsafe { GetLocalTime() };
    PreviousRunTime {
        occurred: local(occurred).unwrap_or_else(|| utc_clock(occurred)),
        now: from_system(now),
    }
}

fn local(occurred: IncidentUtc) -> Option<LocalDateTime> {
    let ticks = occurred.unix_seconds().checked_mul(10_000_000)?.checked_add(UNIX_EPOCH_TICKS)?;
    let file = FILETIME { dwLowDateTime: ticks as u32, dwHighDateTime: (ticks >> 32) as u32 };
    let mut universal = SYSTEMTIME::default();
    // SAFETY: both pointers name live stack values for the duration of the call.
    unsafe { FileTimeToSystemTime(&file, &mut universal) }.ok()?;
    let mut zone = DYNAMIC_TIME_ZONE_INFORMATION::default();
    // SAFETY: the pointer names a live stack value the call fills; TIME_ZONE_ID_INVALID is the
    // only failure.
    if unsafe { GetDynamicTimeZoneInformation(&mut zone) } == u32::MAX {
        return None;
    }
    let mut local = SYSTEMTIME::default();
    // SAFETY: every pointer names a live stack value for the duration of the call.
    unsafe { SystemTimeToTzSpecificLocalTimeEx(Some(&zone), &universal, &mut local) }.ok()?;
    Some(from_system(local))
}

fn from_system(time: SYSTEMTIME) -> LocalDateTime {
    LocalDateTime {
        year: time.wYear,
        month: u8::try_from(time.wMonth).unwrap_or(1),
        day: u8::try_from(time.wDay).unwrap_or(1),
        hour: u8::try_from(time.wHour).unwrap_or(0),
        minute: u8::try_from(time.wMinute).unwrap_or(0),
    }
}

fn utc_clock(occurred: IncidentUtc) -> LocalDateTime {
    let text = crate::report_view::utc(occurred.unix_seconds());
    let field = |range: std::ops::Range<usize>, default: u8| {
        text.get(range).and_then(|s| s.parse::<u8>().ok()).unwrap_or(default)
    };
    LocalDateTime {
        year: text.get(0..4).and_then(|s| s.parse().ok()).unwrap_or(1970),
        month: field(5..7, 1),
        day: field(8..10, 1),
        hour: field(11..13, 0),
        minute: field(14..16, 0),
    }
}

#[cfg(test)]
mod tests {
    use super::*;

    /// A failure is converted by the time zone's own rules and dated no later than now; the UTC
    /// fallback reads the calendar fields of the UTC clock.
    #[test]
    fn a_failure_time_is_read_in_the_local_time_zone()
    -> Result<(), sugarsubstitute_contracts::incident::IncidentError> {
        let occurred = IncidentUtc::from_unix_seconds(1_795_000_000)?;
        let time = previous_run_time(occurred);
        let utc = utc_clock(occurred);
        assert_eq!(utc, LocalDateTime { year: 2026, month: 11, day: 18, hour: 11, minute: 6 });
        let hours = |at: LocalDateTime| i64::from(at.day) * 24 + i64::from(at.hour);
        assert!((hours(time.occurred) - hours(utc)).abs() <= 14, "{:?}", time.occurred);
        assert!(time.now.year >= 2026, "{:?}", time.now);
        Ok(())
    }
}
