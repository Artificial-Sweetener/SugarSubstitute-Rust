// SPDX-License-Identifier: AGPL-3.0-or-later
// Copyright (C) 2026 Artificial Sweetener and contributors
//! The Python adapter passed to the managed interpreter as one argument.
//! The interpreter receives the adapter's code without its comment lines, so the
//! authored files keep their explanations and the argument keeps to its byte limit.

const EXTERNAL_SOURCE: &str =
    concat!(include_str!("managed_start.py"), include_str!("managed_finish.py"));
const OWNED_SOURCE: &str = concat!(
    include_str!("managed_owned.py"),
    include_str!("managed_start.py"),
    "    validate_owned_model_selection()\n",
    include_str!("managed_finish.py")
);
const EXTERNAL_CODE: ([u8; EXTERNAL_SOURCE.len()], usize) = code(EXTERNAL_SOURCE);
const OWNED_CODE: ([u8; OWNED_SOURCE.len()], usize) = code(OWNED_SOURCE);

/// Adapter for a ComfyUI whose model folders the user manages.
pub(super) const EXTERNAL: &str = text(&EXTERNAL_CODE.0, EXTERNAL_CODE.1);
/// Adapter that also validates the model folders the application owns.
pub(super) const OWNED: &str = text(&OWNED_CODE.0, OWNED_CODE.1);

/// Copy every line of `source` that is not a comment alone, with the kept byte count.
const fn code<const N: usize>(source: &str) -> ([u8; N], usize) {
    let bytes = source.as_bytes();
    let mut kept = [0; N];
    let (mut read, mut written) = (0, 0);
    while read < bytes.len() {
        let mut first = read;
        while first < bytes.len() && bytes[first] == b' ' {
            first += 1;
        }
        let comment = first < bytes.len() && bytes[first] == b'#';
        let mut end = read;
        while end < bytes.len() && bytes[end] != b'\n' {
            end += 1;
        }
        if end < bytes.len() {
            end += 1;
        }
        while read < end {
            if !comment {
                kept[written] = bytes[read];
                written += 1;
            }
            read += 1;
        }
    }
    (kept, written)
}

#[expect(clippy::panic, reason = "Evaluated only while compiling the adapter constants")]
const fn text(kept: &'static [u8], length: usize) -> &'static str {
    match std::str::from_utf8(kept.split_at(length).0) {
        Ok(text) => text,
        Err(_) => panic!("Removing whole comment lines keeps the adapter valid UTF-8"),
    }
}

#[cfg(test)]
mod tests {
    use super::{EXTERNAL, OWNED};

    #[test]
    fn the_adapter_is_sent_as_code_without_comment_lines() {
        for adapter in [EXTERNAL, OWNED] {
            assert!(adapter.lines().all(|line| !line.trim_start().starts_with('#')));
            assert!(adapter.contains("def keep_listening_after_client_resets():"));
            assert!(adapter.ends_with("finished.set()\n"));
        }
        assert!(OWNED.contains("    validate_owned_model_selection()\n"));
    }
}
