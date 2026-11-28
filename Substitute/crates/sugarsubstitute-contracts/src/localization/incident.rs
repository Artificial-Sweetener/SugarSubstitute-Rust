// SPDX-License-Identifier: AGPL-3.0-or-later
// Copyright (C) 2026 Artificial Sweetener and contributors
//! Complete incident presentation copy selected by the sole supported-locale registry.

mod en;
pub use en::EN;
mod zh_hans;
pub use zh_hans::ZH_HANS;
mod ja;
pub use ja::JA;
mod ko;
pub use ko::KO;
mod es;
pub use es::ES;

/// Placeholder in [`ReportMessages::update_file_name`] for the product the report is about,
/// followed by the version of its update when that is known.
pub const PRODUCT: &str = "{product}";
/// Placeholder in [`ReportMessages::update_file_name`] for the local date, as `YYYY-MM-DD`.
pub const DATE: &str = "{date}";
/// Placeholder in [`ReportMessages::update_file_name`] for the local time, as `HH-MM`.
pub const TIME: &str = "{time}";

/// A calendar date and time of day in the user's time zone.
#[derive(Clone, Copy, Debug, Eq, PartialEq)]
pub struct LocalDateTime {
    /// Four-digit year.
    pub year: u16,
    /// Month, 1 to 12.
    pub month: u8,
    /// Day of the month, 1 to 31.
    pub day: u8,
    /// Hour, 0 to 23.
    pub hour: u8,
    /// Minute, 0 to 59.
    pub minute: u8,
}

/// `template` with [`PRODUCT`] replaced by `product`, [`DATE`] by `now`'s date as `YYYY-MM-DD`
/// and [`TIME`] by its time as `HH-MM`; a name without placeholders is returned unchanged.
pub fn file_name(template: &str, product: &str, now: LocalDateTime) -> String {
    let date = format!("{:04}-{:02}-{:02}", now.year, now.month, now.day);
    let time = format!("{:02}-{:02}", now.hour, now.minute);
    template.replace(PRODUCT, product).replace(DATE, &date).replace(TIME, &time)
}

/// Bind localized native report controls, status and evidence labels.
#[non_exhaustive]
pub struct ReportMessages {
    /// Native incident window title.
    pub title: &'static str,
    /// Locally stored incident explanation, independent of failure classification.
    pub explanation: &'static str,
    /// Explicit existing coordinator/client coverage after fresh-supervisor recovery.
    pub recovery_capture_degraded: &'static str,
    /// Copy redacted text action.
    pub copy: &'static str,
    /// Select local export action.
    pub export: &'static str,
    /// Durable dismissal action.
    pub close: &'static str,
    /// Dismiss and request fresh restart action.
    pub restart: &'static str,
    /// Restart is unavailable; explicit close and normal reopening remain supported.
    pub restart_unavailable: &'static str,
    /// Explicit native memory inclusion consent.
    pub include_dump: &'static str,
    /// Unsanitized sensitive native memory disclosure.
    pub dump_warning: &'static str,
    /// Title of the dialog that saves a crash or start-up report.
    pub save_title: &'static str,
    /// Title of the dialog that exports an update report.
    pub update_save_title: &'static str,
    /// Text export format label.
    pub text_filter: &'static str,
    /// Dump archive format label.
    pub archive_filter: &'static str,
    /// Successful clipboard transfer status.
    pub copied: &'static str,
    /// Successful export status.
    pub exported: &'static str,
    /// Failed clipboard transfer status.
    pub copy_failed: &'static str,
    /// Failed export status.
    pub export_failed: &'static str,
    /// Failed durable acknowledgement status.
    pub ack_failed: &'static str,
    /// Unexplained termination mechanism.
    pub unexplained: &'static str,
    /// An authenticated host error was retained independently of native crash capture.
    pub host_failed: &'static str,
    /// Accepted startup failure mechanism.
    pub startup_failed: &'static str,
    /// Startup cannot continue because the installation was changed by a newer release in a way
    /// this release cannot read; plain words that reinstalling keeps the user's files.
    pub reinstall_needed: &'static str,
    /// Observed Rust panic mechanism.
    pub panic: &'static str,
    /// Observed abort mechanism.
    pub abort: &'static str,
    /// Observed native exception mechanism.
    pub native_fault: &'static str,
    /// Plain sentence for an end that left no reason, shown above the saved-report sentence.
    pub why_unexplained: &'static str,
    /// Plain sentence for a failure the running application reported before it closed.
    pub why_host_failed: &'static str,
    /// Plain sentence for a start that did not finish.
    pub why_startup_failed: &'static str,
    /// Plain sentence for an internal error (a panic or an abort) that closed the application.
    pub why_internal: &'static str,
    /// Plain sentence for a native crash.
    pub why_crashed: &'static str,
    /// Plain sentence for an application that stopped responding and was ended.
    pub why_unresponsive: &'static str,
    /// Explicit unavailable evidence status.
    pub unavailable: &'static str,
    /// Evidence or operation remains pending.
    pub pending: &'static str,
    /// Retained payload disposition.
    pub retained: &'static str,
    /// Discarded payload disposition.
    pub discarded: &'static str,
    /// Bounded text omission marker.
    pub omitted: &'static str,
    /// Build identity label.
    pub build: &'static str,
    /// Committed summary revision label.
    pub revision: &'static str,
    /// Accepted native exit status label.
    pub exit_code: &'static str,
    /// Process exit was not observed; native fault evidence remains independent.
    pub exit_unobserved: &'static str,
    /// Capture availability label.
    pub capture: &'static str,
    /// Actual failing frame label.
    pub symbols: &'static str,
    /// Redacted diagnostic tail label.
    pub diagnostics: &'static str,
    /// Summary eviction count label.
    pub evictions: &'static str,
    /// Quarantined payload disposition, independent of ordinary unavailability.
    pub quarantined: &'static str,
    /// Capture unavailability in the explicit CaptureAbsence declaration order.
    pub capture_absence: [&'static str; 8],
    /// Resolution failure in the explicit SymbolFailure declaration order.
    pub symbol_failure: [&'static str; 8],
    /// Accessible name of the report window close control.
    pub close_window: &'static str,
    /// Reveal the complete report text.
    pub show_report: &'static str,
    /// Collapse the complete report text.
    pub hide_report: &'static str,
    /// Explain a startup failure report.
    pub startup_message: &'static str,
    /// Explain a failure report shown after the window had opened.
    pub stopped_message: &'static str,
    /// Heading of an update failure report.
    pub update_title: &'static str,
    /// Explain that an update failed while the installed version remains usable.
    pub update_message: &'static str,
    /// Version summary label.
    pub version: &'static str,
    /// Update step summary label.
    pub update_phase: &'static str,
    /// Suggested file name when saving an update report; contains [`PRODUCT`], [`DATE`] and [`TIME`].
    pub update_file_name: &'static str,
    /// Heading of a report on a SugarCubes update that failed during start-up.
    pub pack_update_title: &'static str,
    /// Explain that SugarCubes was not updated while the version installed keeps working.
    pub pack_update_message: &'static str,
    /// Accepted startup failure categories in the explicit StartupFailureCode order.
    pub startup_failure: [&'static str; 5],
    /// The plain sentence saying what happened, with `{part}`, `{why}` and `{doing}` filled in
    /// from [`Self::parts`], [`Self::whys`] and [`Self::doings`]; `{doing}` may be empty.
    pub sentence: &'static str,
    /// Which part of SugarSubstitute failed, in [`FailedPart`](crate::incident::FailedPart) order.
    pub parts: [&'static str; 3],
    /// What went wrong, in [`FailureCause`](crate::incident::FailureCause) order.
    pub whys: [&'static str; 11],
    /// What it was doing, in [`FailureActivity`](crate::incident::FailureActivity) order.
    pub doings: [&'static str; 7],
    /// Heading of a report on a failure an earlier run left behind.
    pub previous_title: &'static str,
    /// Asks for an earlier run's report to be sent, and says how.
    pub previous_explanation: &'static str,
    /// Status after an earlier run's report was copied: where to paste it.
    pub previous_copied: &'static str,
    /// [`Self::sentence`] for a failure of an earlier run, with `{when}` it happened.
    pub past_sentence: &'static str,
    /// `{when}` for a failure earlier today, with `{time}`.
    pub today: &'static str,
    /// `{when}` for a failure yesterday, with `{time}`.
    pub yesterday: &'static str,
    /// `{when}` for a failure on an earlier `{date}`, with `{time}`.
    pub on_date: &'static str,
    /// `{date}` in the current year, from `{month}` and `{day}`.
    pub date: &'static str,
    /// `{date}` in another year, from `{month}`, `{day}` and `{year}`.
    pub dated_year: &'static str,
    /// `{month}`, January first.
    pub months: [&'static str; 12],
    /// `{time}` from `{h12}` or `{h24}`, `{mm}` and `{ampm}`.
    pub clock: &'static str,
    /// `{ampm}` before noon.
    pub am: &'static str,
    /// `{ampm}` from noon.
    pub pm: &'static str,
}

/// When an earlier run's failure happened, as the reader says it: today, yesterday or on its date,
/// at its time. `occurred` and `now` are both in the reader's time zone; a failure dated after
/// `now`, as a clock set back leaves, is told by its date.
pub fn occurred_phrase(
    words: &ReportMessages,
    occurred: LocalDateTime,
    now: LocalDateTime,
) -> String {
    let hour12 = match occurred.hour % 12 {
        0 => 12,
        hour => hour,
    };
    let time = words
        .clock
        .replace("{h12}", &hour12.to_string())
        .replace("{h24}", &format!("{:02}", occurred.hour))
        .replace("{mm}", &format!("{:02}", occurred.minute))
        .replace("{ampm}", if occurred.hour < 12 { words.am } else { words.pm });
    let template = match civil_day(now) - civil_day(occurred) {
        0 => words.today,
        1 => words.yesterday,
        _ => words.on_date,
    };
    let date = if occurred.year == now.year { words.date } else { words.dated_year };
    let month = words.months[usize::from(occurred.month.clamp(1, 12) - 1)];
    let date = date
        .replace("{month}", month)
        .replace("{day}", &occurred.day.to_string())
        .replace("{year}", &occurred.year.to_string());
    template.replace("{date}", &date).replace("{time}", &time)
}

/// Days since 1970-01-01 of `at`'s calendar date (Howard Hinnant's algorithm).
fn civil_day(at: LocalDateTime) -> i64 {
    let (month, day) = (i64::from(at.month), i64::from(at.day));
    let year = i64::from(at.year) - i64::from(month <= 2);
    let era = year.div_euclid(400);
    let yoe = year - era * 400;
    let doy = (153 * (month + if month > 2 { -3 } else { 9 }) + 2) / 5 + day - 1;
    let doe = yoe * 365 + yoe / 4 - yoe / 100 + doy;
    era * 146_097 + doe - 719_468
}

impl ReportMessages {
    /// Borrow every owned label for complete-coverage validation.
    pub fn labels(&self) -> [&'static str; 125] {
        [
            self.title,
            self.explanation,
            self.recovery_capture_degraded,
            self.copy,
            self.export,
            self.close,
            self.restart,
            self.restart_unavailable,
            self.include_dump,
            self.dump_warning,
            self.save_title,
            self.update_save_title,
            self.text_filter,
            self.archive_filter,
            self.copied,
            self.exported,
            self.copy_failed,
            self.export_failed,
            self.ack_failed,
            self.unexplained,
            self.host_failed,
            self.startup_failed,
            self.reinstall_needed,
            self.panic,
            self.abort,
            self.native_fault,
            self.why_unexplained,
            self.why_host_failed,
            self.why_startup_failed,
            self.why_internal,
            self.why_crashed,
            self.why_unresponsive,
            self.unavailable,
            self.pending,
            self.retained,
            self.discarded,
            self.omitted,
            self.build,
            self.revision,
            self.exit_code,
            self.exit_unobserved,
            self.capture,
            self.symbols,
            self.diagnostics,
            self.evictions,
            self.quarantined,
            self.capture_absence[0],
            self.capture_absence[1],
            self.capture_absence[2],
            self.capture_absence[3],
            self.capture_absence[4],
            self.capture_absence[5],
            self.capture_absence[6],
            self.capture_absence[7],
            self.symbol_failure[0],
            self.symbol_failure[1],
            self.symbol_failure[2],
            self.symbol_failure[3],
            self.symbol_failure[4],
            self.symbol_failure[5],
            self.symbol_failure[6],
            self.symbol_failure[7],
            self.close_window,
            self.show_report,
            self.hide_report,
            self.startup_message,
            self.stopped_message,
            self.update_title,
            self.update_message,
            self.version,
            self.update_phase,
            self.update_file_name,
            self.pack_update_title,
            self.pack_update_message,
            self.startup_failure[0],
            self.startup_failure[1],
            self.startup_failure[2],
            self.startup_failure[3],
            self.startup_failure[4],
            self.sentence,
            self.parts[0],
            self.parts[1],
            self.parts[2],
            self.whys[0],
            self.whys[1],
            self.whys[2],
            self.whys[3],
            self.whys[4],
            self.whys[5],
            self.whys[6],
            self.whys[7],
            self.whys[8],
            self.whys[9],
            self.whys[10],
            self.doings[0],
            self.doings[1],
            self.doings[2],
            self.doings[3],
            self.doings[4],
            self.doings[5],
            self.doings[6],
            self.previous_title,
            self.previous_explanation,
            self.previous_copied,
            self.past_sentence,
            self.today,
            self.yesterday,
            self.on_date,
            self.date,
            self.dated_year,
            self.months[0],
            self.months[1],
            self.months[2],
            self.months[3],
            self.months[4],
            self.months[5],
            self.months[6],
            self.months[7],
            self.months[8],
            self.months[9],
            self.months[10],
            self.months[11],
            self.clock,
            self.am,
            self.pm,
        ]
    }
}

#[cfg(test)]
mod tests {
    use super::{EN, LocalDateTime, file_name, occurred_phrase};

    const fn at(year: u16, month: u8, day: u8, hour: u8, minute: u8) -> LocalDateTime {
        LocalDateTime { year, month, day, hour, minute }
    }

    /// An earlier run's failure is told as today, yesterday or its date, at its local time, and
    /// every language fills in every part.
    #[test]
    fn an_earlier_failure_is_dated_as_the_reader_says_it() {
        let now = at(2026, 11, 28, 16, 40);
        assert_eq!(occurred_phrase(&EN, at(2026, 11, 28, 15, 12), now), "today at 3:12 PM");
        assert_eq!(occurred_phrase(&EN, at(2026, 11, 27, 0, 5), now), "yesterday at 12:05 AM");
        assert_eq!(
            occurred_phrase(&EN, at(2026, 11, 20, 12, 0), now),
            "on November 20 at 12:00 PM"
        );
        assert_eq!(
            occurred_phrase(&EN, at(2025, 12, 31, 23, 59), at(2026, 1, 1, 9, 0)),
            "yesterday at 11:59 PM"
        );
        assert_eq!(
            occurred_phrase(&EN, at(2025, 12, 30, 9, 7), at(2026, 1, 1, 9, 0)),
            "on December 30, 2025 at 9:07 AM"
        );
        assert_eq!(
            occurred_phrase(&EN, at(2026, 2, 28, 10, 0), at(2026, 3, 1, 10, 0)),
            "yesterday at 10:00 AM"
        );
        // A clock set back leaves a failure dated after now: it is told by its date.
        assert_eq!(occurred_phrase(&EN, at(2026, 11, 29, 8, 0), now), "on November 29 at 8:00 AM");
        for locale in crate::localization::LOCALES {
            for occurred in [at(2026, 11, 28, 15, 12), at(2026, 11, 27, 9, 1), at(2025, 1, 2, 3, 4)]
            {
                let phrase = occurred_phrase(locale.report, occurred, now);
                assert!(!phrase.contains('{') && !phrase.is_empty(), "{}: {phrase}", locale.id);
            }
        }
    }

    #[test]
    fn a_saved_update_report_is_named_for_its_product_and_date_in_every_language() {
        let date = LocalDateTime { year: 2026, month: 11, day: 4, hour: 9, minute: 5 };
        for messages in crate::localization::LOCALES {
            let words = messages.report;
            assert!(!words.save_title.contains("incident"), "{}", messages.id);
            assert_ne!(words.update_save_title, words.save_title, "{}", messages.id);
            let name = file_name(words.update_file_name, "SugarCubes 0.15.6", date);
            assert!(
                name.contains("SugarCubes 0.15.6")
                    && name.contains("2026-11-04")
                    && name.contains("09-05"),
                "{name}"
            );
            assert!(!name.contains('{') && name.ends_with(".txt"), "{name}");
        }
        assert_eq!(
            file_name(EN.update_file_name, "SugarCubes", date),
            "SugarCubes update report 2026-11-04 09-05.txt"
        );
        assert_eq!(
            file_name(EN.update_file_name, "SugarCubes 0.15.6", date),
            "SugarCubes 0.15.6 update report 2026-11-04 09-05.txt"
        );
        assert_eq!(EN.save_title, "Save the report");
        assert_eq!(EN.update_save_title, "Export update report");
        assert_eq!(file_name("report.txt", "SugarCubes", date), "report.txt");
    }
    #[test]
    fn every_registered_locale_has_complete_incident_copy() {
        for locale in super::super::LOCALES {
            assert!(
                locale
                    .report
                    .labels()
                    .iter()
                    .all(|label| !label.is_empty() && !label.contains('\0'))
            );
        }
        assert!(std::ptr::eq(super::super::messages("unknown").report, &super::EN));
    }
}
