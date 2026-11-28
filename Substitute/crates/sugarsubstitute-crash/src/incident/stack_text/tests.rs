// SPDX-License-Identifier: AGPL-3.0-or-later
// Copyright (C) 2026 Artificial Sweetener and contributors
//! Prove each frame is named as precisely as its module allows and the text stays bounded.
use super::*;
use crate::incident::WalkedThread;

const APP: u64 = 0x1_4000_0000;
const SYSTEM: u64 = 0x7FF8_0000_0000;

/// The system module's image: a PE32+ header and an export table naming two functions.
fn system_image() -> Vec<u8> {
    let mut image = vec![0; 0x3000];
    let put = |image: &mut Vec<u8>, at: usize, value: u32| {
        image[at..at + 4].copy_from_slice(&value.to_le_bytes());
    };
    image[..2].copy_from_slice(b"MZ");
    put(&mut image, 0x3C, 0x80);
    image[0x80..0x84].copy_from_slice(b"PE\0\0");
    let directory = 0x400;
    put(&mut image, 0x80 + 24 + 112, directory);
    put(&mut image, 0x80 + 24 + 116, 0x200);
    put(&mut image, 0x400 + 24, 2);
    put(&mut image, 0x400 + 28, 0x500);
    put(&mut image, 0x400 + 32, 0x520);
    put(&mut image, 0x400 + 36, 0x540);
    put(&mut image, 0x500, 0x2000);
    put(&mut image, 0x504, 0x1000);
    put(&mut image, 0x520, 0x600);
    put(&mut image, 0x524, 0x610);
    image[0x540..0x544].copy_from_slice(&[0, 0, 1, 0]);
    image[0x600..0x608].copy_from_slice(b"RtlUser\0");
    image[0x610..0x617].copy_from_slice(b"NtWait\0");
    image
}

struct Images(Vec<u8>);
impl ImageBytes for Images {
    fn read(&self, module: &DumpModule, rva: u32, output: &mut [u8]) -> bool {
        let Ok(start) = usize::try_from(rva) else { return false };
        match (module.base == SYSTEM).then(|| self.0.get(start..start + output.len())).flatten() {
            Some(bytes) => {
                output.copy_from_slice(bytes);
                true
            }
            None => false,
        }
    }
}

fn walked(threads: Vec<WalkedThread>, omitted: usize) -> WalkedThreads {
    WalkedThreads {
        modules: vec![
            DumpModule {
                base: APP,
                size: 0x10000,
                timestamp: 1,
                name: "sugarsubstitute.exe".into(),
            },
            DumpModule { base: SYSTEM, size: 0x3000, timestamp: 2, name: "ntdll.dll".into() },
        ],
        threads,
        omitted,
    }
}

#[test]
fn each_frame_is_named_as_precisely_as_its_module_allows() {
    let threads = vec![
        WalkedThread { id: 9, crashed: true, frames: vec![APP + 0x100, SYSTEM + 0x1014] },
        WalkedThread { id: 7, crashed: false, frames: vec![SYSTEM + 0x2008, SYSTEM + 0x500, 0x42] },
    ];
    let release =
        |address: u64| (address == APP + 0x100).then(|| "sugarsubstitute::main".to_owned());
    let text = describe(&walked(threads, 0), &Images(system_image()), release);
    assert_eq!(
        text,
        "thread 9 (crashed)\n   0  sugarsubstitute.exe!sugarsubstitute::main\n   1  ntdll.dll!NtWait+0x14\n\
         thread 7\n   0  ntdll.dll!RtlUser+0x8\n   1  ntdll.dll+0x500\n   2  0x42\n"
    );
}

#[test]
fn the_text_stays_bounded_and_says_what_it_left_out() {
    let threads: Vec<WalkedThread> = (0..2000)
        .map(|id| WalkedThread { id, crashed: id == 0, frames: vec![APP + 0x200; 8] })
        .collect();
    let text = describe(&walked(threads, 5), &Images(system_image()), |_| None);
    assert!(text.len() <= MAX_BYTES + 64, "{}", text.len());
    assert!(text.starts_with("thread 0 (crashed)\n"));
    assert!(text.trim_end().ends_with("more threads not shown]"), "{text}");
    assert!(text.contains("sugarsubstitute.exe+0x200"));
}
