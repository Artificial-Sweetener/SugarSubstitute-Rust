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
"""Derive the reusable group chrome a Cube layout exports with its template."""

from __future__ import annotations

from typing import Any, Dict, List, Mapping, Optional, Sequence, Tuple

from .layout_group_metadata import (
    group_targets_cube,
    sanitize_cube_layout_group_metadata,
)
from .layout_values import (
    coerce_float,
    coerce_vec2,
    coerce_vec4,
    is_finite_number,
    round_value,
)

_DEFAULT_CHROME_MARGIN_LEFT = 10.0
_DEFAULT_CHROME_MARGIN_RIGHT = 10.0
_DEFAULT_CHROME_MARGIN_BOTTOM = 10.0
_DEFAULT_CHROME_MARGIN_INNER_TOP = 26.0
_DEFAULT_CHROME_PADDING_X = 2.0
_DEFAULT_CHROME_PADDING_Y = 2.0
_DEFAULT_CHROME_PADDING_TOP_EXTRA = 0.0
_DEFAULT_CHROME_HEADER_HEIGHT = 32.0


def normalize_layout_groups(
    groups: Sequence[Mapping[str, Any]],
    origin: Sequence[float],
    node_entries: Mapping[str, Dict[str, Any]],
    marker_entries: Mapping[str, Dict[str, Any]],
    *,
    canonical_cube_id: str,
    canonical_default_alias: str,
    canonical_version: str,
    canonical_name_locked: bool,
) -> List[Dict[str, Any]]:
    """Normalize persisted groups and drop ones that no longer bound content."""

    if not groups:
        return []

    node_positions: List[Sequence[float]] = []
    for entry in node_entries.values():
        pos = entry.get("pos")
        if isinstance(pos, (list, tuple)) and len(pos) == 2:
            node_positions.append(pos)
    for entry in marker_entries.values():
        pos = entry.get("pos")
        if isinstance(pos, (list, tuple)) and len(pos) == 2:
            node_positions.append(pos)

    normalized: List[Dict[str, Any]] = []
    for group in groups:
        data = dict(group)
        bounding = coerce_vec4(group.get("bounding"))
        include = True
        if bounding:
            bounding[0] = round_value(bounding[0] - origin[0])
            bounding[1] = round_value(bounding[1] - origin[1])
            data["bounding"] = bounding
            if node_positions:
                bx, by, bw, bh = bounding
                include = any(
                    bx <= pos[0] <= bx + bw and by <= pos[1] <= by + bh
                    for pos in node_positions
                )
        sugarcubes = data.get("sugarcubes")
        if isinstance(sugarcubes, Mapping):
            cleaned = sanitize_cube_layout_group_metadata(
                sugarcubes,
                canonical_cube_id=canonical_cube_id,
                canonical_default_alias=canonical_default_alias,
                canonical_version=canonical_version,
                canonical_name_locked=canonical_name_locked,
            )
            chrome = _derive_reusable_group_chrome(
                origin,
                node_entries,
                marker_entries,
                cleaned,
            )
            if chrome and group_targets_cube(cleaned, canonical_cube_id):
                data["bounding"] = chrome["bounding"]
                cleaned["bounds"] = chrome["bounds"]
            if (
                canonical_name_locked
                and group_targets_cube(cleaned, canonical_cube_id)
                and canonical_default_alias
            ):
                data["title"] = canonical_default_alias
            data["sugarcubes"] = cleaned
        if include:
            normalized.append(data)
    return normalized


def _derive_reusable_group_chrome(
    origin: Sequence[float],
    node_entries: Mapping[str, Dict[str, Any]],
    marker_entries: Mapping[str, Dict[str, Any]],
    metadata: Mapping[str, Any],
) -> Optional[Dict[str, Any]]:
    """Derive reusable cube chrome geometry from normalized content layout."""

    content = _compute_layout_content_bounds(node_entries, marker_entries)
    if content is None:
        return None
    padding = _resolve_chrome_padding(metadata.get("bounds"))
    header = _resolve_chrome_header(metadata.get("bounds"))
    min_x, min_y, max_x, max_y = content
    top_margin = (
        padding["y"]
        + padding["top_extra"]
        + header["height"]
        + _DEFAULT_CHROME_MARGIN_INNER_TOP
    )
    rel_x = min_x - _DEFAULT_CHROME_MARGIN_LEFT
    rel_y = min_y - top_margin
    rel_w = max_x - min_x + _DEFAULT_CHROME_MARGIN_LEFT + _DEFAULT_CHROME_MARGIN_RIGHT
    rel_h = max_y - min_y + top_margin + _DEFAULT_CHROME_MARGIN_BOTTOM
    bounding = [
        round_value(rel_x),
        round_value(rel_y),
        round_value(rel_w),
        round_value(rel_h),
    ]
    bounds = {
        "x": round_value(origin[0] + rel_x),
        "y": round_value(origin[1] + rel_y),
        "w": round_value(rel_w),
        "h": round_value(rel_h),
        "padding": {
            "x": round_value(padding["x"]),
            "y": round_value(padding["y"]),
            "top_extra": round_value(padding["top_extra"]),
        },
        "header": {"height": round_value(header["height"])},
    }
    return {"bounding": bounding, "bounds": bounds}


def _compute_layout_content_bounds(
    node_entries: Mapping[str, Dict[str, Any]],
    marker_entries: Mapping[str, Dict[str, Any]],
) -> Optional[Tuple[float, float, float, float]]:
    """Compute normalized layout content bounds for reusable chrome."""

    min_x = float("inf")
    min_y = float("inf")
    max_x = float("-inf")
    max_y = float("-inf")
    for entry in list(node_entries.values()) + list(marker_entries.values()):
        pos = coerce_vec2(entry.get("pos"))
        size = coerce_vec2(entry.get("size"))
        if pos is None or size is None:
            continue
        width = max(0.0, size[0])
        height = max(0.0, size[1])
        min_x = min(min_x, pos[0])
        min_y = min(min_y, pos[1])
        max_x = max(max_x, pos[0] + width)
        max_y = max(max_y, pos[1] + height)
    if not all(map(is_finite_number, (min_x, min_y, max_x, max_y))):
        return None
    return min_x, min_y, max_x, max_y


def _resolve_chrome_padding(bounds: Any) -> Dict[str, float]:
    """Resolve reusable chrome padding metadata from saved bounds."""

    padding = bounds.get("padding") if isinstance(bounds, Mapping) else None
    if not isinstance(padding, Mapping):
        padding = {}
    return {
        "x": coerce_float(padding.get("x"), _DEFAULT_CHROME_PADDING_X),
        "y": coerce_float(padding.get("y"), _DEFAULT_CHROME_PADDING_Y),
        "top_extra": coerce_float(
            padding.get("top_extra"), _DEFAULT_CHROME_PADDING_TOP_EXTRA
        ),
    }


def _resolve_chrome_header(bounds: Any) -> Dict[str, float]:
    """Resolve reusable chrome header metadata from saved bounds."""

    header = bounds.get("header") if isinstance(bounds, Mapping) else None
    if not isinstance(header, Mapping):
        header = {}
    return {"height": coerce_float(header.get("height"), _DEFAULT_CHROME_HEADER_HEIGHT)}
