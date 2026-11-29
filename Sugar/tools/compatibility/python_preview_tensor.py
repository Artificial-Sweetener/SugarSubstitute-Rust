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
"""Identify native tensor validation and sample conversion at the input-preview boundary."""

from __future__ import annotations

import ast
from collections.abc import Iterator

from .observation import Touch
from .python_ast import (
    LEXICAL_SCOPES,
    function_scopes,
    literal_attribute,
    scope_children,
    source_column,
)


def preview_tensor_contacts(
    path: str, tree: ast.Module, loaders: set[str], lines: list[str]
) -> Iterator[Touch]:
    """Follow the native class test and pixel conversion through local bindings."""
    if not path.startswith("sugarcubes/input_canvas/"):
        return
    environments: dict[ast.AST, dict[str, str]] = {}
    for scope, parent in function_scopes(tree):
        names = dict(environments.get(parent, {})) if parent else {}
        nodes = [
            node
            for node in scope_children(scope)
            if not isinstance(node, LEXICAL_SCOPES)
        ]
        for node in nodes:
            if isinstance(node, ast.arg):
                names.pop(node.arg, None)
            if isinstance(node, ast.Name) and isinstance(node.ctx, ast.Store):
                names.pop(node.id, None)

        def source(expression: ast.AST | None) -> str:
            if isinstance(expression, ast.Name):
                return names.get(expression.id, "")
            if isinstance(expression, ast.Call):
                if (
                    ast.unparse(expression.func) in loaders
                    and expression.args
                    and isinstance(expression.args[0], ast.Constant)
                    and expression.args[0].value == "torch"
                ):
                    return "torch"
                if isinstance(
                    expression.func, ast.Attribute
                ) and expression.func.attr in {"detach", "cpu", "float"}:
                    return "converted samples"
            field = literal_attribute(expression) if expression is not None else None
            if field and field[1] == "Tensor" and source(field[0]) == "torch":
                return "torch.Tensor"
            return ""

        for node in sorted(
            nodes,
            key=lambda value: (
                getattr(value, "lineno", 0),
                getattr(value, "col_offset", 0),
            ),
        ):
            if isinstance(node, ast.Import):
                for item in node.names:
                    if item.name == "torch":
                        names[item.asname or item.name] = "torch"
            elif isinstance(node, ast.ImportFrom) and node.module == "torch":
                for item in node.names:
                    if item.name == "Tensor":
                        names[item.asname or item.name] = "torch.Tensor"
            elif isinstance(node, (ast.Assign, ast.AnnAssign)):
                origin = source(node.value)
                for target in (
                    node.targets if isinstance(node, ast.Assign) else [node.target]
                ):
                    if isinstance(target, ast.Name):
                        names[target.id] = origin
            elif isinstance(node, ast.Call):
                operation = ""
                if (
                    isinstance(node.func, ast.Name)
                    and node.func.id == "isinstance"
                    and len(node.args) == 2
                    and source(node.args[1]) == "torch.Tensor"
                ):
                    operation = "native Tensor class"
                elif (
                    isinstance(node.func, ast.Attribute)
                    and node.func.attr == "numpy"
                    and source(node.func.value) == "converted samples"
                ):
                    operation = "CPU pixel samples"
                if operation:
                    yield Touch(
                        path,
                        node.lineno,
                        "host input preview tensor",
                        operation,
                        column=source_column(lines, node),
                    )
        environments[scope] = names
