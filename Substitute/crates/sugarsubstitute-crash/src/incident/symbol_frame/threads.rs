// SPDX-License-Identifier: AGPL-3.0-or-later
// Copyright (C) 2026 Artificial Sweetener and contributors
//! Walk every thread of the same protected committed dump the failing frame came from.
//!
//! The thread list (stream 3) gives each thread's registers and captured stack; the exception
//! stream (6) gives the crashing thread's registers at the fault, which replace the ones its
//! thread record holds. Stacks are read one at a time and only their return addresses are kept.
//! Module names in the dump are kept as display labels only and never used to find a file.
use super::{Read, SymbolFrameError, bounded, u32_at, u64_at};
use crate::incident::{
    IncidentDumpReadLease,
    stack_walk::{DumpModule, ImageBytes, Registers, StackMemory, walk},
};

/// Most threads walked; the crashing thread is always among them.
pub(crate) const MAX_THREADS: usize = 64;
/// Most captured stack bytes read per thread, from its stack pointer up.
const STACK_BYTES: u64 = 128 * 1024;
/// Most bytes of one `CONTEXT` record read.
const CONTEXT_BYTES: usize = 0x100;

/// One thread's walked call stack.
#[derive(Clone, Debug, Eq, PartialEq)]
pub(crate) struct WalkedThread {
    /// Operating-system thread id.
    pub(crate) id: u32,
    /// Whether this thread raised the exception the dump records.
    pub(crate) crashed: bool,
    /// Return addresses, newest first.
    pub(crate) frames: Vec<u64>,
}

/// Every module the dump lists and every thread walked, the crashing thread first.
#[derive(Clone, Debug, Default, Eq, PartialEq)]
pub(crate) struct WalkedThreads {
    /// Modules loaded in the crashed process.
    pub(crate) modules: Vec<DumpModule>,
    /// Walked threads, the crashing thread first.
    pub(crate) threads: Vec<WalkedThread>,
    /// Threads the dump lists beyond [`MAX_THREADS`].
    pub(crate) omitted: usize,
}

impl IncidentDumpReadLease {
    /// Walk every thread of this dump with unwind data from `images`.
    /// # Errors
    /// Rejects malformed headers, directories and records; read failures stay with the lease.
    pub(crate) fn walk_threads(
        &mut self,
        images: &impl ImageBytes,
    ) -> Result<WalkedThreads, SymbolFrameError> {
        let length = self.facts().map_err(SymbolFrameError::Source)?.bytes();
        walk_dump(self, length, images)
    }
}

pub(super) fn walk_dump(
    source: &mut impl Read,
    length: u64,
    images: &impl ImageBytes,
) -> Result<WalkedThreads, SymbolFrameError> {
    let (threads, modules, exception) = streams(source, length)?;
    let modules = read_modules(source, length, modules)?;
    let (offset, size) = threads.ok_or(SymbolFrameError::Corrupt)?;
    if size < 4 {
        return Err(SymbolFrameError::Corrupt);
    }
    let mut count = [0; 4];
    source.bytes(offset, &mut count)?;
    let count = u32_at(&count, 0);
    if u64::from(size) < 4 + u64::from(count) * 48 {
        return Err(SymbolFrameError::Corrupt);
    }
    // The crashing thread's id and its registers at the fault.
    let mut crashed = None;
    if let Some((offset, size)) = exception {
        if size < 168 {
            return Err(SymbolFrameError::Corrupt);
        }
        let mut record = [0; 168];
        source.bytes(offset, &mut record)?;
        let context = read_context(source, length, &record[160..168])?;
        crashed = Some((u32_at(&record, 0), context));
    }
    let mut rows = Vec::new();
    for index in 0..count {
        let mut row = [0; 48];
        source.bytes(offset + 4 + u64::from(index) * 48, &mut row)?;
        rows.push(row);
    }
    // The crashing thread first, then the others in the dump's order.
    rows.sort_by_key(|row| crashed.as_ref().is_none_or(|(id, _)| u32_at(row, 0) != *id));
    let omitted = rows.len().saturating_sub(MAX_THREADS);
    let mut walked = Vec::new();
    for row in rows.iter().take(MAX_THREADS) {
        let id = u32_at(row, 0);
        let fault = crashed.as_ref().filter(|(crashed, _)| *crashed == id);
        let registers = match fault {
            Some((_, registers)) => *registers,
            None => read_context(source, length, &row[40..48])?,
        };
        let stack = read_stack(source, length, row, registers.rsp())?;
        let frames = walk(registers, &stack, &modules, images);
        walked.push(WalkedThread { id, crashed: fault.is_some(), frames });
    }
    Ok(WalkedThreads { modules, threads: walked, omitted })
}

type Stream = Option<(u64, u32)>;

fn streams(
    source: &mut impl Read,
    length: u64,
) -> Result<(Stream, Stream, Stream), SymbolFrameError> {
    let mut header = [0; 32];
    bounded(0, 32, length)?;
    source.bytes(0, &mut header)?;
    if header[..4] != *b"MDMP" || u32_at(&header, 4) & 0xffff != 0xa793 {
        return Err(SymbolFrameError::Corrupt);
    }
    let count = u32_at(&header, 8);
    let directory = u64::from(u32_at(&header, 12));
    if count == 0 || count > 4096 {
        return Err(SymbolFrameError::Corrupt);
    }
    bounded(directory, u64::from(count) * 12, length)?;
    let (mut threads, mut modules, mut exception) = (None, None, None);
    for index in 0..count {
        let mut row = [0; 12];
        source.bytes(directory + u64::from(index) * 12, &mut row)?;
        let (kind, size, offset) = (u32_at(&row, 0), u32_at(&row, 4), u64::from(u32_at(&row, 8)));
        bounded(offset, u64::from(size), length)?;
        let target = match kind {
            3 => &mut threads,
            4 => &mut modules,
            6 => &mut exception,
            _ => continue,
        };
        if target.replace((offset, size)).is_some() {
            return Err(SymbolFrameError::Corrupt);
        }
    }
    Ok((threads, modules, exception))
}

fn read_modules(
    source: &mut impl Read,
    length: u64,
    modules: Stream,
) -> Result<Vec<DumpModule>, SymbolFrameError> {
    let (offset, size) = modules.ok_or(SymbolFrameError::Corrupt)?;
    let mut count = [0; 4];
    if size < 4 {
        return Err(SymbolFrameError::Corrupt);
    }
    source.bytes(offset, &mut count)?;
    let count = u32_at(&count, 0);
    if count > 4096 || u64::from(size) < 4 + u64::from(count) * 108 {
        return Err(SymbolFrameError::Corrupt);
    }
    let mut listed = Vec::new();
    for index in 0..count {
        let mut module = [0; 108];
        source.bytes(offset + 4 + u64::from(index) * 108, &mut module)?;
        listed.push(DumpModule {
            base: u64_at(&module, 0),
            size: u32_at(&module, 8),
            timestamp: u32_at(&module, 16),
            name: module_name(source, length, u64::from(u32_at(&module, 20)))?,
        });
    }
    Ok(listed)
}

/// The module's file name without its folder, as a label; an unreadable name is empty.
fn module_name(source: &mut impl Read, length: u64, at: u64) -> Result<String, SymbolFrameError> {
    let mut size = [0; 4];
    if bounded(at, 4, length).is_err() {
        return Ok(String::new());
    }
    source.bytes(at, &mut size)?;
    let size = u32_at(&size, 0).min(1024);
    if bounded(at + 4, u64::from(size), length).is_err() {
        return Ok(String::new());
    }
    let mut bytes = vec![0; size as usize & !1];
    source.bytes(at + 4, &mut bytes)?;
    let words: Vec<u16> =
        bytes.chunks_exact(2).map(|pair| u16::from_le_bytes([pair[0], pair[1]])).collect();
    let path = String::from_utf16_lossy(&words);
    Ok(path.rsplit(['\\', '/']).next().unwrap_or_default().to_owned())
}

/// Read the registers a `MINIDUMP_LOCATION_DESCRIPTOR` points at.
fn read_context(
    source: &mut impl Read,
    length: u64,
    location: &[u8],
) -> Result<Registers, SymbolFrameError> {
    let (size, at) = (u32_at(location, 0) as usize, u64::from(u32_at(location, 4)));
    if size < CONTEXT_BYTES {
        return Err(SymbolFrameError::Corrupt);
    }
    bounded(at, CONTEXT_BYTES as u64, length)?;
    let mut context = [0; CONTEXT_BYTES];
    source.bytes(at, &mut context)?;
    Registers::from_context(&context).ok_or(SymbolFrameError::Corrupt)
}

/// Read the thread's captured stack from its stack pointer up, at most [`STACK_BYTES`].
fn read_stack(
    source: &mut impl Read,
    length: u64,
    row: &[u8],
    rsp: u64,
) -> Result<StackMemory, SymbolFrameError> {
    let start = u64_at(row, 24);
    let (size, at) = (u64::from(u32_at(row, 32)), u64::from(u32_at(row, 36)));
    let skip = rsp.checked_sub(start).filter(|skip| *skip < size).unwrap_or(0);
    let take = (size - skip).min(STACK_BYTES);
    if take == 0 || bounded(at + skip, take, length).is_err() {
        return Ok(StackMemory::default());
    }
    let mut bytes = vec![0; take as usize];
    // Read in pieces the committed reader accepts; one oversized request fails the whole lease.
    for (index, piece) in bytes.chunks_mut(super::READ_CHUNK).enumerate() {
        source.bytes(at + skip + (index * super::READ_CHUNK) as u64, piece)?;
    }
    Ok(StackMemory { start: start + skip, bytes })
}

#[cfg(test)]
#[path = "threads_tests.rs"]
mod tests;
