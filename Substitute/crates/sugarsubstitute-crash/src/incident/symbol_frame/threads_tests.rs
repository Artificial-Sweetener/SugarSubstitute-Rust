// SPDX-License-Identifier: AGPL-3.0-or-later
// Copyright (C) 2026 Artificial Sweetener and contributors
//! Prove every thread of a dump is walked, the crashing thread first from its fault registers.
use super::*;

const BASE: u64 = 0x1_4000_0000;
const STACK: u64 = 0x9000;

struct Dump(Vec<u8>);
impl Read for Dump {
    fn bytes(&mut self, offset: u64, output: &mut [u8]) -> Result<(), SymbolFrameError> {
        // The committed reader fails any request larger than its chunk bound.
        assert!(output.len() <= super::super::READ_CHUNK, "read of {} bytes", output.len());
        let start = usize::try_from(offset).map_err(|_| SymbolFrameError::Corrupt)?;
        let bytes = self.0.get(start..start + output.len()).ok_or(SymbolFrameError::Corrupt)?;
        output.copy_from_slice(bytes);
        Ok(())
    }
}
impl Dump {
    fn put(&mut self, at: usize, bytes: &[u8]) {
        self.0[at..at + bytes.len()].copy_from_slice(bytes);
    }
    fn u32(&mut self, at: usize, value: u32) {
        self.put(at, &value.to_le_bytes());
    }
    fn u64(&mut self, at: usize, value: u64) {
        self.put(at, &value.to_le_bytes());
    }
    /// An x64 CONTEXT at `at` with `rip` and `rsp`.
    fn context(&mut self, at: usize, rip: u64, rsp: u64) {
        self.u64(at + 0x98, rsp);
        self.u64(at + 0xF8, rip);
    }
}

/// A PE32+ image with no exception directory: every function in it is a leaf.
struct LeafImage;
impl ImageBytes for LeafImage {
    fn read(&self, _: &DumpModule, rva: u32, output: &mut [u8]) -> bool {
        let mut image = vec![0; 0x200];
        image[..2].copy_from_slice(b"MZ");
        image[0x3C..0x40].copy_from_slice(&0x80_u32.to_le_bytes());
        image[0x80..0x84].copy_from_slice(b"PE\0\0");
        image[0x80 + 24..0x80 + 26].copy_from_slice(&0x20B_u16.to_le_bytes());
        let Ok(start) = usize::try_from(rva) else { return false };
        match image.get(start..start + output.len()) {
            Some(bytes) => {
                output.copy_from_slice(bytes);
                true
            }
            None => false,
        }
    }
}

/// Two threads (ids 7 and 9), thread 9 crashed; each thread's stack holds one return address.
fn dump(threads: u32) -> Dump {
    let mut dump = Dump(vec![0; 0x30000]);
    dump.put(0, b"MDMP");
    dump.u32(4, 0xa793);
    dump.u32(8, 3);
    dump.u32(12, 32);
    for (index, (kind, size, rva)) in
        [(3, 4 + 48 * threads, 0x400), (4, 4 + 108, 0x8000), (6, 168, 0x8200)].iter().enumerate()
    {
        dump.u32(32 + index * 12, *kind);
        dump.u32(32 + index * 12 + 4, *size);
        dump.u32(32 + index * 12 + 8, *rva);
    }
    dump.u32(0x400, threads);
    for index in 0..threads as usize {
        let row = 0x404 + index * 48;
        let id = if index == 1 { 9 } else { 7 + index as u32 * 10 };
        dump.u32(row, id);
        dump.u64(row + 24, STACK + index as u64 * 0x100);
        dump.u32(row + 32, 16);
        dump.u32(row + 36, 0x20000 + index as u32 * 0x100);
        dump.u32(row + 40, 0x4D0);
        dump.u32(row + 44, 0x10000 + index as u32 * 0x100);
        dump.context(
            0x10000 + index * 0x100,
            BASE + 0x100 + index as u64,
            STACK + index as u64 * 0x100,
        );
        dump.u64(0x20000 + index * 0x100, BASE + 0x500 + index as u64);
    }
    // One module with a full path; only its file name is kept.
    dump.u32(0x8000, 1);
    dump.u64(0x8004, BASE);
    dump.u32(0x8004 + 8, 0x10000);
    dump.u32(0x8004 + 16, 0x5EED);
    dump.u32(0x8004 + 20, 0x8100);
    let name: Vec<u8> = r"C:\Users\someone\app\sugarsubstitute.exe"
        .encode_utf16()
        .flat_map(u16::to_le_bytes)
        .collect();
    dump.u32(0x8100, u32::try_from(name.len()).unwrap_or(0));
    dump.put(0x8104, &name);
    // Thread 9 raised the exception; its fault registers differ from its thread record.
    dump.u32(0x8200, 9);
    dump.u32(0x8200 + 160, 0x4D0);
    dump.u32(0x8200 + 164, 0x9000);
    dump.context(0x9000, BASE + 0x900, STACK + 0x100);
    dump
}

#[test]
fn every_thread_is_walked_the_crashing_one_first_from_its_fault() -> Result<(), SymbolFrameError> {
    let mut source = dump(2);
    let length = source.0.len() as u64;
    let walked = walk_dump(&mut source, length, &LeafImage)?;
    assert_eq!(walked.modules.len(), 1);
    assert_eq!(walked.modules[0].name, "sugarsubstitute.exe");
    assert_eq!(walked.modules[0].timestamp, 0x5EED);
    assert_eq!(walked.omitted, 0);
    let ids: Vec<u32> = walked.threads.iter().map(|thread| thread.id).collect();
    assert_eq!(ids, vec![9, 7]);
    assert!(walked.threads[0].crashed && !walked.threads[1].crashed);
    // The crashing thread starts at the fault, then returns to the address on its stack.
    assert_eq!(walked.threads[0].frames, vec![BASE + 0x900, BASE + 0x501]);
    assert_eq!(walked.threads[1].frames, vec![BASE + 0x100, BASE + 0x500]);
    Ok(())
}

/// A stack larger than one committed-reader chunk is read in pieces the reader accepts.
#[test]
fn a_stack_larger_than_one_read_is_read_in_pieces() -> Result<(), SymbolFrameError> {
    let mut source = dump(2);
    source.0.resize(0x50000, 0);
    let row = 0x404;
    source.u32(row + 32, 0x19000);
    source.u32(row + 36, 0x30000);
    source.u64(0x30000, BASE + 0x500);
    let length = source.0.len() as u64;
    let walked = walk_dump(&mut source, length, &LeafImage)?;
    assert_eq!(walked.threads[1].frames, vec![BASE + 0x100, BASE + 0x500]);
    Ok(())
}

#[test]
fn threads_beyond_the_limit_are_counted_not_walked() -> Result<(), SymbolFrameError> {
    let threads = u32::try_from(MAX_THREADS).unwrap_or(0) + 3;
    let mut source = dump(threads);
    let length = source.0.len() as u64;
    let walked = walk_dump(&mut source, length, &LeafImage)?;
    assert_eq!((walked.threads.len(), walked.omitted), (MAX_THREADS, 3));
    assert_eq!(walked.threads[0].id, 9);
    Ok(())
}

#[test]
fn a_dump_without_a_thread_list_is_corrupt() {
    let mut source = dump(2);
    source.u32(32, 99);
    let length = source.0.len() as u64;
    assert_eq!(walk_dump(&mut source, length, &LeafImage), Err(SymbolFrameError::Corrupt));
}
