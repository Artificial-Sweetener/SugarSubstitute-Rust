// SPDX-License-Identifier: AGPL-3.0-or-later
// Copyright (C) 2026 Artificial Sweetener and contributors
//! Give a deep installation one short name for code that cannot take a long path.
//!
//! Code outside the application fails on a path at the legacy limit: the graphics driver ends
//! a process whose image path reaches it, Windows refuses drop registration and crash helper
//! registration there, the browser stores nothing below a profile folder that deep, and no
//! process starts in a working directory that long. A deep installation is therefore reached
//! through one junction at its volume's root. [`image`] and [`short`] spell a path through it
//! for that code alone; inside the application every path keeps the installation's own
//! spelling, and [`installed`] translates a path such code reports back.
//!
//! The functions are lexical. The process entry creates or reads the junction and adopts the
//! pair once.
use super::{BACKSLASH, COLON, LEGACY_PATH_UNITS, LongPathError, extended, logical};
use std::sync::OnceLock;

/// The leading part of every alias name at a volume's root.
pub const NAME: &str = ".SugarSubstitute-";
const HASH_DIGITS: usize = 16;
/// Units of the longest executable path below an installation:
/// `\releases\<generation>\sugarsubstitute-launcher.exe`.
const IMAGE_TAIL_UNITS: usize = 71;
/// Units the browser needs below its profile folder for its deepest stored file.
pub const BROWSER_ROOM_UNITS: usize = 160;
/// Units of the deepest path outside code needs below an installation: the browser's files
/// below the 26 units of `\user\desktop-data\profile`.
const DEEPEST_TAIL_UNITS: usize = 26 + BROWSER_ROOM_UNITS;

struct Adopted {
    installation: Vec<u16>,
    alias: Vec<u16>,
}

static ADOPTED: OnceLock<Adopted> = OnceLock::new();
static COPIED: OnceLock<()> = OnceLock::new();

/// The crash libraries Windows Error Reporting must reach by a short path that crosses no
/// junction: the crash client, and the fail-fast helper Windows loads from beside it.
pub const COPIED_LIBRARIES: [&str; 2] = ["sugarsubstitute_crashpad_client.dll", "crashpad_wer.dll"];
/// The trailing part of the name of the folder beside an alias that holds copies of those
/// libraries, one folder for each release.
pub const LIBRARIES: &str = "-libraries";

/// Whether a path outside code needs below `installation` reaches the legacy path limit.
#[must_use]
pub fn needed(installation: &[u16]) -> bool {
    installation.len() + DEEPEST_TAIL_UNITS >= LEGACY_PATH_UNITS
}

/// A name for `folder` at its volume's root, `<drive>:\<prefix><hash>`, stable across runs
/// and distinct for each folder. `None` for a folder that is not on a lettered drive.
#[must_use]
pub fn volume_name(folder: &[u16], prefix: &str) -> Option<Vec<u16>> {
    let folder = logical(folder).ok()?;
    if folder.len() < 3 || folder[1] != COLON || folder[2] != BACKSLASH {
        return None;
    }
    // FNV-1a over the case-folded path.
    let mut hash = 0xcbf2_9ce4_8422_2325_u64;
    for unit in &folder {
        for byte in fold(*unit).to_le_bytes() {
            hash = (hash ^ u64::from(byte)).wrapping_mul(0x0000_0100_0000_01b3);
        }
    }
    let mut name = folder[..3].to_vec();
    if let Ok(letter) = u8::try_from(name[0]) {
        name[0] = u16::from(letter.to_ascii_uppercase());
    }
    name.extend(prefix.encode_utf16());
    name.extend(format!("{hash:016x}").encode_utf16());
    Some(name)
}

/// The alias of an installation.
#[must_use]
pub fn root(installation: &[u16]) -> Option<Vec<u16>> {
    volume_name(installation, NAME)
}

/// The alias `image` is spelled under, when it is an executable started through one.
#[must_use]
pub fn root_of(image: &[u16]) -> Option<&[u16]> {
    let length = 3 + NAME.len() + HASH_DIGITS;
    let candidate = image.get(..length)?;
    let named = candidate[1] == COLON
        && candidate[2] == BACKSLASH
        && candidate[3..3 + NAME.len()].iter().copied().eq(NAME.encode_utf16())
        && candidate[3 + NAME.len()..]
            .iter()
            .all(|unit| u8::try_from(*unit).is_ok_and(|digit| digit.is_ascii_hexdigit()));
    (named && image.get(length).is_some_and(|unit| *unit == BACKSLASH)).then_some(candidate)
}

/// Record that `alias` leads to `installation` for the rest of this process. The first pair
/// stands; returns whether this call recorded it.
pub fn adopt(installation: &[u16], alias: &[u16]) -> bool {
    let Ok(installation) = logical(installation) else { return false };
    ADOPTED.set(Adopted { installation, alias: alias.to_vec() }).is_ok()
}

/// The installation's spelling of `path`: a path under the adopted alias is named under the
/// installation, in the extended-length namespace when it reaches the legacy limit.
///
/// # Errors
/// Rejects an installed path that no namespace can represent.
pub fn installed(path: &[u16]) -> Result<Vec<u16>, LongPathError> {
    let Some(adopted) = ADOPTED.get() else { return Ok(path.to_vec()) };
    match respelled(path, &adopted.alias, &adopted.installation) {
        Some(installed) if installed.len() >= LEGACY_PATH_UNITS => extended(&installed),
        Some(installed) => Ok(installed),
        None => Ok(path.to_vec()),
    }
}

/// The spelling to start an executable or load a library under: through the adopted alias
/// when the file belongs to an installation whose executables reach the legacy limit. Every
/// image of such an installation gets it, so its processes share one spelling.
#[must_use]
pub fn image(file: &[u16]) -> Option<Vec<u16>> {
    let adopted = ADOPTED.get()?;
    if adopted.installation.len() + IMAGE_TAIL_UNITS < LEGACY_PATH_UNITS {
        return None;
    }
    let plain = logical(file).ok()?;
    respelled(&plain, &adopted.installation, &adopted.alias)
        .filter(|aliased| aliased.len() < LEGACY_PATH_UNITS)
}

/// The folder beside `alias` that holds the copied libraries. Windows Error Reporting loads
/// a fail-fast helper neither through a junction nor by a path at the legacy limit, so a deep
/// installation's crash libraries are copied there, each release in its own folder.
#[must_use]
pub fn libraries(alias: &[u16]) -> Vec<u16> {
    alias.iter().copied().chain(LIBRARIES.encode_utf16()).collect()
}

/// The alias this process adopted.
#[must_use]
pub fn adopted() -> Option<&'static [u16]> {
    ADOPTED.get().map(|adopted| &adopted.alias[..])
}

/// Record that the adopted alias's copied libraries exist, for the rest of this process.
pub fn adopt_libraries() {
    COPIED.get_or_init(|| ());
}

/// The spelling to load and register a copied library under: its release's copy beside the
/// adopted alias, once the copies exist; otherwise the spelling of any other image.
#[must_use]
pub fn library(file: &[u16]) -> Option<Vec<u16>> {
    let aliased = image(file)?;
    if COPIED.get().is_none() {
        return Some(aliased);
    }
    // `<release>`\`<file>`: each release keeps its own copies, so an update never replaces one
    // a running release still has loaded.
    let mut parts = aliased.rsplit(|unit| *unit == BACKSLASH);
    let (leaf, release) = (parts.next()?, parts.next()?);
    let mut copied = libraries(&ADOPTED.get()?.alias);
    for part in [release, leaf] {
        copied.push(BACKSLASH);
        copied.extend_from_slice(part);
    }
    Some(copied)
}

/// The spelling of `path` for code that needs `room` more units below it and cannot pass the
/// legacy limit: through the adopted alias, when the path lies in the installation, its own
/// spelling does not leave that room and the alias does.
#[must_use]
pub fn short(path: &[u16], room: usize) -> Option<Vec<u16>> {
    let adopted = ADOPTED.get()?;
    let plain = logical(path).ok()?;
    if plain.len() + room < LEGACY_PATH_UNITS {
        return None;
    }
    respelled(&plain, &adopted.installation, &adopted.alias)
        .filter(|aliased| aliased.len() + room < LEGACY_PATH_UNITS)
}

/// `path` with its leading folder `from` replaced by `to`, when `path` lies below `from`.
fn respelled(path: &[u16], from: &[u16], to: &[u16]) -> Option<Vec<u16>> {
    let rest = path.get(from.len()..)?;
    let below = rest.first().is_some_and(|unit| *unit == BACKSLASH)
        && path[..from.len()].iter().zip(from).all(|(a, b)| fold(*a) == fold(*b));
    below.then(|| to.iter().chain(rest).copied().collect())
}

fn fold(unit: u16) -> u16 {
    if (u16::from(b'A')..=u16::from(b'Z')).contains(&unit) { unit + 32 } else { unit }
}

/// This process's executable in the installation's spelling.
///
/// # Errors
/// Returns the failure of reading the image path, or of spelling it.
#[cfg(windows)]
pub fn own_image() -> std::io::Result<std::path::PathBuf> {
    use std::os::windows::ffi::{OsStrExt as _, OsStringExt as _};
    let image = std::env::current_exe()?;
    let units: Vec<u16> = image.as_os_str().encode_wide().collect();
    let installed = installed(&units).map_err(std::io::Error::other)?;
    Ok(std::ffi::OsString::from_wide(&installed).into())
}

/// This process's executable; only Windows starts executables through an alias.
///
/// # Errors
/// Returns the failure of reading the image path.
#[cfg(not(windows))]
pub fn own_image() -> std::io::Result<std::path::PathBuf> {
    std::env::current_exe()
}

#[cfg(test)]
mod tests {
    use super::*;

    fn wide(text: &str) -> Vec<u16> {
        text.encode_utf16().collect()
    }

    #[test]
    fn an_installation_has_one_short_name_at_its_volume_root() {
        let deep = format!(
            r"E:\{}\SugarSubstitute",
            ["folder-of-forty-characters-0000000000000"; 5].join(r"\")
        );
        let alias = root(&wide(&deep));
        assert_eq!(alias, root(&wide(&deep.to_uppercase().replace("E:", "e:"))));
        assert_ne!(alias, root(&wide(&format!("{deep}2"))));
        let alias = alias.unwrap_or_default();
        assert_eq!(alias.len(), 3 + NAME.len() + HASH_DIGITS);
        let image = [alias.clone(), wide(r"\releases\0123\sugarsubstitute.exe")].concat();
        assert_eq!(root_of(&image), Some(&alias[..]));
        assert_eq!(root_of(&alias), None, "the alias itself is not an image");
        assert_eq!(root_of(&wide(r"E:\.SugarSubstitute-profile-0123456789abcdef\x.exe")), None);
        assert_eq!(root(&wide(r"\\server\share\SugarSubstitute")), None);
        assert!(needed(&wide(&deep)));
        assert!(!needed(&wide(r"E:\SugarSubstitute")));
        // The browser's profile is the deepest need, well before an executable's path.
        assert!(needed(&wide(&format!(r"E:\{}", "a".repeat(80)))));
    }

    #[test]
    fn an_adopted_installation_starts_its_executables_through_the_alias()
    -> Result<(), LongPathError> {
        let text = |units: &[u16]| String::from_utf16_lossy(units);
        let deep =
            format!(r"Q:\{}\Adopted", ["folder-of-forty-characters-0000000000000"; 6].join(r"\"));
        let alias = root(&wide(&deep)).unwrap_or_default();
        assert!(adopt(&wide(&deep), &alias));
        assert!(!adopt(&wide(r"Q:\other"), &alias), "the first pair stands");
        let image = format!(r"{deep}\releases\0123\sugarsubstitute.exe");
        let through = format!(r"{}\releases\0123\sugarsubstitute.exe", text(&alias));
        assert_eq!(text(&super::super::subprocess_executable(&wide(&image))?), through);
        let extended = text(&extended(&wide(&image))?);
        assert_eq!(text(&super::super::subprocess_executable(&wide(&extended))?), through);
        assert_eq!(text(&installed(&wide(&through))?), extended);
        let outside = r"Q:\python\python.exe";
        assert_eq!(text(&super::super::subprocess_executable(&wide(outside))?), outside);
        assert_eq!(text(&installed(&wide(outside))?), outside);
        // The browser's profile and a child's working directory use the same alias.
        let profile = format!(r"{deep}\user\desktop-data\profile");
        let through = format!(r"{}\user\desktop-data\profile", text(&alias));
        let spelled = short(&wide(&profile), BROWSER_ROOM_UNITS).unwrap_or_default();
        assert_eq!(text(&spelled), through);
        assert_eq!(text(&installed(&spelled)?), text(&super::extended(&wide(&profile))?));
        assert_eq!(short(&wide(r"Q:\elsewhere\profile"), BROWSER_ROOM_UNITS), None);
        assert_eq!(
            short(&wide(&format!(r"{deep}\x")), 0),
            None,
            "a path that fits keeps its spelling"
        );
        // A crash library is spelled through the alias until its copy exists.
        let library = format!(r"{deep}\releases\0123\crashpad_wer.dll");
        assert_eq!(
            text(&super::library(&wide(&library)).unwrap_or_default()),
            format!(r"{}\releases\0123\crashpad_wer.dll", text(&alias))
        );
        adopt_libraries();
        assert_eq!(
            text(&super::library(&wide(&library)).unwrap_or_default()),
            format!(r"{}-libraries\0123\crashpad_wer.dll", text(&alias))
        );
        assert_eq!(super::library(&wide(r"Q:\elsewhere\crashpad_wer.dll")), None);
        assert_eq!(adopted(), Some(&alias[..]));
        let folder = format!(r"{deep}\ComfyUI");
        assert_eq!(
            text(&super::super::subprocess_working_directory(&wide(&folder))?),
            format!(r"{}\ComfyUI", text(&alias))
        );
        Ok(())
    }

    #[test]
    fn a_path_is_respelled_only_below_its_folder() {
        let from = wide(r"E:\Deep\Sugar");
        let to = wide(r"E:\.s");
        let text = |units: Option<Vec<u16>>| units.map(|units| String::from_utf16_lossy(&units));
        assert_eq!(
            text(respelled(&wide(r"e:\deep\sugar\releases\a.exe"), &from, &to)).as_deref(),
            Some(r"E:\.s\releases\a.exe")
        );
        assert_eq!(text(respelled(&wide(r"E:\Deep\Sugar2\a.exe"), &from, &to)), None);
        assert_eq!(text(respelled(&wide(r"E:\Deep\Sugar"), &from, &to)), None);
        assert_eq!(text(respelled(&wide(r"E:\Other\a.exe"), &from, &to)), None);
    }
}
