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
"""Coerce untyped layout numbers and vectors into finite exported values."""

from __future__ import annotations

import math
from typing import Any, List, Optional


def is_finite_number(value: float) -> bool:
    """Return whether a layout number is finite."""

    return math.isfinite(value)


def coerce_vec2(value: Any) -> Optional[List[float]]:
    """Coerce a two-element sequence into numeric coordinates."""

    if isinstance(value, (list, tuple)) and len(value) == 2:
        try:
            return [float(value[0]), float(value[1])]
        except (TypeError, ValueError):
            return None
    return None


def coerce_vec4(value: Any) -> Optional[List[float]]:
    """Coerce a four-element sequence into a bounding box list."""

    if isinstance(value, (list, tuple)) and len(value) == 4:
        try:
            return [float(value[0]), float(value[1]), float(value[2]), float(value[3])]
        except (TypeError, ValueError):
            return None
    return None


def coerce_float(value: Any, default: float) -> float:
    """Coerce numeric-like layout values while keeping invalid input harmless."""

    if value is None or isinstance(value, bool):
        return default
    if isinstance(value, (int, float)):
        return float(value)
    if isinstance(value, str):
        stripped = value.strip()
        if not stripped:
            return default
        try:
            return float(stripped)
        except ValueError:
            return default
    try:
        return float(value)
    except (TypeError, ValueError):
        return default


def coerce_int_value(value: Any) -> Optional[int]:
    """Coerce workflow version values into integers when they are parseable."""

    if value is None or isinstance(value, bool):
        return None
    if isinstance(value, int):
        return value
    if isinstance(value, float):
        return int(value)
    if isinstance(value, str):
        stripped = value.strip()
        if not stripped:
            return None
        try:
            return int(stripped)
        except ValueError:
            try:
                return int(float(stripped))
            except (OverflowError, ValueError):
                return None
    try:
        return int(value)
    except (OverflowError, TypeError, ValueError):
        return None


def round_value(value: float) -> float:
    """Round persisted layout values to a stable precision."""

    return round(float(value), 6)
