// SPDX-License-Identifier: AGPL-3.0-or-later
// Copyright (C) 2026 Artificial Sweetener and contributors
//! Prove the walker undoes each kind of x64 prolog the way Windows does.
use super::*;

const BASE: u64 = 0x1_4000_0000;
const PDATA: u32 = 0x400;
const XDATA: u32 = 0x800;
const STACK: u64 = 0x7000;

/// An image with an exception directory of `functions` (begin, end, unwind info bytes).
struct Image(Vec<u8>);
impl Image {
    fn new(functions: &[(u32, u32, Vec<u8>)]) -> Self {
        let mut bytes = vec![0; 0x2000];
        bytes[..2].copy_from_slice(b"MZ");
        bytes[0x3C..0x40].copy_from_slice(&0x80_u32.to_le_bytes());
        bytes[0x80..0x84].copy_from_slice(b"PE\0\0");
        bytes[0x80 + 24..0x80 + 26].copy_from_slice(&0x20B_u16.to_le_bytes());
        let directory = 0x80 + 24 + 112 + 3 * 8;
        bytes[directory..directory + 4].copy_from_slice(&PDATA.to_le_bytes());
        let size = u32::try_from(functions.len() * 12).unwrap_or(0);
        bytes[directory + 4..directory + 8].copy_from_slice(&size.to_le_bytes());
        let mut xdata = XDATA as usize;
        for (index, (begin, end, info)) in functions.iter().enumerate() {
            let entry = PDATA as usize + index * 12;
            bytes[entry..entry + 4].copy_from_slice(&begin.to_le_bytes());
            bytes[entry + 4..entry + 8].copy_from_slice(&end.to_le_bytes());
            let unwind = u32::try_from(xdata).unwrap_or(0);
            bytes[entry + 8..entry + 12].copy_from_slice(&unwind.to_le_bytes());
            bytes[xdata..xdata + info.len()].copy_from_slice(info);
            xdata += (info.len() + 3) & !3;
        }
        Self(bytes)
    }
}
impl ImageBytes for Image {
    fn read(&self, _: &DumpModule, rva: u32, output: &mut [u8]) -> bool {
        let Ok(start) = usize::try_from(rva) else { return false };
        match self.0.get(start..start + output.len()) {
            Some(bytes) => {
                output.copy_from_slice(bytes);
                true
            }
            None => false,
        }
    }
}

fn module() -> Vec<DumpModule> {
    vec![DumpModule { base: BASE, size: 0x10000, timestamp: 1, name: "app.exe".into() }]
}
/// Stack memory holding `words` from `STACK` upward.
fn stack(words: &[u64]) -> StackMemory {
    StackMemory { start: STACK, bytes: words.iter().flat_map(|word| word.to_le_bytes()).collect() }
}
fn registers(rip: u64, rsp: u64) -> Registers {
    let mut registers = Registers { rip, ..Registers::default() };
    registers.integer[4] = rsp;
    registers
}
/// UNWIND_INFO version 1 with `flags`, prolog size, frame register/offset and `codes`.
fn info(flags: u8, prolog: u8, frame: u8, codes: &[u16]) -> Vec<u8> {
    let mut bytes = vec![1 | flags << 3, prolog, u8::try_from(codes.len()).unwrap_or(0), frame];
    for code in codes {
        bytes.extend_from_slice(&code.to_le_bytes());
    }
    if codes.len() % 2 == 1 {
        bytes.extend_from_slice(&[0, 0]);
    }
    bytes
}
fn code(offset: u8, operation: u16, info: u16) -> u16 {
    u16::from(offset) | operation << 8 | info << 12
}

/// A function without an unwind entry is a leaf: its return address is the top of the stack.
#[test]
fn a_leaf_returns_to_the_top_of_its_stack() {
    let image = Image::new(&[]);
    let frames = walk(registers(BASE + 0x1000, STACK), &stack(&[BASE + 0x1500]), &module(), &image);
    assert_eq!(frames, vec![BASE + 0x1000, BASE + 0x1500]);
}

/// `push rbp; sub rsp, 0x20` is undone in reverse: the allocation, then the pushed register,
/// then the return address.
#[test]
fn pushes_and_allocations_are_undone_in_reverse() {
    let codes = [code(5, 2, 3), code(1, 0, 5)];
    let image = Image::new(&[(0x1000, 0x1100, info(0, 5, 0, &codes))]);
    let words = [0, 0, 0, 0, 0xBBBB, BASE + 0x2000];
    let mut start = registers(BASE + 0x1050, STACK);
    start.integer[5] = 1;
    let frames = walk(start, &stack(&words), &module(), &image);
    assert_eq!(frames, vec![BASE + 0x1050, BASE + 0x2000]);
}

/// Inside the prolog only the codes already executed are undone: before `sub rsp` ran, only
/// the push is.
#[test]
fn a_prolog_is_undone_only_as_far_as_it_ran() {
    let codes = [code(5, 2, 3), code(1, 0, 5)];
    let image = Image::new(&[(0x1000, 0x1100, info(0, 5, 0, &codes))]);
    let words = [0xBBBB, BASE + 0x2000];
    let frames = walk(registers(BASE + 0x1003, STACK), &stack(&words), &module(), &image);
    assert_eq!(frames, vec![BASE + 0x1003, BASE + 0x2000]);
}

/// A large allocation's size is in the following slot, scaled by eight.
#[test]
fn a_large_allocation_reads_its_size_from_the_next_slot() {
    let codes = [code(7, 1, 0), 4];
    let image = Image::new(&[(0x1000, 0x1100, info(0, 7, 0, &codes))]);
    let mut words = vec![0; 4];
    words.push(BASE + 0x2000);
    let frames = walk(registers(BASE + 0x1050, STACK), &stack(&words), &module(), &image);
    assert_eq!(frames, vec![BASE + 0x1050, BASE + 0x2000]);
}

/// With a frame register, the stack pointer is recovered from it, and registers saved with MOV
/// are read relative to that frame.
#[test]
fn a_frame_register_restores_the_stack_and_saved_registers() {
    // push rbp (1); sub rsp, 0x40 (5); lea rbp, [rsp] (9); mov [rsp+0x10], rbx (14), recorded
    // in reverse.
    let codes = [code(14, 4, 3), 2, code(9, 3, 0), code(5, 2, 7), code(1, 0, 5)];
    let image = Image::new(&[(0x1000, 0x1100, info(0, 14, 5, &codes))]);
    let mut words = vec![0; 10];
    words[2] = 0x1234;
    words[8] = 0xB0B0;
    words[9] = BASE + 0x2000;
    // The body moved RSP far below the frame; RBP still holds the frame.
    let mut start = registers(BASE + 0x1050, STACK - 0x100);
    start.integer[5] = STACK;
    let next = step(start, true, &stack(&words), &module(), &image).unwrap_or_default();
    assert_eq!((next.rip, next.rsp()), (BASE + 0x2000, STACK + 80));
    assert_eq!((next.integer[3], next.integer[5]), (0x1234, 0xB0B0));
}

/// A chained entry continues the undo with the parent function's codes.
#[test]
fn chained_unwind_info_continues_with_the_parent() {
    let parent = info(0, 1, 0, &[code(1, 0, 3)]);
    let mut child = info(4, 4, 0, &[code(4, 2, 1)]);
    child.extend_from_slice(&0x1000_u32.to_le_bytes());
    child.extend_from_slice(&0x1100_u32.to_le_bytes());
    // The parent's UNWIND_INFO is the first one written, at XDATA.
    child.extend_from_slice(&XDATA.to_le_bytes());
    let image = Image::new(&[(0x1000, 0x1100, parent), (0x1100, 0x1200, child)]);
    let words = [0, 0, 0xB0B0, BASE + 0x3000];
    let frames = walk(registers(BASE + 0x1150, STACK), &stack(&words), &module(), &image);
    assert_eq!(frames, vec![BASE + 0x1150, BASE + 0x3000]);
}

/// A machine frame hands back the interrupted RIP and RSP from the stack.
#[test]
fn a_machine_frame_restores_the_interrupted_context() {
    let image = Image::new(&[(0x1000, 0x1100, info(0, 0, 0, &[code(0, 10, 0)]))]);
    let words = [BASE + 0x2000, 0, 0, STACK + 0x20, BASE + 0x3000];
    let frames = walk(registers(BASE + 0x1050, STACK), &stack(&words), &module(), &image);
    assert_eq!(frames, vec![BASE + 0x1050, BASE + 0x2000, BASE + 0x3000]);
}

/// The walk stops at a return address outside every module, at stack it cannot read, and after
/// the most frames it keeps.
#[test]
fn the_walk_stops_where_it_cannot_go_on() {
    let image = Image::new(&[]);
    let frames = walk(registers(BASE + 0x1000, STACK), &stack(&[0x10]), &module(), &image);
    assert_eq!(frames, vec![BASE + 0x1000, 0x10]);
    let frames = walk(registers(BASE + 0x1000, STACK + 0x100), &stack(&[0]), &module(), &image);
    assert_eq!(frames, vec![BASE + 0x1000]);
    let words: Vec<u64> = (0..64).map(|_| BASE + 0x1000).collect();
    let frames = walk(registers(BASE + 0x1000, STACK), &stack(&words), &module(), &image);
    assert_eq!(frames.len(), MAX_FRAMES);
}

/// Registers come from an x64 CONTEXT record: RAX..R15 from 0x78, RIP at 0xF8.
#[test]
fn registers_are_read_from_a_context_record() {
    let mut context = vec![0; 0x4D0];
    context[0x98..0xA0].copy_from_slice(&STACK.to_le_bytes());
    context[0xF8..0x100].copy_from_slice(&(BASE + 7).to_le_bytes());
    let registers = Registers::from_context(&context).unwrap_or_default();
    assert_eq!((registers.rsp(), registers.rip), (STACK, BASE + 7));
    assert!(Registers::from_context(&context[..0x80]).is_none());
}
