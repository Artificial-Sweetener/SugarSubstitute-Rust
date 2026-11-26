// SPDX-License-Identifier: AGPL-3.0-or-later
// Copyright (C) 2026 Artificial Sweetener and contributors
//! Qualify actual formatter bytes and strict closed fields of the relayed refinement record.
use super::*;
use std::{
    error::Error,
    io::Write,
    sync::{Arc, Mutex},
};

const PREFIX: &str =
    "2026-11-26T20:00:00.000000Z  INFO sugarsubstitute::canvas_refinement_diagnostic: ";

#[derive(Clone, Default)]
struct Sink(Arc<Mutex<Vec<u8>>>);
impl Write for Sink {
    fn write(&mut self, bytes: &[u8]) -> std::io::Result<usize> {
        self.0
            .lock()
            .map_err(|_| std::io::Error::other("Fixture sink poisoned"))?
            .extend_from_slice(bytes);
        Ok(bytes.len())
    }
    fn flush(&mut self) -> std::io::Result<()> {
        Ok(())
    }
}

/// The exact line the desktop child's formatter writes for `record`.
fn formatted(record: Record) -> Result<String, Box<dyn Error>> {
    let sink = Sink::default();
    let writer = sink.clone();
    let subscriber = crate::diagnostics::fixture_subscriber(move || writer.clone());
    tracing::subscriber::with_default(subscriber, || record.emit());
    let bytes = sink.0.lock().map_err(|_| "Fixture sink poisoned")?;
    Ok(std::str::from_utf8(&bytes)?.trim_end_matches('\n').to_owned())
}

#[test]
fn refinement_records_survive_the_child_formatter_and_relay() -> Result<(), Box<dyn Error>> {
    for record in [
        Record { shown: 240_000, navigation: 2, detail_jobs: 1 },
        Record { shown: u64::MAX, navigation: u64::MAX, detail_jobs: u64::MAX },
        Record { shown: 0, navigation: 0, detail_jobs: 0 },
    ] {
        let line = formatted(record)?;
        assert!(line.len() <= 512, "{line}");
        assert_eq!(Record::parse(line.as_bytes()), Some(record), "{line}");
    }
    Ok(())
}

#[test]
fn a_watch_times_the_settle_to_the_detail_and_counts_what_ran_meanwhile() {
    let ms = Duration::from_millis;
    let mut watch = RefinementWatch::start(ms(1_000));
    watch.navigation_shown();
    watch.detail_submitted();
    watch.navigation_shown();
    watch.detail_submitted();
    assert_eq!(
        watch.detail_shown(ms(1_350)),
        Record { shown: 350_000, navigation: 2, detail_jobs: 2 }
    );
    // A clock that did not advance, or a detail already on screen at the settle, reads as zero.
    assert_eq!(RefinementWatch::start(ms(5)).detail_shown(ms(4)).shown, 0);
}

#[test]
fn other_targets_schemas_and_extra_fields_are_refused() {
    let good = "operation=\"canvas_refinement\" schema=1 shown_us=3 navigation=1 detail_jobs=2";
    assert!(Record::parse(format!("{PREFIX}{good}").as_bytes()).is_some());
    for line in [
        format!("2026  INFO sugarsubstitute::other: {good}"),
        format!("{PREFIX}{}", good.replace("schema=1", "schema=2")),
        format!("{PREFIX}{good} extra=1"),
        format!("{PREFIX}{}", good.replace("shown_us=3", "shown_us=03")),
        format!("{PREFIX}{}", good.replace("navigation=1", "navigation=-1")),
        format!("{PREFIX}{}", good.replace(" detail_jobs=2", "")),
    ] {
        assert_eq!(Record::parse(line.as_bytes()), None, "{line}");
    }
}
