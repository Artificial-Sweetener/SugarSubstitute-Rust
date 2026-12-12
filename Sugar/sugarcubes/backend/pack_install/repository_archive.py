#    SugarCubes - composable workflow units for ComfyUI
#    Copyright (C) 2026  Artificial Sweetener and contributors
#
#    This program is free software: you can redistribute it and/or modify
#    it under the terms of the GNU Affero General Public License as published by
#    the Free Software Foundation, either version 3 of the License, or
#    (at your option) any later version.
#
#    This program is distributed in the hope that it will be useful,
#    but WITHOUT ANY WARRANTY; without even the implied warranty of
#    MERCHANTABILITY or FITNESS FOR A PARTICULAR PURPOSE.  See the
#    GNU Affero General Public License for more details.
#
#    You should have received a copy of the GNU Affero General Public License
#    along with this program.  If not, see <https://www.gnu.org/licenses/>.
"""Extract a repository zip with one root and safe internal file aliases."""

from __future__ import annotations

import stat
import zipfile
from collections.abc import Callable
from pathlib import Path

from .archive import ArchiveExpansion, ArchiveLimits, extraction_target
from .entry_paths import parse_entry, validate_entry_set
from .errors import PackInstallError

_UNSAFE = "Registry source archive contains an unsafe path."
_MAX_ALIAS_BYTES = 4096


def extract_single_root_archive(
    *,
    archive_path: Path,
    target_path: Path,
    max_bytes: int = ArchiveLimits().max_total_bytes,
    cancelled: Callable[[], bool] | None = None,
) -> Path:
    """Validate paths before writing, then materialize only regular in-tree targets."""
    expansion = ArchiveExpansion(
        ArchiveLimits(max_total_bytes=max_bytes, max_file_bytes=max_bytes), cancelled
    )
    with extraction_target(target_path), zipfile.ZipFile(archive_path) as archive:
        members = archive.infolist()
        if (
            len(members) > expansion.limits.max_entries
            or sum(m.file_size for m in members) > max_bytes
        ):
            raise RuntimeError("Registry source archive expands beyond the limit.")
        try:
            entries = tuple(parse_entry(member.filename) for member in members)
            validate_entry_set(entries)
        except PackInstallError as exc:
            raise RuntimeError(_UNSAFE) from exc
        roots = {entry.path.split("/")[0] for entry in entries}
        if len(roots) != 1 or any(
            "/" not in e.path and not e.is_directory for e in entries
        ):
            raise RuntimeError("Registry source archive must contain one root folder.")
        root = target_path / roots.pop()
        regular: set[Path] = set()
        aliases: list[tuple[Path, Path]] = []
        for member, entry in zip(members, entries, strict=True):
            expansion.check_cancelled()
            destination = target_path / entry.path
            kind = stat.S_IFMT(member.external_attr >> 16)
            if entry.is_directory and kind in (0, stat.S_IFDIR):
                destination.mkdir(parents=True, exist_ok=True)
            elif entry.is_directory:
                raise RuntimeError(_UNSAFE)
            elif kind == stat.S_IFLNK:
                aliases.append((destination, _alias_target(archive, member)))
            elif kind in (0, stat.S_IFREG):
                destination.parent.mkdir(parents=True, exist_ok=True)
                expansion.member(archive, member, destination)
                regular.add(destination.resolve())
            else:
                raise RuntimeError(_UNSAFE)
        for destination, alias in aliases:
            source = (destination.parent / alias).resolve()
            if (
                alias.anchor
                or source not in regular
                or not source.is_relative_to(root.resolve())
            ):
                raise RuntimeError(_UNSAFE)
            destination.parent.mkdir(parents=True, exist_ok=True)
            with source.open("rb") as stream:
                expansion.copy(stream, destination)
        expansion.check_cancelled()
        return root


def _alias_target(archive: zipfile.ZipFile, member: zipfile.ZipInfo) -> Path:
    """Bound link metadata independently of expanded regular files."""
    with archive.open(member) as stream:
        raw = stream.read(_MAX_ALIAS_BYTES + 1)
    if not raw or len(raw) > _MAX_ALIAS_BYTES or b"\0" in raw:
        raise RuntimeError(_UNSAFE)
    try:
        return Path(raw.decode("utf-8"))
    except UnicodeDecodeError as exc:
        raise RuntimeError(_UNSAFE) from exc
