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
"""Compare measured host states supplied by an installed browser scenario."""

from __future__ import annotations

import json
from itertools import islice
from pathlib import Path
from collections.abc import Iterator
from typing import Any

_MISSING = object()


def _differences(before: Any, after: Any, path: str) -> Iterator[tuple[str, Any, Any]]:
    """Walk JSON objects and arrays, distinguishing absent members from JSON null."""
    if isinstance(before, dict) and isinstance(after, dict):
        for key in sorted(before.keys() | after.keys()):
            token = key.replace("~", "~0").replace("/", "~1")
            yield from _differences(
                before.get(key, _MISSING), after.get(key, _MISSING), f"{path}/{token}"
            )
    elif isinstance(before, list) and isinstance(after, list):
        for index in range(max(len(before), len(after))):
            yield from _differences(
                before[index] if index < len(before) else _MISSING,
                after[index] if index < len(after) else _MISSING,
                f"{path}/{index}",
            )
    elif before != after or isinstance(before, bool) != isinstance(after, bool):
        yield path, before, after


def _value(value: Any) -> str:
    """Keep inline values readable while retaining the full originals in the artifact."""
    if value is _MISSING:
        return "<absent>"
    text = json.dumps(value, ensure_ascii=False)
    return text if len(text) <= 220 else text[:219] + "…"


def artifact_path(directory: Path, raw: str) -> Path | None:
    """Resolve a Playwright runner's artifact-relative path after downloading it on another OS."""
    _, marker, tail = raw.replace("\\", "/").partition("/artifacts/")
    if not marker or not tail:
        return None
    root = (directory / "artifacts").resolve()
    relative = Path("artifacts") / tail
    return relative if (directory / relative).resolve().is_relative_to(root) else None


def screenshot_regions(
    directory: Path, attachments: list[dict[str, Any]]
) -> dict[str, str]:
    """Read geometry measured from the retained Playwright pixel diff for each named screenshot."""
    regions: dict[str, str] = {}
    for item in attachments:
        path = artifact_path(directory, item.get("path", ""))
        if path is None or not path.name.endswith("-diff.png"):
            continue
        try:
            data = json.loads((directory / path).with_suffix(".json").read_bytes())
            bounds = data["bounds"]
            width, height = data["diffSize"]
            count = data["highlightPixels"]
            if (
                not isinstance(bounds, list)
                or len(bounds) != 4
                or not all(type(n) is int for n in (*bounds, width, height, count))
            ):
                continue
            left, top, right, bottom = bounds
            if not (
                0 <= left < right <= width
                and 0 <= top < bottom <= height
                and 0 < count <= (right - left) * (bottom - top)
            ):
                continue
            name = path.name.removesuffix("-diff.png") + ".png"
            regions[name] = (
                f"{count} highlighted pixels inside x={left}..{right - 1}, y={top}..{bottom - 1} from the snapshot’s top left"
            )
        except (OSError, ValueError, KeyError, TypeError):
            continue
    return regions


REFERENCE_LINE_ENDINGS = "Only LF/CRLF serialization differs. JSON values match. Restore the reference file with the repository's declared line endings."


def json_snapshot_summaries(
    directory: Path, attachments: list[dict[str, Any]]
) -> dict[str, str]:
    """Compare each measured JSON attachment with Playwright's adjacent copy of its exact reference."""
    summaries = {}
    for attachment in attachments:
        relative = artifact_path(directory, attachment.get("path", ""))
        if relative is None or not relative.name.endswith("-actual.json"):
            continue
        actual = directory / relative
        basename = relative.name.removesuffix("-actual.json")
        expected = actual.with_name(basename + "-expected.json")
        if not expected.resolve().is_relative_to((directory / "artifacts").resolve()):
            continue
        try:
            before_bytes, after_bytes = expected.read_bytes(), actual.read_bytes()
            changes = _differences(
                json.loads(before_bytes), json.loads(after_bytes), ""
            )
            if before_bytes != after_bytes and before_bytes.replace(
                b"\r\n", b"\n"
            ) == after_bytes.replace(b"\r\n", b"\n"):
                summaries[basename + ".json"] = REFERENCE_LINE_ENDINGS
                continue
            fields = []
            for pointer, before, after in islice(changes, 3):
                # A detached named element is easier to locate by its label than by its full style record.
                if before is _MISSING or after is _MISSING:
                    if isinstance(before, dict) and "name" in before:
                        before = {
                            key: before[key] for key in ("name", "box") if key in before
                        }
                    if isinstance(after, dict) and "name" in after:
                        after = {
                            key: after[key] for key in ("name", "box") if key in after
                        }
                fields.append(f"{pointer or '/'} {_value(before)} → {_value(after)}")
            remaining = sum(1 for _ in changes)
            if remaining:
                fields.append(f"{remaining} more in {actual.name} and {expected.name}")
        except (OSError, ValueError, UnicodeError):
            continue
        if fields:
            summaries[basename + ".json"] = " | ".join(fields)
    return summaries


def _changed_fields(
    control: tuple[Any, ...], candidate: tuple[Any, ...]
) -> Iterator[str]:
    """Format changes within capture points that both installations reached."""
    shared = min(len(control), len(candidate))
    for path, before, after in _differences(
        list(control[:shared]), list(candidate[:shared]), ""
    ):
        yield f"{path}  {_value(before)} → {_value(after)}".replace("````", "----")


def first_measurement_change(
    control: tuple[Any, ...], candidate: tuple[Any, ...]
) -> str:
    """Identify the first divergent field or missing measurement in the issue summary."""
    field = next(_changed_fields(control, candidate), "")
    if not field and len(control) != len(candidate):
        return f"Captured measurement points: control {len(control)}, candidate {len(candidate)}"
    return field


def measurement_excerpt(
    control: tuple[Any, ...], candidate: tuple[Any, ...]
) -> list[str]:
    """Report each shared capture by ordinal and identify where either run stopped recording."""
    if not control and not candidate:
        return []
    counts = []
    if len(control) != len(candidate):
        counts = [
            f"Captured measurement points: control {len(control)}, candidate {len(candidate)}. The artifact contains the available values.",
            "",
        ]
    lines = list(islice(_changed_fields(control, candidate), 6))
    return counts + (
        [
            "Observed host fields (control → candidate, indexed by capture order):",
            "",
            "````text",
            *lines,
            "````",
            "",
        ]
        if lines
        else []
    )
