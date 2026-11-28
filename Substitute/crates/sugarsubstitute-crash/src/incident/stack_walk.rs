// SPDX-License-Identifier: AGPL-3.0-or-later
// Copyright (C) 2026 Artificial Sweetener and contributors
//! Walk one x64 thread's call stack from a minidump: its captured registers, its captured stack
//! memory and the unwind data of the images it ran in.
//!
//! Unwinding follows the x64 exception-handling rules Windows itself applies: the function's
//! `RUNTIME_FUNCTION` in the image's exception directory names its `UNWIND_INFO`, whose codes
//! undo the prolog (pushes, allocations, the frame register, saved registers and machine
//! frames), chained entries continue the same undo, and a function without an entry is a leaf
//! whose return address is on top of the stack. Image bytes come from [`ImageBytes`], never from
//! a path the dump names; stack bytes come from the dump alone.

/// Most frames walked per thread.
pub(crate) const MAX_FRAMES: usize = 32;

/// One module the dump lists: where it was loaded and which build it was.
#[derive(Clone, Debug, Eq, PartialEq)]
pub(crate) struct DumpModule {
    /// Load address in the crashed process.
    pub(crate) base: u64,
    /// `SizeOfImage` from the dump.
    pub(crate) size: u32,
    /// `TimeDateStamp` from the dump.
    pub(crate) timestamp: u32,
    /// File name without its folder, for display only; never used to find a file.
    pub(crate) name: String,
}
impl DumpModule {
    /// Whether `address` lies inside this module.
    pub(crate) fn contains(&self, address: u64) -> bool {
        address >= self.base && address - self.base < u64::from(self.size)
    }
}

/// The sixteen integer registers in x64 unwind numbering (RAX, RCX, RDX, RBX, RSP, RBP, RSI,
/// RDI, R8–R15) and the instruction pointer.
#[derive(Clone, Copy, Debug, Default, Eq, PartialEq)]
pub(crate) struct Registers {
    /// Integer registers by unwind register number.
    pub(crate) integer: [u64; 16],
    /// Instruction pointer.
    pub(crate) rip: u64,
}
impl Registers {
    const RSP: usize = 4;

    /// Read the registers from an x64 `CONTEXT` record; `None` when it is too short.
    pub(crate) fn from_context(context: &[u8]) -> Option<Self> {
        // CONTEXT keeps RAX..R15 in unwind order from offset 0x78, then RIP at 0xF8.
        if context.len() < 0x100 {
            return None;
        }
        let mut integer = [0; 16];
        for (index, value) in integer.iter_mut().enumerate() {
            *value = le64(context, 0x78 + index * 8)?;
        }
        Some(Self { integer, rip: le64(context, 0xF8)? })
    }

    /// Stack pointer.
    pub(crate) const fn rsp(&self) -> u64 {
        self.integer[Self::RSP]
    }
}

/// The captured stack memory of one thread.
#[derive(Clone, Debug, Default, Eq, PartialEq)]
pub(crate) struct StackMemory {
    /// Address of the first captured byte.
    pub(crate) start: u64,
    /// The captured bytes.
    pub(crate) bytes: Vec<u8>,
}
impl StackMemory {
    fn u64_at(&self, address: u64) -> Option<u64> {
        let offset = usize::try_from(address.checked_sub(self.start)?).ok()?;
        le64(&self.bytes, offset)
    }
}

/// Bytes of a loaded image by relative virtual address, from a source the walker trusts.
pub(crate) trait ImageBytes {
    /// Fill `output` from `module`'s image at `rva`; `false` when the image or range is not
    /// available.
    fn read(&self, module: &DumpModule, rva: u32, output: &mut [u8]) -> bool;
}

/// The return addresses of one thread, newest first, starting with its instruction pointer.
pub(crate) fn walk(
    registers: Registers,
    stack: &StackMemory,
    modules: &[DumpModule],
    images: &impl ImageBytes,
) -> Vec<u64> {
    let mut frames = vec![registers.rip];
    let mut current = registers;
    while frames.len() < MAX_FRAMES {
        let Some(next) = step(current, frames.len() == 1, stack, modules, images) else { break };
        if next.rip == 0 || next.rsp() <= current.rsp() {
            break;
        }
        frames.push(next.rip);
        current = next;
    }
    frames
}

/// Undo one frame. A caller's return address points after its call, possibly past the end of
/// its function, so callers are looked up one byte back.
fn step(
    registers: Registers,
    first: bool,
    stack: &StackMemory,
    modules: &[DumpModule],
    images: &impl ImageBytes,
) -> Option<Registers> {
    let pc = if first { registers.rip } else { registers.rip.checked_sub(1)? };
    let module = modules.iter().find(|module| module.contains(pc))?;
    let rva = u32::try_from(pc - module.base).ok()?;
    let mut next = registers;
    match function_entry(module, rva, images)? {
        Some(function) => {
            let offset = rva - function.begin;
            if !undo(function.unwind, Some(offset), &mut next, stack, module, images, 0)? {
                pop_return(&mut next, stack)?;
            }
        }
        // A function without an unwind entry is a leaf: its return address is on top.
        None => pop_return(&mut next, stack)?,
    }
    Some(next)
}

fn pop_return(registers: &mut Registers, stack: &StackMemory) -> Option<()> {
    registers.rip = stack.u64_at(registers.rsp())?;
    registers.integer[Registers::RSP] = registers.rsp().checked_add(8)?;
    Some(())
}

#[derive(Clone, Copy)]
struct Function {
    begin: u32,
    unwind: u32,
}

/// The function entry covering `rva`: `Some(None)` when the image has no entry for it (a leaf),
/// `None` when the image cannot be read.
fn function_entry(
    module: &DumpModule,
    rva: u32,
    images: &impl ImageBytes,
) -> Option<Option<Function>> {
    let mut dos = [0; 64];
    if !images.read(module, 0, &mut dos) || dos[..2] != *b"MZ" {
        return None;
    }
    let pe = le32(&dos, 0x3C)?;
    // PE32+ optional header: the exception directory is data directory 3.
    let mut header = [0; 24 + 240];
    if !images.read(module, pe, &mut header)
        || header[..4] != *b"PE\0\0"
        || le16(&header, 24)? != 0x20B
    {
        return None;
    }
    let directory = 24 + 112 + 3 * 8;
    let (table, size) = (le32(&header, directory)?, le32(&header, directory + 4)?);
    let count = size / 12;
    let (mut low, mut high) = (0, count);
    while low < high {
        let middle = low + (high - low) / 2;
        let mut entry = [0; 12];
        if !images.read(module, table.checked_add(middle * 12)?, &mut entry) {
            return None;
        }
        let (begin, end, unwind) = (le32(&entry, 0)?, le32(&entry, 4)?, le32(&entry, 8)?);
        if rva < begin {
            high = middle;
        } else if rva >= end {
            low = middle + 1;
        } else {
            return Some(Some(Function { begin, unwind }));
        }
    }
    Some(None)
}

/// Apply one `UNWIND_INFO` and any chained after it. `prolog` is the offset into the function
/// for the primary entry (only the prolog codes already executed apply) and `None` for a chained
/// one (all apply). Returns whether a machine frame set the return address itself.
fn undo(
    unwind: u32,
    prolog: Option<u32>,
    registers: &mut Registers,
    stack: &StackMemory,
    module: &DumpModule,
    images: &impl ImageBytes,
    depth: u32,
) -> Option<bool> {
    if depth > 32 {
        return None;
    }
    let mut header = [0; 4];
    if !images.read(module, unwind, &mut header) {
        return None;
    }
    let flags = header[0] >> 3;
    let prolog_size = u32::from(header[1]);
    let count = usize::from(header[2]);
    let frame_register = usize::from(header[3] & 0x0F);
    let frame_offset = u64::from(header[3] >> 4) * 16;
    let mut codes = vec![0; count * 2];
    if !images.read(module, unwind + 4, &mut codes) {
        return None;
    }
    let slot = |index: usize| le16(&codes, index * 2);
    // Codes record where in the prolog they took effect; one not reached yet is skipped.
    let applies = |index: usize| -> Option<bool> {
        let offset = u32::from(slot(index)? & 0xFF);
        Some(prolog.is_none_or(|at| at >= prolog_size || offset <= at))
    };
    let frame = if frame_register == 0 {
        registers.rsp()
    } else {
        let set = (0..count).find(|index| slot(*index).is_some_and(|code| (code >> 8) & 0xF == 3));
        match set {
            Some(index) if applies(index)? => {
                registers.integer[frame_register].checked_sub(frame_offset)?
            }
            _ => registers.rsp(),
        }
    };
    let mut index = 0;
    while index < count {
        let code = slot(index)?;
        let operation = (code >> 8) & 0xF;
        let info = usize::from(code >> 12);
        let size = match operation {
            1 if info == 0 => 2,
            1 => 3,
            4 | 8 => 2,
            5 | 9 => 3,
            6 => 2,
            7 => 3,
            _ => 1,
        };
        if applies(index)? {
            match operation {
                0 => {
                    registers.integer[info] = stack.u64_at(registers.rsp())?;
                    registers.integer[Registers::RSP] = registers.rsp().checked_add(8)?;
                }
                1 => {
                    let bytes = if info == 0 {
                        u64::from(slot(index + 1)?) * 8
                    } else {
                        u64::from(slot(index + 1)?) | u64::from(slot(index + 2)?) << 16
                    };
                    registers.integer[Registers::RSP] = registers.rsp().checked_add(bytes)?;
                }
                2 => {
                    let bytes = (u64::from(code >> 12) + 1) * 8;
                    registers.integer[Registers::RSP] = registers.rsp().checked_add(bytes)?;
                }
                3 => registers.integer[Registers::RSP] = frame,
                4 => {
                    let at = frame.checked_add(u64::from(slot(index + 1)?) * 8)?;
                    registers.integer[info] = stack.u64_at(at)?;
                }
                5 => {
                    let offset = u64::from(slot(index + 1)?) | u64::from(slot(index + 2)?) << 16;
                    registers.integer[info] = stack.u64_at(frame.checked_add(offset)?)?;
                }
                10 => {
                    // A machine frame: the interrupted context's RIP and RSP are on the stack,
                    // after an error code when `info` is 1.
                    let top = registers.rsp().checked_add(if info == 1 { 8 } else { 0 })?;
                    registers.rip = stack.u64_at(top)?;
                    registers.integer[Registers::RSP] = stack.u64_at(top.checked_add(24)?)?;
                    return Some(true);
                }
                // Saved XMM registers, epilog descriptions and spare slots change no integer
                // register.
                _ => {}
            }
        }
        index += size;
    }
    if flags & 0x4 != 0 {
        // The chained RUNTIME_FUNCTION follows the codes, padded to an even count.
        let chained = unwind + 4 + u32::try_from((count + 1) & !1).ok()? * 2;
        let mut entry = [0; 12];
        if !images.read(module, chained, &mut entry) {
            return None;
        }
        return undo(le32(&entry, 8)?, None, registers, stack, module, images, depth + 1);
    }
    Some(false)
}

fn le16(bytes: &[u8], offset: usize) -> Option<u16> {
    Some(u16::from_le_bytes(bytes.get(offset..offset + 2)?.try_into().ok()?))
}
fn le32(bytes: &[u8], offset: usize) -> Option<u32> {
    Some(u32::from_le_bytes(bytes.get(offset..offset + 4)?.try_into().ok()?))
}
fn le64(bytes: &[u8], offset: usize) -> Option<u64> {
    Some(u64::from_le_bytes(bytes.get(offset..offset + 8)?.try_into().ok()?))
}

#[cfg(test)]
#[path = "stack_walk/tests.rs"]
mod tests;
