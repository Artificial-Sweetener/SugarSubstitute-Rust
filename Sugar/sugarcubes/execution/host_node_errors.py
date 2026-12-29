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
"""Report ComfyUI's objections to a Cube run on the nodes its page shows."""

from __future__ import annotations

from collections.abc import Mapping, Sequence

from .models import PreparedCubeExecution


def host_node_errors(value: object, prepared: PreparedCubeExecution) -> object:
    """Name each refused node by its path on the page, a Cube's output by the Cube itself.

    ComfyUI validates the prepared prompt, whose Cube nodes carry execution ids. Its page finds a
    node to mark only by the path it gave that node itself. Where nothing in a Cube feeds one of
    its outputs, the objection names that output.
    """

    if not isinstance(value, Mapping) or not prepared.host_node_paths:
        return value
    paths = {
        **prepared.host_node_paths,
        **{
            identity.execution_id: identity.root_node_id
            for identity in prepared.report.output_identities
        },
    }
    outputs = {
        identity.execution_id: identity.binding.removeprefix("output.")
        for identity in prepared.report.output_identities
    }
    result: dict[str, object] = {}
    for node_id, error in value.items():
        path = paths.get(str(node_id), str(node_id))
        named = _with_paths(error, paths)
        if (output := outputs.get(str(node_id))) is not None:
            named = _with_input_name(named, output)
        earlier = result.get(path)
        result[path] = named if earlier is None else _joined(earlier, named)
    return result


def _with_paths(error: object, paths: Mapping[str, str]) -> object:
    """Rename the outputs that depend on one refused node."""

    if not isinstance(error, Mapping):
        return error
    outputs = error.get("dependent_outputs")
    if not isinstance(outputs, Sequence) or isinstance(outputs, (str, bytes)):
        return dict(error)
    return {
        **error,
        "dependent_outputs": [paths.get(str(item), item) for item in outputs],
    }


def _with_input_name(error: object, name: str) -> object:
    """Rename the one input of a Cube's output node in every objection to it."""

    if not isinstance(error, Mapping):
        return error
    return {
        **error,
        "errors": [
            (
                {**item, "details": name, "extra_info": {**extra, "input_name": name}}
                if isinstance(item, Mapping)
                and isinstance(extra := item.get("extra_info"), Mapping)
                and item.get("type") == "required_input_missing"
                else item
            )
            for item in _items(error.get("errors"))
        ],
    }


def _joined(earlier: object, later: object) -> object:
    """Keep every objection when several outputs of one Cube were refused."""

    if not isinstance(earlier, Mapping) or not isinstance(later, Mapping):
        return earlier
    return {
        **earlier,
        **{
            key: [*_items(earlier.get(key)), *_items(later.get(key))]
            for key in ("errors", "dependent_outputs")
        },
    }


def _items(value: object) -> list[object]:
    """Return a serialized list, or none for anything else."""

    return list(value) if isinstance(value, (list, tuple)) else []


__all__ = ["host_node_errors"]
