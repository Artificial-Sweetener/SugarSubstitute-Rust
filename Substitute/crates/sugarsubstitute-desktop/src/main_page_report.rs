// SPDX-License-Identifier: AGPL-3.0-or-later
// Copyright (C) 2026 Artificial Sweetener and contributors
//! Read what the browser reports about the page, however long the page made it.
//!
//! The page decides how long its console lines, addresses and names are, and node packs write
//! whole workflows and pictures into them. A report is therefore read as a stream: every text in
//! it is cut to a fixed length and every character outside ASCII is replaced, so its reader needs
//! fixed storage and no text of the page can be too long for it. Identifiers, origins and the
//! diagnostics the application compares are short ASCII and pass through unchanged.

use crate::DesktopError;
use std::io;

/// Characters kept of one text. Far longer than any identifier, origin or compared diagnostic.
pub(crate) const TEXT: usize = 2048;
/// The longest piece written at once: one `\u0000` escape.
const PIECE: usize = 6;

/// One browser report as JSON bytes, read from its native UTF-16 units.
pub(crate) struct PageReport<I> {
    units: I,
    piece: [u8; PIECE],
    piece_read: usize,
    piece_length: usize,
    in_text: bool,
    kept: usize,
}

impl<I: Iterator<Item = u16>> PageReport<I> {
    pub(crate) fn new(units: I) -> Self {
        Self { units, piece: [0; PIECE], piece_read: 0, piece_length: 0, in_text: false, kept: 0 }
    }

    /// Hold one whole character of a text, unless enough of that text was kept already.
    fn keep(&mut self, piece: &[u8]) {
        if self.kept == TEXT {
            return;
        }
        self.kept += 1;
        self.piece[..piece.len()].copy_from_slice(piece);
        self.piece_read = 0;
        self.piece_length = piece.len();
    }

    /// Read one escape whole, so a cut never leaves half of one behind.
    fn escape(&mut self) {
        let Some(kind) = self.units.next().map(ascii) else { return };
        if kind != b'u' {
            return self.keep(&[b'\\', kind]);
        }
        let mut piece = *b"\\u0000";
        for digit in &mut piece[2..] {
            let Some(unit) = self.units.next() else { return };
            *digit = ascii(unit);
        }
        // An escaped character may be half of a pair, which is no character by itself.
        if piece.starts_with(b"\\u00") { self.keep(&piece) } else { self.keep(b"?") }
    }
}

impl<I: Iterator<Item = u16>> Iterator for PageReport<I> {
    type Item = u8;

    fn next(&mut self) -> Option<u8> {
        loop {
            if self.piece_read < self.piece_length {
                self.piece_read += 1;
                return Some(self.piece[self.piece_read - 1]);
            }
            let byte = ascii(self.units.next()?);
            if !self.in_text {
                self.in_text = byte == b'"';
                self.kept = 0;
                return Some(byte);
            }
            match byte {
                b'"' => {
                    self.in_text = false;
                    return Some(byte);
                }
                b'\\' => self.escape(),
                _ => self.keep(&[byte]),
            }
        }
    }
}

impl<I: Iterator<Item = u16>> io::Read for PageReport<I> {
    fn read(&mut self, buffer: &mut [u8]) -> io::Result<usize> {
        let mut count = 0;
        for (slot, byte) in buffer.iter_mut().zip(self) {
            *slot = byte;
            count += 1;
        }
        Ok(count)
    }
}

fn ascii(unit: u16) -> u8 {
    u8::try_from(unit).ok().filter(u8::is_ascii).unwrap_or(b'?')
}

/// Copy a whole report into the queue's admitted storage. Only a report with more fields than the
/// browser's frame and context reports have can be too large for it.
/// # Errors
/// Rejects a report that does not fit, without growing `output`.
pub(crate) fn copy(
    output: &mut String,
    units: impl Iterator<Item = u16>,
) -> Result<(), DesktopError> {
    for byte in PageReport::new(units) {
        if output.len() == output.capacity() {
            return Err(DesktopError::message(
                "copy_page_report",
                "browser report exceeds its admitted storage",
            ));
        }
        output.push(char::from(byte));
    }
    Ok(())
}

#[cfg(test)]
#[path = "main_page_report_tests.rs"]
mod tests;
