// SPDX-License-Identifier: AGPL-3.0-or-later
// Copyright (C) 2026 Artificial Sweetener and contributors
//! OLE drop registration of native windows.
//!
//! Windows refuses `RegisterDragDrop` in a process whose image path reaches the legacy path
//! limit. A window that needs no drops never registers; the main window, whose page takes
//! drops, runs without them in such a process.
use tao::window::WindowBuilder;

/// Build `builder`'s window without the windowing library's file-drop target, which asserts on
/// a refused registration. No window of this crate consumes its dropped-file events.
pub(crate) fn without_file_drops(builder: WindowBuilder) -> WindowBuilder {
    #[cfg(target_os = "windows")]
    let builder =
        tao::platform::windows::WindowBuilderExtWindows::with_drag_and_drop(builder, false);
    builder
}

/// Whether this process runs from an image path on which Windows refuses drop registration.
#[cfg(all(target_os = "windows", feature = "native-composition"))]
pub(crate) fn image_path_refuses_registration() -> bool {
    use std::os::windows::ffi::OsStrExt as _;
    std::env::current_exe()
        .is_ok_and(|image| refused_at(&image.as_os_str().encode_wide().collect::<Vec<_>>()))
}

#[cfg(any(all(target_os = "windows", feature = "native-composition"), test))]
fn refused_at(image: &[u16]) -> bool {
    sugarsubstitute_contracts::windows_long_paths::exceeds_legacy_limit(image)
}

#[cfg(test)]
mod tests {
    use super::refused_at;

    fn units(path: &str) -> Vec<u16> {
        path.encode_utf16().collect()
    }

    #[test]
    fn only_an_image_path_at_the_legacy_limit_loses_drop_registration() {
        let folder = "a-folder-name-of-fifty-characters-long-0000000000";
        let deep = format!("E:\\{}\\sugarsubstitute.exe", [folder; 6].join("\\"));
        assert!(deep.len() >= 260);
        assert!(refused_at(&units(&deep)));
        assert!(!refused_at(&units("E:\\SugarSubstitute\\releases\\0123\\sugarsubstitute.exe")));
    }
}
