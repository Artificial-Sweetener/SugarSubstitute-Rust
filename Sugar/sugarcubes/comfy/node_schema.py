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
"""Resolve the installed node-definition ABI used by export and spatial analysis."""

from collections.abc import Callable
from importlib import import_module
from typing import Protocol, cast


def installed_node_internal_type() -> object:
    """Read Comfy's optional marker when the exporter first resolves its installed registry."""
    try:
        module = import_module("comfy_api.internal")
    except (ImportError, ModuleNotFoundError):
        return None
    return getattr(module, "_ComfyNodeInternal", None)


def v1_node_info_factory(node: object) -> Callable[[], object] | None:
    """Capture the bound factory once, preserving descriptor binding and native exceptions."""
    factory: object = getattr(node, "GET_NODE_INFO_V1", None)
    return factory if callable(factory) else None


class _LegacyNode(Protocol):
    """Describe the currently installed bound input method when a caller needs a second lookup."""

    def INPUT_TYPES(self) -> object:
        """Read the installed input definition."""


def legacy_input_factory(
    node: object, *, reread_on_call: bool = False
) -> Callable[[], object] | None:
    """Capture a callable schema factory, preserving mask loading's second live method lookup."""
    factory: object = getattr(node, "INPUT_TYPES", None)
    if not callable(factory):
        return None
    if reread_on_call:
        return lambda: cast(_LegacyNode, node).INPUT_TYPES()
    return factory


def legacy_node_outputs(node: object, default: object) -> object:
    """Preserve the return declaration and the requesting consumer's missing-value default."""
    return getattr(node, "RETURN_TYPES", default)


def legacy_output_node_marker(node: object) -> object:
    """Read the native output flag while leaving truthiness or identity comparison to the caller."""
    return getattr(node, "OUTPUT_NODE", False)
