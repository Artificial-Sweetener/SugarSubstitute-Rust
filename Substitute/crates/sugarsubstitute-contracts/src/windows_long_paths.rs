// SPDX-License-Identifier: AGPL-3.0-or-later
// Copyright (C) 2026 Artificial Sweetener and contributors
//! Spell Windows paths for child processes so a deep installation starts like a shallow one.
//!
//! A path of 260 or more UTF-16 units reaches Win32 only through the extended-length
//! namespace (`\\?\`). Every executable, working directory, path argument and path-valued
//! environment variable given to a child process is spelled here. The functions are lexical:
//! they perform no filesystem access and establish no identity, containment or trust.
use std::{collections::TryReserveError, error::Error, fmt};

pub mod alias;

const BACKSLASH: u16 = b'\\' as u16;
const SLASH: u16 = b'/' as u16;
const COLON: u16 = b':' as u16;
const DOT: u16 = b'.' as u16;
const SPACE: u16 = b' ' as u16;
const EXTENDED: [u16; 4] = [BACKSLASH, BACKSLASH, b'?' as u16, BACKSLASH];
const UNC: [u16; 4] = [b'U' as u16, b'N' as u16, b'C' as u16, BACKSLASH];

/// Path length, in UTF-16 units, from which Win32 requires the extended-length namespace.
pub const LEGACY_PATH_UNITS: usize = 260;
/// Longest file or folder name, in UTF-16 units, that any Windows namespace represents.
pub const COMPONENT_UNITS: usize = 255;

/// A path that no child-process spelling can represent.
#[derive(Debug)]
pub enum LongPathError {
    /// One file or folder name exceeds [`COMPONENT_UNITS`].
    ComponentTooLong,
    /// A long path is relative, or names a `.` or `..` component the extended namespace
    /// would take literally.
    Unqualified,
    /// Storage for the spelling could not be reserved.
    Allocation(TryReserveError),
}

impl fmt::Display for LongPathError {
    fn fmt(&self, formatter: &mut fmt::Formatter<'_>) -> fmt::Result {
        formatter.write_str(match self {
            Self::ComponentTooLong => "Windows limits each file or folder name to 255 characters",
            Self::Unqualified => "A long Windows path must be absolute and free of dot components",
            Self::Allocation(_) => "Windows path storage allocation failed",
        })
    }
}

impl Error for LongPathError {
    fn source(&self) -> Option<&(dyn Error + 'static)> {
        match self {
            Self::Allocation(cause) => Some(cause),
            _ => None,
        }
    }
}

/// Whether the user-facing spelling of `units` reaches the legacy Win32 path limit.
#[must_use]
pub fn exceeds_legacy_limit(units: &[u16]) -> bool {
    logical_length(units) >= LEGACY_PATH_UNITS
}

/// The user-facing spelling: the path without its namespace prefix, a UNC root restored.
///
/// # Errors
/// Returns the original allocation failure.
pub fn logical(units: &[u16]) -> Result<Vec<u16>, LongPathError> {
    let Some((unc, tail)) = extended_tail(units) else {
        return copied(units, 0);
    };
    let mut path = reserved(tail.len() + 2)?;
    if unc {
        path.extend_from_slice(&[BACKSLASH, BACKSLASH]);
    }
    path.extend_from_slice(tail);
    Ok(path)
}

/// Spell a path for a child process: an executable, a path argument or an environment value.
///
/// A short path keeps ordinary drive or UNC spelling, which child path libraries resolve
/// against a drive root. A path at the legacy limit uses the extended-length namespace. An
/// extended path whose components only that namespace can name keeps its spelling, because
/// removing the prefix can name another file.
///
/// # Errors
/// Rejects a name longer than [`COMPONENT_UNITS`] and a long path that is not fully qualified.
pub fn subprocess_path(units: &[u16]) -> Result<Vec<u16>, LongPathError> {
    components_fit(units)?;
    if let Some((unc, tail)) = extended_tail(units) {
        let body = if unc { tail } else { tail.get(3..).unwrap_or(&[]) };
        return if exceeds_legacy_limit(units) || !ordinary_components(body) {
            copied(units, 0)
        } else {
            logical(units)
        };
    }
    if units.len() < LEGACY_PATH_UNITS { copied(units, 0) } else { extended(units) }
}

/// Spell the executable of a child process. An executable of an installation with an adopted
/// [`alias`] starts through it, so its image path is short. Any other executable keeps an
/// extended spelling it arrived with, and a long ordinary path moves into that namespace.
///
/// # Errors
/// Rejects a name longer than [`COMPONENT_UNITS`] and a long path that is not fully qualified.
pub fn subprocess_executable(units: &[u16]) -> Result<Vec<u16>, LongPathError> {
    components_fit(units)?;
    if let Some(aliased) = alias::image(units) {
        return Ok(aliased);
    }
    if extended_tail(units).is_some() || units.len() < LEGACY_PATH_UNITS {
        copied(units, 0)
    } else {
        extended(units)
    }
}

/// Spell the working directory of a child process.
///
/// `CreateProcessW` refuses a current directory at the legacy limit in either namespace. A
/// deep directory of an installation with an adopted [`alias`] is spelled through it, so the
/// child starts in that directory. Any other deep directory is replaced by its nearest
/// ancestor that fits, so the child still starts inside the same tree and never in an account
/// or system folder.
///
/// # Errors
/// Rejects a name longer than [`COMPONENT_UNITS`] and a long path that is not fully qualified.
pub fn subprocess_working_directory(units: &[u16]) -> Result<Vec<u16>, LongPathError> {
    let spelled = subprocess_path(units)?;
    if !exceeds_legacy_limit(&spelled) {
        return Ok(spelled);
    }
    if let Some(aliased) = alias::short(&spelled, 0) {
        return Ok(aliased);
    }
    let logical = logical(&spelled)?;
    let root = root_length(&logical);
    let mut end = logical.len();
    while end > root {
        end = logical[root..end]
            .iter()
            .rposition(|unit| *unit == BACKSLASH)
            .map_or(root, |index| root + index);
        if end < LEGACY_PATH_UNITS && ordinary_components(&logical[root..end]) {
            break;
        }
    }
    copied(&logical[..end.max(root)], 0)
}

/// Split an extended path into whether it names a UNC share and the units after its prefix.
fn extended_tail(units: &[u16]) -> Option<(bool, &[u16])> {
    let tail = units.strip_prefix(&EXTENDED)?;
    Some(match tail.strip_prefix(&UNC) {
        Some(share) => (true, share),
        None => (false, tail),
    })
}

fn logical_length(units: &[u16]) -> usize {
    extended_tail(units).map_or(units.len(), |(unc, tail)| tail.len() + 2 * usize::from(unc))
}

/// Length of the drive or share root of a logical path, including its separator.
fn root_length(logical: &[u16]) -> usize {
    let Some(share) = logical.strip_prefix(&[BACKSLASH, BACKSLASH]) else {
        return logical.len().min(3);
    };
    let mut separators = share.iter().enumerate().filter(|(_, unit)| **unit == BACKSLASH);
    separators.nth(1).map_or(logical.len(), |(index, _)| index + 3)
}

/// Move a fully qualified ordinary path into the extended-length namespace.
fn extended(units: &[u16]) -> Result<Vec<u16>, LongPathError> {
    let separator = |unit: &u16| *unit == BACKSLASH || *unit == SLASH;
    let (prefix, body): (&[u16], &[u16]) = if units.len() >= 3
        && units[0] < 128
        && (units[0] as u8).is_ascii_alphabetic()
        && units[1] == COLON
        && separator(&units[2])
    {
        (&units[..2], &units[3..])
    } else if units.len() > 2 && separator(&units[0]) && separator(&units[1]) {
        (&UNC[..3], &units[2..])
    } else {
        return Err(LongPathError::Unqualified);
    };
    let mut path = reserved(units.len() + EXTENDED.len() + UNC.len())?;
    path.extend_from_slice(&EXTENDED);
    path.extend_from_slice(prefix);
    let trailing = body.last().is_some_and(separator);
    for component in body.split(separator).filter(|component| !component.is_empty()) {
        if component == [DOT] || component == [DOT, DOT] {
            return Err(LongPathError::Unqualified);
        }
        path.push(BACKSLASH);
        path.extend_from_slice(component);
    }
    if trailing || path.len() == EXTENDED.len() + prefix.len() {
        path.push(BACKSLASH);
    }
    Ok(path)
}

fn components_fit(units: &[u16]) -> Result<(), LongPathError> {
    let extended = units.starts_with(&EXTENDED);
    if units
        .split(|unit| *unit == BACKSLASH || !extended && *unit == SLASH)
        .any(|component| component.len() > COMPONENT_UNITS)
    {
        return Err(LongPathError::ComponentTooLong);
    }
    Ok(())
}

/// Require ordinary Win32 component semantics, including reserved DOS device names.
fn ordinary_components(body: &[u16]) -> bool {
    if body.is_empty() {
        return true;
    }
    let mut components = body.split(|unit| *unit == BACKSLASH).peekable();
    while let Some(component) = components.next() {
        if component.is_empty() {
            return components.peek().is_none();
        }
        if matches!(component.last(), Some(&DOT | &SPACE)) || device(component) {
            return false;
        }
    }
    true
}

/// Preserve components that ordinary Win32 would interpret as a DOS device.
fn device(component: &[u16]) -> bool {
    let stem = component.split(|unit| *unit == DOT).next().unwrap_or(component);
    let end = stem.iter().rposition(|unit| *unit != SPACE).map_or(0, |index| index + 1);
    let stem = &stem[..end];
    ["CON", "PRN", "AUX", "NUL", "CLOCK$", "CONIN$", "CONOUT$"]
        .iter()
        .any(|name| equal_ascii(stem, name.as_bytes()))
        || stem.len() == 4
            && (equal_ascii(&stem[..3], b"COM") || equal_ascii(&stem[..3], b"LPT"))
            && matches!(stem[3], 49..=57 | 0xb9 | 0xb2 | 0xb3)
}

/// Compare an uppercase ASCII device name without changing UTF-16 filename units.
fn equal_ascii(units: &[u16], ascii: &[u8]) -> bool {
    units.len() == ascii.len()
        && units.iter().zip(ascii).all(|(unit, byte)| {
            *unit == u16::from(*byte) || *unit == u16::from(byte.to_ascii_lowercase())
        })
}

fn reserved(units: usize) -> Result<Vec<u16>, LongPathError> {
    let mut buffer = Vec::new();
    buffer.try_reserve_exact(units).map_err(LongPathError::Allocation)?;
    Ok(buffer)
}

fn copied(units: &[u16], extra: usize) -> Result<Vec<u16>, LongPathError> {
    let mut buffer = reserved(units.len() + extra)?;
    buffer.extend_from_slice(units);
    Ok(buffer)
}

#[cfg(test)]
mod tests;
