// SPDX-License-Identifier: AGPL-3.0-or-later
// Copyright (C) 2026 Artificial Sweetener and contributors
//! Preserve operational cwd semantics independently of canonical launch identity paths.
use std::error::Error;
use sugarsubstitute_supervision::WindowsLaunchCommand;

fn wide(text: &str) -> Vec<u16> {
    text.encode_utf16().collect()
}

fn directory(source: &[u16]) -> Result<Vec<u16>, Box<dyn Error>> {
    let command =
        WindowsLaunchCommand::from_utf16(&wide(r"\\?\E:\ComfyUI\python.exe"), source, &[])?;
    let actual = command.working_directory_utf16();
    Ok(actual[..actual.len() - 1].to_vec())
}

/// Comfy's root-relative model resolution needs a drive root instead of a namespace root.
#[test]
fn canonical_comfy_cwd_uses_ordinary_spelling_without_changing_executable_or_argv()
-> Result<(), Box<dyn Error>> {
    let executable = wide(r"\\?\E:\ComfyUI\venv\Scripts\python.exe");
    let cwd = wide(r"\\?\E:\ComfyUI");
    let arguments = [wide(r"E:\ComfyUI\main.py"), wide("--port"), wide("18421")];
    let command = WindowsLaunchCommand::from_utf16(&executable, &cwd, &arguments)?;
    assert_eq!(command.working_directory_utf16(), wide("E:\\ComfyUI\0"));
    assert_eq!(command.application_name_utf16(), [executable.as_slice(), &[0]].concat());
    assert_eq!(
        command.command_line_utf16(),
        wide(
            "\"\\\\?\\E:\\ComfyUI\\venv\\Scripts\\python.exe\" \"E:\\ComfyUI\\main.py\" \"--port\" \"18421\"\0"
        )
    );
    assert_eq!(cwd, wide(r"\\?\E:\ComfyUI"));
    Ok(())
}

#[test]
fn short_drive_and_unc_directories_preserve_roots_unicode_and_trailing_separator()
-> Result<(), Box<dyn Error>> {
    for (source, expected) in [
        (r"\\?\E:\", r"E:\"),
        (r"\\?\E:\東京 workspace\", r"E:\東京 workspace\"),
        (r"\\?\UNC\server\share", r"\\server\share"),
        (r"\\?\UNC\server\share\subfolder\", r"\\server\share\subfolder\"),
        (r"E:\ordinary\", r"E:\ordinary\"),
        ("E:/ordinary", "E:/ordinary"),
    ] {
        assert_eq!(directory(&wide(source))?, wide(expected), "{source}");
    }
    let mut source = wide(r"\\?\E:\");
    source.push(0xd800);
    assert_eq!(directory(&source)?, source[4..]);
    Ok(())
}

#[test]
fn a_directory_at_the_win32_length_boundary_becomes_its_nearest_ancestor_that_fits()
-> Result<(), Box<dyn Error>> {
    for (prefix, removed) in [(r"\\?\E:\", 4), (r"\\?\UNC\server\share\", 6)] {
        for length in [259, 260, 261, 1000] {
            // 100-unit folder names under the root, `length` units in ordinary spelling.
            let mut source = wide(prefix);
            while source.len() < length + removed {
                let name = (length + removed - source.len()).min(100);
                source.extend(std::iter::repeat_n(b'x' as u16, name));
                if source.len() < length + removed {
                    source.push(b'\\' as u16);
                }
            }
            let ordinary = if removed == 4 {
                source[4..].to_vec()
            } else {
                [&wide(r"\\")[..], &source[8..]].concat()
            };
            assert_eq!(ordinary.len(), length);
            let actual = directory(&source)?;
            assert!(!actual.starts_with(&wide(r"\\?\")));
            if length < 260 {
                assert_eq!(actual, ordinary);
            } else {
                assert!(actual.len() < 260 && actual.len() >= 260 - 102);
                assert!(ordinary.starts_with(&actual));
                assert_eq!(ordinary[actual.len()], b'\\' as u16);
            }
        }
    }
    Ok(())
}

#[test]
fn a_long_ordinary_executable_and_path_argument_use_the_extended_namespace()
-> Result<(), Box<dyn Error>> {
    let parent = format!(r"E:\install\{}\{}", "a".repeat(100), "b".repeat(100));
    let deep = format!(r"{parent}\{}", "c".repeat(100));
    let script = wide(&format!("{deep}/main.py"));
    let short = wide(r"E:\ComfyUI\models");
    let prose = wide(&"word ".repeat(100));
    let command = WindowsLaunchCommand::from_utf16(
        &wide(&format!(r"{deep}\python.exe")),
        &wide(&deep),
        &[script, short, prose.clone()],
    )?;
    let executable = format!(r"\\?\{deep}\python.exe");
    assert_eq!(command.application_name_utf16(), wide(&format!("{executable}\0")));
    let line = String::from_utf16(command.command_line_utf16())?;
    assert!(line.starts_with(&format!(r#""{executable}" "\\?\{deep}\main.py" "#)), "{line}");
    assert!(line.contains(r#""E:\ComfyUI\models""#));
    assert!(line.contains(&String::from_utf16(&prose)?));
    assert_eq!(command.working_directory_utf16(), wide(&format!("{parent}\0")));
    Ok(())
}

#[test]
fn extended_only_component_meaning_is_never_changed() -> Result<(), Box<dyn Error>> {
    for component in [
        "trailing.",
        "trailing ",
        "CON",
        "con.txt",
        "PRN",
        "AUX",
        "NUL",
        "NUL .txt",
        "CLOCK$",
        "CONIN$",
        "CONOUT$",
        "COM1",
        "lpt9.ext",
        "COM¹",
        "LPT²",
        "LPT³",
    ] {
        for root in [r"\\?\E:\", r"\\?\UNC\server\share\"] {
            let source = wide(&format!("{root}{component}\\child"));
            assert_eq!(directory(&source)?, source, "{component}");
        }
    }
    for source in [r"\\?\E:\folder\\child", r"\\?\E:\folder\\"] {
        assert_eq!(directory(&wide(source))?, wide(source));
    }
    for component in ["context", "com0", "LPT10", "console.txt", "CONSOLE"] {
        let source = wide(&format!(r"\\?\E:\{component}"));
        assert_eq!(directory(&source)?, source[4..]);
    }
    Ok(())
}

#[cfg(windows)]
/// Exercise the selected cwd on Windows, including a deep external engine.
#[test]
fn launched_child_observes_the_selected_directory() -> Result<(), Box<dyn Error>> {
    use std::{
        ffi::OsString,
        os::windows::ffi::{OsStrExt, OsStringExt},
        path::PathBuf,
        process::Command,
    };
    const EXPECTED: &str = "SUGAR_TEST_EXPECTED_CHILD_DIRECTORY";
    if let Some(expected) = std::env::var_os(EXPECTED) {
        assert_eq!(
            std::env::current_dir()?.canonicalize()?,
            PathBuf::from(expected).canonicalize()?
        );
        return Ok(());
    }
    let folder = tempfile::tempdir()?;
    let executable = std::env::current_exe()?;
    let mut root = folder.path().join("ComfyUI");
    for _ in 0..8 {
        std::fs::create_dir_all(&root)?;
        let command = WindowsLaunchCommand::from_os(&executable, &root.canonicalize()?, &[])?;
        let cwd = command.working_directory_utf16();
        let selected = PathBuf::from(OsString::from_wide(&cwd[..cwd.len() - 1]));
        let expected = root
            .ancestors()
            .find(|path| path.as_os_str().encode_wide().count() < 260)
            .ok_or("no short ancestor")?;
        assert_eq!(selected.canonicalize()?, expected.canonicalize()?);
        let status = Command::new(&executable)
            .args(["--exact", "launched_child_observes_the_selected_directory"])
            .env(EXPECTED, expected)
            .current_dir(&selected)
            .status()?;
        assert!(status.success());
        root.push("a-deep-installation-directory-for-comfyui");
    }
    Ok(())
}
