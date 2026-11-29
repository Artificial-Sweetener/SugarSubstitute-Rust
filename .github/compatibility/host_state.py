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
