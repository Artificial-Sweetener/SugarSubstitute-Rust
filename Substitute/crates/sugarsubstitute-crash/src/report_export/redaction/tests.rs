// SPDX-License-Identifier: AGPL-3.0-or-later
// Copyright (C) 2026 Artificial Sweetener and contributors
//! The redacted dump keeps its structure and loses the person.
use super::*;

fn wide(text: &str) -> Vec<u8> {
    text.encode_utf16().flat_map(u16::to_le_bytes).collect()
}

fn contains(haystack: &[u8], needle: &[u8]) -> bool {
    haystack.windows(needle.len()).any(|window| window == needle)
}

/// A 64-bit minidump with one thread whose TEB → PEB → process parameters → environment chain is
/// captured, and a stack range holding the person's paths, account name and a password.
fn dump() -> Vec<u8> {
    let environment =
        wide("=C:=C:\\Program Files\0PATH=C:\\Users\\Anna\\bin\0HF_TOKEN=hf_secret\0\0");
    let mut stack = wide("open C:\\Users\\Anna\\AppData\\x.json by anna\0");
    stack.extend_from_slice(b"password=hunter2 kept C:\\Users\\Public\\y ANNA\0");
    let mut teb = vec![0; 0x100];
    teb[0x60..0x68].copy_from_slice(&0x2000u64.to_le_bytes());
    let mut peb = vec![0; 0x40];
    peb[0x20..0x28].copy_from_slice(&0x3000u64.to_le_bytes());
    let mut parameters = vec![0; 0x100];
    parameters[0x80..0x88].copy_from_slice(&0x4000u64.to_le_bytes());
    let ranges: [(u64, &[u8]); 5] = [
        (0x1000, &teb),
        (0x2000, &peb),
        (0x3000, &parameters),
        (0x4000, &environment),
        (0x9000, &stack),
    ];
    let directory = 32u32;
    let system = directory + 3 * 12;
    let threads = system + 56;
    let memory = threads + 4 + 48;
    let mut data = memory + 4 + 16 * ranges.len() as u32;
    let mut file = Vec::new();
    for value in [SIGNATURE, 0xA793, 3, directory, 0, 0, 0, 0] {
        file.extend_from_slice(&value.to_le_bytes());
    }
    for (kind, length, at) in [
        (SYSTEM_INFO, 56, system),
        (THREAD_LIST, 52, threads),
        (MEMORY_LIST, 4 + 16 * ranges.len() as u32, memory),
    ] {
        for value in [kind, length, at] {
            file.extend_from_slice(&value.to_le_bytes());
        }
    }
    let mut system_info = vec![0; 56];
    system_info[..2].copy_from_slice(&AMD64.to_le_bytes());
    file.extend_from_slice(&system_info);
    file.extend_from_slice(&1u32.to_le_bytes());
    let mut thread = vec![0; 48];
    thread[16..24].copy_from_slice(&0x1000u64.to_le_bytes());
    file.extend_from_slice(&thread);
    file.extend_from_slice(&(ranges.len() as u32).to_le_bytes());
    for (address, bytes) in ranges {
        file.extend_from_slice(&address.to_le_bytes());
        file.extend_from_slice(&(bytes.len() as u32).to_le_bytes());
        file.extend_from_slice(&data.to_le_bytes());
        data += bytes.len() as u32;
    }
    for (_, bytes) in ranges {
        file.extend_from_slice(bytes);
    }
    file
}

fn reader(file: &[u8]) -> impl FnMut(u64, &mut [u8]) -> Result<(), E> + '_ {
    |at, out| {
        let at = at as usize;
        out.copy_from_slice(file.get(at..at + out.len()).ok_or(E::Rejected(C::Bounds))?);
        Ok(())
    }
}

fn redacted(file: &[u8]) -> Result<Vec<u8>, E> {
    let scrubber = Scrubber::new(Some(r"C:\Users\Anna"));
    let redaction = Redaction::plan(file.len() as u64, &scrubber, &mut reader(file))?;
    let mut out = file.to_vec();
    redaction.apply(0, &mut out);
    Ok(out)
}

/// Every environment value, the profile path, the account name and the password are starred in
/// both encodings; variable names, other text and the dump's size and structure stay.
#[test]
fn a_redacted_dump_loses_the_person_and_keeps_its_structure() -> Result<(), E> {
    let file = dump();
    let out = redacted(&file)?;
    assert_eq!(out.len(), file.len());
    assert_eq!(out[..32], file[..32]);
    for gone in [
        wide("hf_secret"),
        wide("Program Files"),
        wide("Anna"),
        wide("anna"),
        b"hunter2".to_vec(),
        b"ANNA".to_vec(),
    ] {
        assert!(!contains(&out, &gone), "{:?} kept", String::from_utf8_lossy(&gone));
    }
    for kept in [
        wide("PATH="),
        wide("HF_TOKEN="),
        wide("=C:="),
        wide("\\AppData\\x.json by "),
        b"password=".to_vec(),
        b" kept C:\\Users\\Public\\y ".to_vec(),
    ] {
        assert!(contains(&out, &kept), "{:?} lost", String::from_utf8_lossy(&kept));
    }
    assert!(contains(&out, &wide("HF_TOKEN=*********\0")));
    Ok(())
}

/// The export streams the dump in windows that overlap their neighbours; the result is the same
/// as redacting the whole file at once, however the windows fall.
#[test]
fn redacting_in_overlapping_windows_matches_redacting_the_whole_dump() -> Result<(), E> {
    let file = dump();
    let whole = redacted(&file)?;
    let scrubber = Scrubber::new(Some(r"C:\Users\Anna"));
    let redaction = Redaction::plan(file.len() as u64, &scrubber, &mut reader(&file))?;
    for body in [7, 64, 333] {
        let mut out = Vec::new();
        let mut position = 0;
        while position < file.len() {
            let length = body.min(file.len() - position);
            let before = position.min(OVERLAP);
            let after = (file.len() - position - length).min(OVERLAP);
            let mut window = file[position - before..position + length + after].to_vec();
            redaction.apply((position - before) as u64, &mut window);
            out.extend_from_slice(&window[before..before + length]);
            position += length;
        }
        assert!(out == whole, "window {body}");
    }
    Ok(())
}

/// A file that is not a 64-bit Windows minidump is refused rather than exported unread.
#[test]
fn a_file_that_is_not_a_minidump_is_refused() {
    let scrubber = Scrubber::new(None);
    let text = b"not a dump at all, just text".to_vec();
    assert!(Redaction::plan(text.len() as u64, &scrubber, &mut reader(&text)).is_err());
    let mut other = dump();
    let system = 32 + 3 * 12;
    other[system..system + 2].copy_from_slice(&0u16.to_le_bytes());
    assert!(Redaction::plan(other.len() as u64, &scrubber, &mut reader(&other)).is_err());
}

/// The environment's value ranges are located through the captured TEB → PEB chain.
#[test]
fn the_environment_is_found_through_the_threads_process_block() -> Result<(), E> {
    let file = dump();
    let scrubber = Scrubber::new(None);
    let redaction = Redaction::plan(file.len() as u64, &scrubber, &mut reader(&file))?;
    assert_eq!(redaction.environment().len(), 3);
    Ok(())
}

#[test]
fn every_diagnostic_credential_is_removed_in_both_encodings() {
    for name in DIAGNOSTIC_CREDENTIAL_WORDS {
        for width in [Width::Narrow, Width::Wide] {
            let encode = |s: &str| match width {
                Width::Narrow => s.as_bytes().to_vec(),
                Width::Wide => wide(s),
            };
            for assignment in [" = \"private value\"", ": Bearer private"] {
                let mut bytes = encode(&format!("failed {name}{assignment} refused"));
                redact(&mut bytes, width, &[]);
                assert!(
                    !contains(&bytes, &encode("private")) && !contains(&bytes, &encode("value")),
                    "{name}"
                );
                assert!(contains(&bytes, &encode("refused")));
            }
        }
    }
}
