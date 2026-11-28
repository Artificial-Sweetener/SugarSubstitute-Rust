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
"""Access Comfy's process-wide nodes module and its native class registries."""

from __future__ import annotations

from collections.abc import Callable, Container, Mapping
import importlib
import sys
from typing import cast

_CLASSES = "NODE_CLASS_MAPPINGS"
_MISSING = object()


def installed_nodes_module() -> object | None:
    """Observe the module already installed in this process, without triggering an import."""
    return sys.modules.get("nodes")


def optional_nodes_module(
    loader: Callable[[str], object] | None = None,
) -> object | None:
    """Resolve the optional module, retaining import failures other than unavailability."""
    try:
        return importlib.import_module("nodes") if loader is None else loader("nodes")
    except ImportError:
        return None


def preview_node_classes() -> dict[str, object] | None:
    """Read the concrete dictionary the image and mask loaders use, requiring Comfy to import."""
    value: object = getattr(importlib.import_module("nodes"), _CLASSES, None)
    return value if isinstance(value, dict) else None


def registered_classes(module: object) -> Mapping[object, object] | None:
    """Return the live mapping including mapping implementations supplied by the host."""
    value: object = getattr(module, _CLASSES, None)
    return value if isinstance(value, Mapping) else None


def probed_definition_class(module: object, name: str) -> object | None:
    """Export probes for the attribute before demanding its current value on the same module."""
    value = _probed_classes(module)
    return value.get(name) if isinstance(value, Mapping) else None


def registry_contains_definition(module: object, name: str) -> bool:
    """Import accepts native membership, including iterable registries and their own failures."""
    value = _probed_classes(module)
    return value is not _MISSING and name in cast(Container[str], value)


def _probed_classes(module: object) -> object:
    """Keep presence probing and the subsequent required read for import and export."""
    return getattr(module, _CLASSES) if hasattr(module, _CLASSES) else _MISSING


def registered_display_name(module: object, name: str) -> object:
    """Retain the native display label for a registered export, defaulting to its class name."""
    labels: object = getattr(module, "NODE_DISPLAY_NAME_MAPPINGS", {})
    return labels[name] if isinstance(labels, Mapping) and name in labels else name
