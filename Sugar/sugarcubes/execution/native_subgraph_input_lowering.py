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
#    SugarCubes - composable workflow units for ComfyUI
#    Copyright (C) 2026  Artificial Sweetener and contributors
"""Lower ordered native subgraph inputs into executable prompt values."""

from __future__ import annotations

from collections.abc import Callable, Mapping
from copy import deepcopy

from ..cube_model.native_subgraph_defaults import (
    NativeSubgraphDefaultError,
    native_boundary_widget_names,
    native_widget_defaults,
)
from .errors import CubeLoweringError
from .native_subgraph_values import class_type
from .native_subgraph_values import definition
from .native_subgraph_values import sequence


def lower_native_node_inputs(
    node: Mapping[str, object],
    *,
    scope_name: str,
    links: Mapping[object, Mapping[str, object]],
    definitions: Mapping[str, object],
    resolve_link: Callable[[Mapping[str, object]], object],
) -> dict[str, object]:
    """Resolve native links and saved widget values in authored order.

    A field behind a boundary that supplies nothing keeps its own saved value, as in ComfyUI.

    Args:
        node: Serialized native node whose inputs are being lowered.
        scope_name: Stable diagnostic identity for the containing subgraph.
        links: Links indexed within the containing subgraph.
        definitions: Exact node definitions embedded with the Cube.
        resolve_link: Resolves one link of the scope, or None when it supplies nothing.
    """

    entries = sequence(node.get("inputs"), "subgraph node inputs")
    node_class = class_type(node, f"{scope_name}:node")
    try:
        defaults = native_widget_defaults(
            node,
            definition(definitions, node_class),
            native_boundary_widget_names(node, links),
        )
    except NativeSubgraphDefaultError as error:
        raise CubeLoweringError(
            "execution.lowering.invalid_native_widget_defaults",
            str(error),
        ) from error
    result: dict[str, object] = {}
    for value in entries:
        if not isinstance(value, Mapping):
            continue
        name = value.get("name")
        if not isinstance(name, str) or not name:
            continue
        link = links.get(value.get("link"))
        if link is not None:
            supplied = resolve_link(link)
            result[name] = (
                deepcopy(defaults[name])
                if supplied is None and name in defaults
                else supplied
            )
        elif isinstance(value.get("widget"), Mapping) and name in defaults:
            result[name] = deepcopy(defaults[name])
        else:
            result[name] = None
    return result
