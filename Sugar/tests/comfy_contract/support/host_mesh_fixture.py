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
"""Supply two tiny native CPU meshes to the installed Cube output node."""

from __future__ import annotations

import ast
import inspect
import sys
from collections.abc import Callable
from types import CodeType
from pathlib import Path
import textwrap
from importlib import import_module
from typing import Any

from .host_monitoring import reserve_monitor


class NativeMeshSample:
    """Produce one padded triangle and one quad with different textures."""

    RETURN_TYPES = ("MESH",)
    FUNCTION = "produce"
    CATEGORY = "Sugar compatibility tests"

    @classmethod
    def INPUT_TYPES(cls) -> dict[str, dict[str, object]]:
        """Select the native textured or vertex-color material."""
        return {"required": {"textured": ("BOOLEAN", {"default": True})}}

    def produce(self, textured: bool) -> tuple[object]:
        """Construct native values only when Comfy actually executes the test graph."""
        torch: Any = import_module("torch")
        mesh_type = import_module("comfy_api.latest").Types.MESH
        vertices = torch.tensor(
            [
                [[0, 0, 0], [1, 0, 0], [0, 1, 0], [99, 99, 99]],
                [[0, 0, 1], [1, 0, 1], [1, 1, 1], [0, 1, 1]],
            ],
            dtype=torch.float32,
        )
        faces = torch.tensor([[[0, 1, 2], [0, 0, 0]], [[0, 1, 2], [2, 3, 0]]])
        uvs = torch.tensor(
            [[[0, 0], [1, 0], [0, 1], [0, 0]], [[0, 0], [1, 0], [1, 1], [0, 1]]],
            dtype=torch.float32,
        )
        texture = torch.tensor([[[[1, 0, 0]]], [[[0, 1, 0]]]], dtype=torch.float32)
        return (
            mesh_type(
                vertices,
                faces,
                uvs=uvs,
                texture=texture if textured else None,
                vertex_colors=torch.tensor(
                    [[[1, 0, 0], [0, 1, 0], [0, 0, 1], [1, 1, 1]]] * 2,
                    dtype=torch.float32,
                ),
                vertex_counts=torch.tensor([3, 4]),
                face_counts=torch.tensor([1, 2]),
                unlit=True,
            ),
        )


def observe_batch_return(
    read_batch: Callable[..., Any], mesh: object
) -> tuple[Any, int | None]:
    """Run the actual batch call and locate the return executed by this particular mesh."""
    code = getattr(read_batch, "__code__", None)
    if not isinstance(code, CodeType):
        return read_batch(mesh, 0), None
    monitor = sys.monitoring
    tool = reserve_monitor("SugarCubes mesh batch return")
    line = None

    def returned(frame: CodeType, offset: int, value: object) -> None:
        nonlocal line
        line = next(
            (n for start, end, n in frame.co_lines() if start <= offset < end), None
        )

    try:
        monitor.register_callback(tool, monitor.events.PY_RETURN, returned)
        monitor.set_local_events(tool, code, monitor.events.PY_RETURN)
        result = read_batch(mesh, 0)
        return result, line
    finally:
        monitor.set_local_events(tool, code, 0)
        monitor.register_callback(tool, monitor.events.PY_RETURN, None)
        monitor.free_tool_id(tool)


def mesh_batch_evidence(core_root: Path | None) -> dict[str, Any]:
    """Measure the running writer's result and locate each tuple-returning branch in its source."""
    evidence: dict[str, Any] = {
        "provider": "comfy_extras.nodes_save_3d.get_mesh_batch_item",
        "expectedFields": ["vertices", "faces", "colors", "uvs"],
    }
    try:
        read_batch = import_module("comfy_extras.nodes_save_3d").get_mesh_batch_item
        values, line = observe_batch_return(
            read_batch, NativeMeshSample().produce(True)[0]
        )
        evidence["returnedType"] = type(values).__name__
        if isinstance(values, (list, tuple)):
            evidence["returnedCount"] = len(values)
            evidence["items"] = [
                (
                    None
                    if value is None
                    else {
                        "type": type(value).__name__,
                        "shape": list(value.shape) if hasattr(value, "shape") else None,
                    }
                )
                for value in values
            ]
        file = inspect.getsourcefile(read_batch)
        if file and core_root and Path(file).is_relative_to(core_root):
            relative = Path(file).relative_to(core_root).as_posix()
            source, first = inspect.getsourcelines(read_batch)
            tree = ast.parse(textwrap.dedent("".join(source)))
            evidence["nativeDefinition"] = f"{relative}:{first}"
            returns = []
            for node in ast.walk(tree):
                if not isinstance(node, ast.Return) or not isinstance(
                    node.value, ast.Tuple
                ):
                    continue
                location = first + node.lineno - 1
                shape = {
                    "source": f"{relative}:{location}",
                    "fields": [ast.unparse(field) for field in node.value.elts],
                }
                returns.append(shape)
                if (
                    line is not None
                    and location <= line <= first + (node.end_lineno or node.lineno) - 1
                ):
                    evidence["executedReturn"] = shape
            evidence["nativeReturns"] = returns
    except Exception as error:
        evidence["diagnosticError"] = f"{type(error).__name__}: {error}"
    return evidence
