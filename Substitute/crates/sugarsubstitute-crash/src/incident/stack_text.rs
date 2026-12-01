// SPDX-License-Identifier: AGPL-3.0-or-later
// Copyright (C) 2026 Artificial Sweetener and contributors
//! Name every walked frame and lay out every thread's call stack as report text.
//!
//! A frame in the release's own image is named by its symbols, through the caller; a frame in
//! another module is named by the nearest export at or below it, read from the image the walker
//! trusts; anything else keeps its module and offset. The crashing thread comes first.
use super::{
    WalkedThreads,
    stack_walk::{DumpModule, ImageBytes},
};
use std::{collections::BTreeMap, fmt::Write};

/// Most bytes of the text.
pub const MAX_BYTES: usize = 24 * 1024;
/// Most exports considered per module.
const MAX_EXPORTS: u32 = 16_384;

/// The text of every walked thread. `release` names an address in the release image, and
/// returns `None` for any other address.
pub(crate) fn describe(
    walked: &WalkedThreads,
    images: &impl ImageBytes,
    mut release: impl FnMut(u64) -> Option<String>,
) -> String {
    let mut exports = BTreeMap::new();
    let mut text = String::new();
    let mut shown = 0;
    for thread in &walked.threads {
        let mut block =
            format!("thread {}{}\n", thread.id, if thread.crashed { " (crashed)" } else { "" });
        for (index, address) in thread.frames.iter().enumerate() {
            let name = name(*address, &walked.modules, images, &mut exports, &mut release);
            let _ = writeln!(block, "  {index:>2}  {name}");
        }
        if text.len() + block.len() > MAX_BYTES {
            break;
        }
        text.push_str(&block);
        shown += 1;
    }
    let left = walked.threads.len() - shown + walked.omitted;
    if left > 0 {
        let _ = writeln!(text, "[{left} more threads not shown]");
    }
    text
}

fn name(
    address: u64,
    modules: &[DumpModule],
    images: &impl ImageBytes,
    exports: &mut BTreeMap<u64, Vec<(u32, String)>>,
    release: &mut impl FnMut(u64) -> Option<String>,
) -> String {
    let Some(module) = modules.iter().find(|module| module.contains(address)) else {
        return format!("0x{address:x}");
    };
    let label = if module.name.is_empty() { "?" } else { module.name.as_str() };
    if let Some(symbol) = release(address) {
        return format!("{label}!{symbol}");
    }
    let rva = u32::try_from(address - module.base).unwrap_or(u32::MAX);
    let table = exports.entry(module.base).or_insert_with(|| export_table(module, images));
    // The table is sorted by address; the nearest export at or below the frame names it.
    match table.partition_point(|(start, _)| *start <= rva).checked_sub(1) {
        Some(index) => {
            let (start, export) = &table[index];
            format!("{label}!{export}+0x{:x}", rva - start)
        }
        None => format!("{label}+0x{rva:x}"),
    }
}

/// Every named export of `module`, sorted by address; empty when the image cannot be read.
fn export_table(module: &DumpModule, images: &impl ImageBytes) -> Vec<(u32, String)> {
    let read_u32 = |rva: u32| {
        let mut bytes = [0; 4];
        images.read(module, rva, &mut bytes).then(|| u32::from_le_bytes(bytes))
    };
    let table = || -> Option<Vec<(u32, String)>> {
        let pe = read_u32(0x3C)?;
        // PE32+: data directory 0 (exports) at optional header offset 112.
        let (directory, size) = (read_u32(pe + 24 + 112)?, read_u32(pe + 24 + 116)?);
        let mut header = [0; 40];
        if directory == 0 || !images.read(module, directory, &mut header) {
            return None;
        }
        let field = |offset: usize| {
            u32::from_le_bytes([
                header[offset],
                header[offset + 1],
                header[offset + 2],
                header[offset + 3],
            ])
        };
        let (functions, names, ordinals) = (field(28), field(32), field(36));
        let count = field(24).min(MAX_EXPORTS);
        let mut table = Vec::new();
        for index in 0..count {
            let name_at = read_u32(names + index * 4)?;
            let mut ordinal = [0; 2];
            if !images.read(module, ordinals + index * 2, &mut ordinal) {
                return None;
            }
            let start = read_u32(functions + u32::from(u16::from_le_bytes(ordinal)) * 4)?;
            // An export inside the export directory forwards to another module.
            if start >= directory && start < directory + size {
                continue;
            }
            table.push((start, export_name(module, images, name_at)));
        }
        table.sort();
        Some(table)
    };
    table().unwrap_or_default()
}

fn export_name(module: &DumpModule, images: &impl ImageBytes, at: u32) -> String {
    let mut bytes = [0; 96];
    for length in [96, 48, 24, 12] {
        if images.read(module, at, &mut bytes[..length]) {
            let end = bytes[..length].iter().position(|byte| *byte == 0).unwrap_or(length);
            return String::from_utf8_lossy(&bytes[..end]).into_owned();
        }
    }
    String::from("?")
}

#[cfg(test)]
#[path = "stack_text/tests.rs"]
mod tests;
