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
"""Read the portable export definition from an installed legacy Comfy node class."""

from collections.abc import Mapping

from .node_registry import registered_display_name
from .node_schema import (
    legacy_input_factory,
    legacy_node_outputs,
    legacy_output_node_marker,
)


def legacy_export_definition(
    nodes_module: object, class_type: str, obj_class: object
) -> dict[str, object]:
    """Read legacy descriptors in export order and retain their established fallback values."""
    input_types_factory = legacy_input_factory(obj_class)
    if input_types_factory is not None:
        input_types = input_types_factory()
    else:
        input_types = {}

    info: dict[str, object] = {}
    info["input"] = input_types
    if isinstance(input_types, Mapping):
        info["input_order"] = {
            key: list(value.keys())
            for key, value in input_types.items()
            if isinstance(value, Mapping)
        }
    else:
        info["input_order"] = {}

    outputs = legacy_node_outputs(obj_class, ())
    info["output"] = list(outputs) if isinstance(outputs, (list, tuple)) else outputs

    output_is_list = getattr(obj_class, "OUTPUT_IS_LIST", None)
    if isinstance(output_is_list, (list, tuple)):
        info["output_is_list"] = list(output_is_list)
    elif isinstance(info["output"], list):
        info["output_is_list"] = [False] * len(info["output"])
    else:
        info["output_is_list"] = []

    output_names = getattr(obj_class, "RETURN_NAMES", None)
    if isinstance(output_names, (list, tuple)):
        info["output_name"] = list(output_names)
    else:
        info["output_name"] = info["output"]

    info["name"] = class_type
    info["display_name"] = registered_display_name(nodes_module, class_type)

    description = getattr(obj_class, "DESCRIPTION", "")
    info["description"] = description if isinstance(description, str) else ""

    info["python_module"] = getattr(
        obj_class, "RELATIVE_PYTHON_MODULE", getattr(obj_class, "__module__", "nodes")
    )
    info["category"] = getattr(obj_class, "CATEGORY", "sd")
    info["output_node"] = bool(legacy_output_node_marker(obj_class))

    if getattr(obj_class, "DEPRECATED", False):
        info["deprecated"] = True
    if getattr(obj_class, "EXPERIMENTAL", False):
        info["experimental"] = True

    api_node = getattr(obj_class, "API_NODE", None)
    if api_node is not None:
        info["api_node"] = api_node

    return info
