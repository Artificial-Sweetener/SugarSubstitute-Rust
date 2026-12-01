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
"""Read and persist LiteGraph node execution modes across SugarCubes host boundaries."""

from __future__ import annotations

from collections.abc import Mapping, MutableMapping
from typing import TypeGuard

_MODE_FIELD = "mode"
ALWAYS_MODE = 0
NEVER_MODE = 2
BYPASS_MODE = 4
INACTIVE_MODES = frozenset((NEVER_MODE, BYPASS_MODE))


def integer_mode(value: object) -> TypeGuard[int]:
    """Distinguish a native integer mode from JSON booleans."""
    return isinstance(value, int) and not isinstance(value, bool)


def canonical_mode(value: object) -> TypeGuard[int]:
    """The canonical Cube workflow accepts all five LiteGraph enum members."""
    return integer_mode(value) and value in range(5)


def mode_or_active(value: object) -> int:
    """Lower any stored integer verbatim and treat other values as active."""
    return value if integer_mode(value) else ALWAYS_MODE


def node_mode(node: Mapping[str, object]) -> int:
    """Read the effective mode of an execution graph node."""
    return mode_or_active(node.get(_MODE_FIELD, ALWAYS_MODE))


def authored_node_mode(node: object) -> int | None:
    """Cube documents persist positive integer modes and omit the default."""
    if not isinstance(node, Mapping):
        return None
    value = node.get(_MODE_FIELD)
    return value if integer_mode(value) and value > 0 else None


def stored_node_mode(node: Mapping[str, object]) -> object:
    """Read a stored slot before the caller applies its own schema or diagnostic."""
    return node.get(_MODE_FIELD)


def activation_fields(bypassed: bool) -> dict[str, int]:
    """Materialized instances explicitly persist active or bypassed mode."""
    return {_MODE_FIELD: BYPASS_MODE if bypassed else ALWAYS_MODE}


def copy_authored_mode(source: object, target: MutableMapping[str, object]) -> None:
    """Copy a positive authored mode while leaving other target fields alone."""
    mode = authored_node_mode(source)
    if mode is not None:
        target[_MODE_FIELD] = mode


def normalize_imported_mode(extras: MutableMapping[str, object]) -> bool:
    """Normalize an imported node in place and report whether its mode was valid or absent."""
    mode = authored_node_mode(extras)
    if _MODE_FIELD in extras and mode is None:
        extras.pop(_MODE_FIELD, None)
        return False
    if mode is not None:
        extras[_MODE_FIELD] = mode
    return True


def set_script_bypass(node: MutableMapping[str, object], bypassed: bool) -> None:
    """Disabling writes bypass. Enabling clears only an existing bypass marker."""
    if bypassed:
        node[_MODE_FIELD] = BYPASS_MODE
    elif stored_node_mode(node) == BYPASS_MODE:
        node.pop(_MODE_FIELD, None)
