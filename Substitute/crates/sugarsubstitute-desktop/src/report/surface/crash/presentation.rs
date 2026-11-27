// SPDX-License-Identifier: AGPL-3.0-or-later
// Copyright (C) 2026 Artificial Sweetener and contributors
//! What the crash report window shows: its heading and the plain explanation of what happened.
use super::*;

impl ReportPresentation {
    /// A previous run ended abnormally: heading, explanation and the full redacted report.
    /// The report's second line says in plain words what happened; it is the explanation
    /// shown beneath the heading, and the general one stands in for a report without it.
    pub(in crate::report) fn crash(copy: &'static Messages, details: String) -> Self {
        let message = details
            .lines()
            .nth(1)
            .filter(|line| line.ends_with(copy.report.explanation))
            .unwrap_or(copy.report.explanation)
            .to_owned();
        Self::new(
            ReportContent {
                kind: ReportKind::Crash,
                severity: ReportSeverity::Error,
                window_title: copy.report.title.to_owned(),
                title: copy.report.title.to_owned(),
                message,
                summary: Vec::new(),
                has_details: true,
            },
            Some(details),
            copy,
        )
    }
}
