// SPDX-License-Identifier: AGPL-3.0-or-later
// Copyright (C) 2026 Artificial Sweetener and contributors
//! Read a crashed process's module images from this process's own loaded copies.
//!
//! The coordinator runs the same executable as the window it owns, and Windows maps a shared
//! image at the same address in every process of one boot. A dump's module is therefore read
//! from this process's copy at the same address, or from this process's own executable, and only
//! when that copy's PE header carries the dump's `TimeDateStamp` and `SizeOfImage`. No path or
//! name from the dump is ever used; memory is read through `ReadProcessMemory`, which reports an
//! unmapped address as a failure instead of faulting.
use crate::incident::stack_walk::{DumpModule, ImageBytes};
use windows::Win32::System::{
    Diagnostics::Debug::ReadProcessMemory, LibraryLoader::GetModuleHandleW,
    Threading::GetCurrentProcess,
};

/// This process's loaded images, matched to a dump's modules by build identity.
pub(crate) struct OwnImages {
    executable: Option<u64>,
}
impl OwnImages {
    /// Observe this process's own executable.
    pub(crate) fn current() -> Self {
        // SAFETY: a null module name asks for this process's executable; nothing is loaded.
        let executable = unsafe { GetModuleHandleW(None) }.ok().map(|module| module.0 as u64);
        Self { executable }
    }

    /// Where this process holds an image of `module`'s exact build, if it does.
    fn base(&self, module: &DumpModule) -> Option<u64> {
        [Some(module.base), self.executable]
            .into_iter()
            .flatten()
            .find(|base| identity(*base) == Some((module.timestamp, module.size)))
    }
}
impl ImageBytes for OwnImages {
    fn read(&self, module: &DumpModule, rva: u32, output: &mut [u8]) -> bool {
        let Some(base) = self.base(module) else { return false };
        if u64::from(rva) + output.len() as u64 > u64::from(module.size) {
            return false;
        }
        copy(base + u64::from(rva), output)
    }
}

/// The `TimeDateStamp` and `SizeOfImage` of the PE image at `base` in this process.
fn identity(base: u64) -> Option<(u32, u32)> {
    let mut dos = [0; 64];
    if !copy(base, &mut dos) || dos[..2] != *b"MZ" {
        return None;
    }
    let pe = u64::from(u32::from_le_bytes(dos[0x3C..0x40].try_into().ok()?));
    let mut header = [0; 24 + 60];
    if !copy(base.checked_add(pe)?, &mut header) || header[..4] != *b"PE\0\0" {
        return None;
    }
    let timestamp = u32::from_le_bytes(header[8..12].try_into().ok()?);
    let size = u32::from_le_bytes(header[24 + 56..24 + 60].try_into().ok()?);
    Some((timestamp, size))
}

/// Copy `output.len()` bytes of this process's memory at `address`.
fn copy(address: u64, output: &mut [u8]) -> bool {
    let mut read = 0;
    // SAFETY: reads only this process's own memory into the caller's exclusively borrowed
    // buffer of exactly the requested length; an unmapped or protected range fails cleanly.
    let result = unsafe {
        ReadProcessMemory(
            GetCurrentProcess(),
            address as *const std::ffi::c_void,
            output.as_mut_ptr().cast(),
            output.len(),
            Some(&mut read),
        )
    };
    result.is_ok() && read == output.len()
}

#[cfg(test)]
mod tests {
    use super::*;

    /// This process's own executable is found by its build identity and read through it, and
    /// a module of another build is not read at all.
    #[test]
    fn the_own_executable_is_read_only_for_its_exact_build() -> Result<(), &'static str> {
        let images = OwnImages::current();
        let base = images.executable.ok_or("own executable not found")?;
        let (timestamp, size) = identity(base).ok_or("own executable header unreadable")?;
        // A different load address in the dump still finds this process's copy.
        let module = DumpModule { base: 0x10_0000, size, timestamp, name: String::new() };
        let mut magic = [0; 2];
        assert!(images.read(&module, 0, &mut magic));
        assert_eq!(magic, *b"MZ");
        let other = DumpModule { timestamp: timestamp.wrapping_add(1), ..module.clone() };
        assert!(!images.read(&other, 0, &mut magic));
        assert!(!images.read(&module, size, &mut magic));
        Ok(())
    }
}
