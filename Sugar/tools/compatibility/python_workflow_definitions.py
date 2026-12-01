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
"""Find paired serialized workflow fields without claiming a Cube document's flat subgraphs field."""

from __future__ import annotations

import ast
from collections.abc import Iterator

from .observation import Touch
from .python_ast import function_scopes, scope_children, source_column


def mapping_key(node: ast.expr) -> tuple[ast.expr, str] | None:
    """Extract literal keys from indexing and the native mapping operations used by readers and writers."""
    if isinstance(node, ast.Subscript):
        key, receiver = node.slice, node.value
    elif (
        isinstance(node, ast.Call)
        and isinstance(node.func, ast.Attribute)
        and node.func.attr in {"get", "setdefault"}
        and node.args
    ):
        key, receiver = node.args[0], node.func.value
    else:
        return None
    return (
        (receiver, key.value)
        if isinstance(key, ast.Constant) and isinstance(key.value, str)
        else None
    )


def workflow_definition_contacts(
    path: str, tree: ast.Module, lines: list[str]
) -> Iterator[Touch]:
    """Track a mapping envelope through local bindings and identify direct native document construction."""
    if not any(
        isinstance(n, ast.Constant) and n.value == "definitions" for n in ast.walk(tree)
    ):
        return
    for scope, _ in function_scopes(tree, include_classes=True):
        bindings: set[str] = set()

        def is_envelope(node: ast.expr) -> bool:
            key = mapping_key(node)
            if key:
                return key[1] == "definitions"
            if isinstance(node, ast.Name):
                return node.id in bindings
            if isinstance(node, ast.IfExp):
                return is_envelope(node.body) or is_envelope(node.orelse)
            if isinstance(node, ast.BoolOp):
                return any(is_envelope(value) for value in node.values)
            return False

        nodes = (
            n
            for n in scope_children(scope)
            if isinstance(
                n, (ast.Dict, ast.Call, ast.Subscript, ast.Assign, ast.AnnAssign)
            )
        )
        for node in sorted(
            nodes, key=lambda n: (n.end_lineno or 0, n.end_col_offset or 0)
        ):
            if isinstance(node, (ast.Assign, ast.AnnAssign)):
                targets = (
                    node.targets if isinstance(node, ast.Assign) else [node.target]
                )
                for target in targets:
                    if isinstance(target, ast.Name) and node.value is not None:
                        if is_envelope(node.value):
                            bindings.add(target.id)
                        else:
                            bindings.discard(target.id)
                continue
            if isinstance(node, ast.Dict):
                native = any(
                    isinstance(key, ast.Constant)
                    and key.value == "definitions"
                    and isinstance(value, ast.Dict)
                    and any(
                        isinstance(child, ast.Constant) and child.value == "subgraphs"
                        for child in value.keys
                    )
                    for key, value in zip(node.keys, node.values, strict=True)
                )
            else:
                access = mapping_key(node)
                if not access:
                    continue
                receiver, field = access
                native = (
                    field == "definitions"
                    and isinstance(receiver, ast.Name)
                    and receiver.id == "workflow"
                ) or (field == "subgraphs" and is_envelope(receiver))
            if native:
                yield Touch(
                    path,
                    node.lineno,
                    "backend serialized workflow collection",
                    "definitions.subgraphs",
                    column=source_column(lines, node),
                )
