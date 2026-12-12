// SPDX-License-Identifier: AGPL-3.0-or-later
// Copyright (C) 2026 Artificial Sweetener and contributors
//! Remove the person from an exported memory dump while keeping what diagnoses the crash.
//!
//! A minidump carries the failing process's threads, their stacks and registers, its module list
//! and the memory around them, and also its environment block and paths inside the person's
//! profile. Each removed character is overwritten in place with `*`, so the dump's structure,
//! offsets, stacks and registers stay valid. Removed, in ASCII and UTF-16 text alike: every
//! environment variable's value (names are kept), the profile folder and account name, the
//! account segment of any user-profile path, and credential values.
use super::{ReportExportCause as E, ReportExportCode as C};
use sugarsubstitute_contracts::diagnostics::{
    DIAGNOSTIC_CREDENTIAL_WORDS, PROFILE_ROOTS, Scrubber,
};

/// Bytes read on each side of a streamed chunk, so a match across its edge is still found.
pub(super) const OVERLAP: usize = 1024;
/// The character every removed character becomes.
const STAR: u16 = b'*' as u16;
/// Longest account name, in characters, removed after a profile root.
const NAME_UNITS: usize = 64;
/// Longest credential value, in characters, removed after its word.
const VALUE_UNITS: usize = 256;
/// Longest environment block read while planning.
const ENVIRONMENT_BYTES: u64 = 1 << 20;
const SIGNATURE: u32 = 0x504D_444D;
const THREAD_LIST: u32 = 3;
const MEMORY_LIST: u32 = 5;
const SYSTEM_INFO: u32 = 7;
const MEMORY64_LIST: u32 = 9;
const AMD64: u16 = 9;
const ARM64: u16 = 12;
/// Offsets of the 64-bit Windows TEB → PEB → process parameters → environment chain.
const TEB_PEB: u64 = 0x60;
const PEB_PARAMETERS: u64 = 0x20;
const PARAMETERS_ENVIRONMENT: u64 = 0x80;

/// What one dump has removed when it is exported.
pub(super) struct Redaction {
    /// Private words, lowercase, removed wherever they appear.
    terms: Vec<Vec<u16>>,
    /// File ranges `[start, end)` holding environment values.
    environment: Vec<(u64, u64)>,
}

impl Redaction {
    /// Plan the redaction of a dump of `size` bytes read through `read`, which fills its whole
    /// buffer from a file offset.
    /// # Errors
    /// A file that is not a 64-bit Windows minidump is refused: what it holds is unknown.
    pub(super) fn plan(
        size: u64,
        scrubber: &Scrubber,
        read: &mut impl FnMut(u64, &mut [u8]) -> Result<(), E>,
    ) -> Result<Self, E> {
        let mut terms: Vec<Vec<u16>> = Vec::new();
        for term in [scrubber.home(), scrubber.account()].into_iter().flatten() {
            let units: Vec<u16> = term.to_lowercase().encode_utf16().collect();
            if units.len() >= 3 && units.len() * 2 <= OVERLAP {
                terms.push(units);
            }
        }
        let dump = Dump::read(size, read)?;
        Ok(Self { terms, environment: dump.environment(read)? })
    }

    /// Redact `window`, whose first byte is at file offset `start`.
    pub(super) fn apply(&self, start: u64, window: &mut [u8]) {
        let end = start + window.len() as u64;
        for &(value, value_end) in &self.environment {
            // Values are UTF-16: every unit becomes `*` (0x2A 0x00).
            for at in value.max(start)..value_end.min(end) {
                window[(at - start) as usize] = if (at - value) % 2 == 0 { b'*' } else { 0 };
            }
        }
        for width in [Width::Narrow, Width::Wide] {
            redact(window, width, &self.terms);
        }
    }

    /// File ranges holding environment values, for tests.
    #[cfg(test)]
    pub(super) fn environment(&self) -> &[(u64, u64)] {
        &self.environment
    }
}

/// How text is stored: one byte per character (ASCII/UTF-8) or UTF-16LE.
#[derive(Clone, Copy)]
enum Width {
    Narrow,
    Wide,
}
impl Width {
    const fn bytes(self) -> usize {
        match self {
            Self::Narrow => 1,
            Self::Wide => 2,
        }
    }
    /// The lowercase character unit at `at`, or None past the end or for a wide unit that is
    /// not a character.
    fn unit(self, window: &[u8], at: usize) -> Option<u16> {
        let unit = match self {
            Self::Narrow => u16::from(*window.get(at)?),
            Self::Wide => u16::from_le_bytes([*window.get(at)?, *window.get(at + 1)?]),
        };
        Some(if (u16::from(b'A')..=u16::from(b'Z')).contains(&unit) { unit + 32 } else { unit })
    }
    fn star(self, window: &mut [u8], at: usize) {
        match self {
            Self::Narrow => window[at] = STAR as u8,
            Self::Wide => window[at..at + 2].copy_from_slice(&STAR.to_le_bytes()),
        }
    }
}

/// Whether `pattern` (lowercase units) is stored at `at`.
fn matches(window: &[u8], width: Width, at: usize, pattern: &[u16]) -> bool {
    pattern
        .iter()
        .enumerate()
        .all(|(index, unit)| width.unit(window, at + index * width.bytes()) == Some(*unit))
}

fn units(text: &str) -> Vec<u16> {
    text.encode_utf16().collect()
}

/// Star private terms, profile account segments and credential values stored at `width`.
fn redact(window: &mut [u8], width: Width, terms: &[Vec<u16>]) {
    let roots: Vec<Vec<u16>> = PROFILE_ROOTS.iter().map(|root| units(root)).collect();
    let words: Vec<Vec<u16>> = DIAGNOSTIC_CREDENTIAL_WORDS
        .iter()
        .map(|word| units(word))
        .chain([units("bearer ")])
        .collect();
    let step = width.bytes();
    let mut at = 0;
    while at < window.len() {
        let mut advanced = false;
        for term in terms {
            if matches(window, width, at, term) {
                for index in 0..term.len() {
                    width.star(window, at + index * step);
                }
                at += term.len() * step;
                advanced = true;
                break;
            }
        }
        if advanced {
            continue;
        }
        if let Some(root) = roots.iter().find(|root| matches(window, width, at, root)) {
            at = star_account(window, width, at + root.len() * step);
            continue;
        }
        if let Some(word) = words
            .iter()
            .filter(|word| matches(window, width, at, word))
            .max_by_key(|word| word.len())
        {
            at = star_credential(window, width, at + word.len() * step, word.ends_with(&[32]));
            continue;
        }
        at += 1;
    }
}

/// Star the account segment after a profile root, except `Public`; returns where it ends.
fn star_account(window: &mut [u8], width: Width, start: usize) -> usize {
    let step = width.bytes();
    let mut end = start;
    while (end - start) / step < NAME_UNITS {
        match width.unit(window, end) {
            Some(unit) if !is_path_end(unit) => end += step,
            _ => break,
        }
    }
    let public = (end - start) / step == 6 && matches(window, width, start, &units("public"));
    if end > start && !public {
        let mut at = start;
        while at < end {
            width.star(window, at);
            at += step;
        }
    }
    end.max(start + step)
}

/// Star a credential value after its word (`token=…`, `Bearer …`); returns where it ends.
fn star_credential(window: &mut [u8], width: Width, start: usize, bearer: bool) -> usize {
    let step = width.bytes();
    let skip = |window: &[u8], mut at: usize| {
        while matches!(width.unit(window, at), Some(9 | 32 | 34 | 39 | 96)) {
            at += step;
        }
        at
    };
    let mut value = start;
    if !bearer {
        value = skip(window, value);
        if !matches!(width.unit(window, value), Some(61 | 58)) {
            return start;
        }
        value = skip(window, value + step);
    }
    let quote = width.unit(window, value - step).filter(|unit| matches!(unit, 34 | 39 | 96));
    if quote.is_none() {
        for scheme in ["bearer ", "basic ", "digest "] {
            if matches(window, width, value, &units(scheme)) {
                value = skip(window, value + step * scheme.len());
                break;
            }
        }
    }
    let mut end = value;
    while (end - value) / step < VALUE_UNITS {
        match width.unit(window, end) {
            Some(unit)
                if quote
                    .map_or_else(|| !is_value_end(unit), |quote| unit != quote && unit != 0) =>
            {
                width.star(window, end);
                end += step;
            }
            _ => break,
        }
    }
    end.max(start)
}

fn is_path_end(unit: u16) -> bool {
    matches!(unit, 0 | 9 | 10 | 13 | 32 | 34 | 39 | 44 | 47 | 59 | 92) || unit < 32
}

fn is_value_end(unit: u16) -> bool {
    unit < 33 || matches!(unit, 34 | 38 | 39 | 44 | 59)
}

/// The parts of a minidump that locate its environment block.
struct Dump {
    /// Captured memory: virtual start, length and file offset.
    memory: Vec<(u64, u64, u64)>,
    /// Each thread's environment block address (TEB).
    tebs: Vec<u64>,
}

impl Dump {
    fn read(size: u64, read: &mut impl FnMut(u64, &mut [u8]) -> Result<(), E>) -> Result<Self, E> {
        let refused = || E::Rejected(C::Dump);
        let header = bytes::<16>(read, 0)?;
        if u32_at(&header, 0) != SIGNATURE || size < 32 {
            return Err(refused());
        }
        let (count, directory) = (u32_at(&header, 8), u64::from(u32_at(&header, 12)));
        if count > 4096 || directory + u64::from(count) * 12 > size {
            return Err(refused());
        }
        let mut dump = Self { memory: Vec::new(), tebs: Vec::new() };
        let mut architecture = None;
        for index in 0..u64::from(count) {
            let entry = bytes::<12>(read, directory + index * 12)?;
            let (kind, length, at) =
                (u32_at(&entry, 0), u64::from(u32_at(&entry, 4)), u64::from(u32_at(&entry, 8)));
            if at + length > size {
                return Err(refused());
            }
            match kind {
                SYSTEM_INFO if length >= 2 => {
                    architecture = Some(u16::from_le_bytes(bytes::<2>(read, at)?));
                }
                THREAD_LIST if length >= 4 => {
                    let threads = u64::from(u32_at(&bytes::<4>(read, at)?, 0));
                    if 4 + threads * 48 > length {
                        return Err(refused());
                    }
                    for thread in 0..threads {
                        dump.tebs.push(u64_at(&bytes::<8>(read, at + 4 + thread * 48 + 16)?, 0));
                    }
                }
                MEMORY_LIST if length >= 4 => {
                    let ranges = u64::from(u32_at(&bytes::<4>(read, at)?, 0));
                    if 4 + ranges * 16 > length {
                        return Err(refused());
                    }
                    for range in 0..ranges {
                        let descriptor = bytes::<16>(read, at + 4 + range * 16)?;
                        dump.memory.push((
                            u64_at(&descriptor, 0),
                            u64::from(u32_at(&descriptor, 8)),
                            u64::from(u32_at(&descriptor, 12)),
                        ));
                    }
                }
                MEMORY64_LIST if length >= 16 => {
                    let list = bytes::<16>(read, at)?;
                    let (ranges, mut offset) = (u64_at(&list, 0), u64_at(&list, 8));
                    if 16 + ranges.saturating_mul(16) > length {
                        return Err(refused());
                    }
                    for range in 0..ranges {
                        let descriptor = bytes::<16>(read, at + 16 + range * 16)?;
                        let length = u64_at(&descriptor, 8);
                        dump.memory.push((u64_at(&descriptor, 0), length, offset));
                        offset = offset.saturating_add(length);
                    }
                }
                _ => {}
            }
        }
        if !matches!(architecture, Some(AMD64 | ARM64))
            || dump.memory.iter().any(|&(_, length, at)| at.saturating_add(length) > size)
        {
            return Err(refused());
        }
        Ok(dump)
    }

    /// File offset and captured length from virtual address `address`.
    fn locate(&self, address: u64) -> Option<(u64, u64)> {
        self.memory.iter().find_map(|&(start, length, at)| {
            (start <= address && address < start.saturating_add(length))
                .then(|| (at + address - start, start + length - address))
        })
    }

    fn pointer(
        &self,
        address: u64,
        read: &mut impl FnMut(u64, &mut [u8]) -> Result<(), E>,
    ) -> Result<Option<u64>, E> {
        match self.locate(address) {
            Some((at, available)) if available >= 8 => Ok(Some(u64_at(&bytes::<8>(read, at)?, 0))),
            _ => Ok(None),
        }
    }

    /// The file ranges of every environment value, found through the first thread whose
    /// TEB → PEB → process parameters chain was captured. A dump that captured none of that
    /// chain holds no environment block: Windows dump writers find it only through it.
    fn environment(
        &self,
        read: &mut impl FnMut(u64, &mut [u8]) -> Result<(), E>,
    ) -> Result<Vec<(u64, u64)>, E> {
        for &teb in &self.tebs {
            let Some(peb) = self.pointer(teb + TEB_PEB, read)? else { continue };
            let Some(parameters) = self.pointer(peb + PEB_PARAMETERS, read)? else { continue };
            let Some(block) = self.pointer(parameters + PARAMETERS_ENVIRONMENT, read)? else {
                continue;
            };
            let Some((at, available)) = self.locate(block) else { return Ok(Vec::new()) };
            let mut bytes = vec![0; available.min(ENVIRONMENT_BYTES) as usize & !1];
            for (index, piece) in bytes.chunks_mut(super::stream::CHUNK).enumerate() {
                read(at + (index * super::stream::CHUNK) as u64, piece)?;
            }
            return Ok(values(&bytes, at));
        }
        Ok(Vec::new())
    }
}

/// The file ranges of the values in a UTF-16 `NAME=value\0…\0\0` block at file offset `at`.
fn values(block: &[u8], at: u64) -> Vec<(u64, u64)> {
    let units: Vec<u16> =
        block.chunks_exact(2).map(|pair| u16::from_le_bytes([pair[0], pair[1]])).collect();
    let mut ranges = Vec::new();
    let mut start = 0;
    while start < units.len() && units[start] != 0 {
        let end = units[start..]
            .iter()
            .position(|unit| *unit == 0)
            .map_or(units.len(), |end| start + end);
        // A name may itself begin with `=` (`=C:=C:\…`); the value follows the next one.
        if let Some(sign) = units[start + 1..end].iter().position(|unit| *unit == u16::from(b'=')) {
            let value = start + 1 + sign + 1;
            if value < end {
                ranges.push((at + value as u64 * 2, at + end as u64 * 2));
            }
        }
        start = end + 1;
    }
    ranges
}

fn bytes<const N: usize>(
    read: &mut impl FnMut(u64, &mut [u8]) -> Result<(), E>,
    at: u64,
) -> Result<[u8; N], E> {
    let mut out = [0; N];
    read(at, &mut out)?;
    Ok(out)
}

fn u32_at(bytes: &[u8], at: usize) -> u32 {
    u32::from_le_bytes([bytes[at], bytes[at + 1], bytes[at + 2], bytes[at + 3]])
}

fn u64_at(bytes: &[u8], at: usize) -> u64 {
    let mut out = [0; 8];
    out.copy_from_slice(&bytes[at..at + 8]);
    u64::from_le_bytes(out)
}

#[cfg(test)]
#[path = "redaction/tests.rs"]
mod tests;
