// SPDX-License-Identifier: AGPL-3.0-or-later
// Copyright (C) 2026 Artificial Sweetener and contributors
//! Spell deep and shallow Windows paths for child processes.
use super::*;

fn wide(text: &str) -> Vec<u16> {
    text.encode_utf16().collect()
}

fn text(units: &[u16]) -> String {
    String::from_utf16_lossy(units)
}

/// A path of exactly `length` units under `root`, made of 40-unit folder names.
fn deep(root: &str, length: usize) -> String {
    let mut path = String::from(root);
    while path.len() < length {
        if path.ends_with('\\') {
            path.push_str(&"d".repeat((length - path.len()).min(40)));
        } else {
            path.push('\\');
        }
    }
    path
}

#[test]
fn a_short_path_keeps_its_ordinary_spelling() -> Result<(), LongPathError> {
    for path in [r"E:\ComfyUI\main.py", "E:/ComfyUI/main.py", r"\\server\share\main.py", r"E:\"] {
        assert_eq!(text(&subprocess_path(&wide(path))?), path);
        assert_eq!(text(&subprocess_working_directory(&wide(path))?), path);
        assert_eq!(text(&subprocess_executable(&wide(path))?), path);
    }
    Ok(())
}

#[test]
fn a_path_at_the_legacy_limit_moves_into_the_extended_namespace() -> Result<(), LongPathError> {
    let below = deep(r"E:\install\", 259);
    assert_eq!(text(&subprocess_path(&wide(&below))?), below);
    for length in [260, 261, 1000] {
        let path = deep(r"E:\install\", length);
        assert_eq!(text(&subprocess_path(&wide(&path))?), format!(r"\\?\{path}"));
        assert_eq!(text(&subprocess_executable(&wide(&path))?), format!(r"\\?\{path}"));
        let share = deep(r"\\server\share\", length);
        assert_eq!(text(&subprocess_path(&wide(&share))?), format!(r"\\?\UNC\{}", &share[2..]));
    }
    Ok(())
}

#[test]
fn a_long_path_is_normalized_for_the_namespace_that_takes_it_literally() -> Result<(), LongPathError>
{
    let path = deep(r"E:\install\", 300) + "x";
    let slashed = path.replace('\\', "/");
    assert_eq!(text(&subprocess_path(&wide(&slashed))?), format!(r"\\?\{path}"));
    let doubled = path.replacen(r"\install\", r"\install\\", 1);
    assert_eq!(text(&subprocess_path(&wide(&doubled))?), format!(r"\\?\{path}"));
    let trailing = format!(r"{path}\");
    assert_eq!(text(&subprocess_path(&wide(&trailing))?), format!(r"\\?\{trailing}"));
    for unqualified in [
        path.replacen(r"E:\", "", 1),
        path.replacen(r"E:\", r"\", 1),
        path.replacen(r"\install\", r"\install\..\", 1),
        path.replacen(r"\install\", r"\install\.\", 1),
    ] {
        assert!(matches!(subprocess_path(&wide(&unqualified)), Err(LongPathError::Unqualified)));
    }
    Ok(())
}

#[test]
fn an_extended_path_returns_to_ordinary_spelling_only_when_short_and_ordinary()
-> Result<(), LongPathError> {
    assert_eq!(text(&subprocess_path(&wide(r"\\?\E:\ComfyUI"))?), r"E:\ComfyUI");
    assert_eq!(text(&subprocess_path(&wide(r"\\?\UNC\server\share\a"))?), r"\\server\share\a");
    assert_eq!(
        text(&subprocess_executable(&wide(r"\\?\E:\a\python.exe"))?),
        r"\\?\E:\a\python.exe"
    );
    for kept in [r"\\?\E:\folder\CON\child", r"\\?\E:\trailing.\child", r"\\?\E:\a\\b"] {
        assert_eq!(text(&subprocess_path(&wide(kept))?), kept);
    }
    let long = format!(r"\\?\{}", deep(r"E:\install\", 260));
    assert_eq!(text(&subprocess_path(&wide(&long))?), long);
    Ok(())
}

#[test]
fn a_deep_working_directory_becomes_its_nearest_ancestor_that_fits() -> Result<(), LongPathError> {
    let directory = deep(r"E:\install\", 400);
    let spelled = text(&subprocess_working_directory(&wide(&directory))?);
    assert!(spelled.len() < LEGACY_PATH_UNITS && spelled.len() >= LEGACY_PATH_UNITS - 41);
    assert!(directory.starts_with(&format!(r"{spelled}\")));
    let extended = format!(r"\\?\{directory}");
    assert_eq!(text(&subprocess_working_directory(&wide(&extended))?), spelled);

    let share = deep(r"\\server\share\", 400);
    let spelled = text(&subprocess_working_directory(&wide(&share))?);
    assert!(spelled.len() < LEGACY_PATH_UNITS && share.starts_with(&spelled));
    assert!(spelled.starts_with(r"\\server\share\"));

    // An ancestor only the extended namespace can name is passed over for one that is ordinary.
    let device = format!(r"E:\root\CON\{}\{}", "d".repeat(200), "e".repeat(200));
    assert_eq!(text(&subprocess_working_directory(&wide(&device))?), r"E:\root");
    Ok(())
}

#[test]
fn a_name_longer_than_any_namespace_allows_is_refused() {
    let name = "n".repeat(COMPONENT_UNITS + 1);
    for path in [format!(r"E:\{name}\main.py"), format!(r"\\?\E:\{name}"), format!("E:/{name}")] {
        for spell in [subprocess_path, subprocess_executable, subprocess_working_directory] {
            assert!(matches!(spell(&wide(&path)), Err(LongPathError::ComponentTooLong)));
        }
    }
    let fits = format!(r"E:\{}\main.py", "n".repeat(COMPONENT_UNITS));
    assert!(subprocess_path(&wide(&fits)).is_ok());
}

#[test]
fn the_user_facing_spelling_has_no_namespace_prefix() -> Result<(), LongPathError> {
    for (source, expected) in [
        (r"\\?\E:\ComfyUI", r"E:\ComfyUI"),
        (r"\\?\UNC\server\share", r"\\server\share"),
        (r"E:\ComfyUI", r"E:\ComfyUI"),
    ] {
        assert_eq!(text(&logical(&wide(source))?), expected);
    }
    assert!(!exceeds_legacy_limit(&wide(&format!(r"\\?\{}", deep(r"E:\i\", 259)))));
    assert!(exceeds_legacy_limit(&wide(&format!(r"\\?\{}", deep(r"E:\i\", 260)))));
    assert!(exceeds_legacy_limit(&wide(&deep(r"E:\i\", 260))));
    Ok(())
}
