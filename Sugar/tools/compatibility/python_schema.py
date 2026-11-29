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
"""Identify reflected native schema reads independently of host imports and official declarations."""

from __future__ import annotations

import ast
from collections.abc import Iterator

from .observation import Touch

_PUBLIC = {"INPUT_TYPES", "RETURN_TYPES", "OUTPUT_NODE"}
_PRIVATE = {"GET_NODE_INFO_V1", "_ComfyNodeInternal"}
_OPERATIONS = {"getattr", "hasattr", "setattr", "delattr"}
_SCOPES = (ast.FunctionDef, ast.AsyncFunctionDef, ast.ClassDef, ast.Lambda)


def _level(scope: ast.AST) -> Iterator[ast.AST]:
    """Stop at nested bindings so a parameter cannot inherit a module constant of the same name."""
    pending = list(ast.iter_child_nodes(scope))
    while pending:
        node = pending.pop()
        yield node
        if not isinstance(node, _SCOPES):
            pending.extend(ast.iter_child_nodes(node))


def schema_observations(path: str, tree: ast.Module) -> Iterator[Touch]:
    """Follow literal keys and local aliases of Python's attribute operators within each scope."""

    def inspect(scope: ast.AST, inherited: dict[str, set[str]]) -> Iterator[Touch]:
        nodes = list(_level(scope))
        names = inherited.copy()
        for node in nodes:
            if isinstance(node, ast.arg):
                names.pop(node.arg, None)
            elif isinstance(node, ast.Name) and isinstance(node.ctx, ast.Store):
                names.pop(node.id, None)
            elif isinstance(
                node, (ast.ClassDef, ast.FunctionDef, ast.AsyncFunctionDef)
            ):
                names.pop(node.name, None)

        def values(expression: ast.AST | None) -> set[str]:
            if isinstance(expression, ast.Constant) and isinstance(
                expression.value, str
            ):
                return {expression.value}
            if isinstance(expression, ast.Name):
                return names.get(expression.id, set())
            if (
                isinstance(expression, ast.Attribute)
                and "builtins" in values(expression.value)
                and expression.attr in _OPERATIONS
            ):
                return {expression.attr}
            return set()

        for node in sorted(nodes, key=lambda item: getattr(item, "lineno", 0)):
            if isinstance(node, ast.Import):
                for alias in node.names:
                    if alias.name == "builtins":
                        names[alias.asname or alias.name] = {"builtins"}
            elif isinstance(node, ast.ImportFrom) and node.module == "builtins":
                for alias in node.names:
                    if alias.name in _OPERATIONS:
                        names[alias.asname or alias.name] = {alias.name}
            elif isinstance(node, (ast.Assign, ast.AnnAssign)):
                for target in (
                    node.targets if isinstance(node, ast.Assign) else [node.target]
                ):
                    if isinstance(target, ast.Name):
                        # Keep alternative values across branches that share a lexical binding.
                        names[target.id] = names.get(target.id, set()) | values(
                            node.value
                        )
        for node in nodes:
            if isinstance(node, _SCOPES):
                yield from inspect(
                    node, names if not isinstance(scope, ast.ClassDef) else inherited
                )
            elif isinstance(node, ast.Attribute) and node.attr in (_PRIVATE | _PUBLIC):
                kind = (
                    "host node schema"
                    if node.attr in _PRIVATE
                    else "node schema member"
                )
                yield Touch(path, node.lineno, kind, node.attr)
            elif (
                isinstance(node, ast.ImportFrom) and node.module == "comfy_api.internal"
            ):
                for alias in node.names:
                    if alias.name in _PRIVATE:
                        yield Touch(path, node.lineno, "host node schema", alias.name)
            elif (
                isinstance(node, ast.Call)
                and len(node.args) >= 2
                and values(node.func) & _OPERATIONS
            ):
                for key in values(node.args[1]) & (_PRIVATE | _PUBLIC):
                    yield Touch(path, node.lineno, "host node schema", key)

    yield from inspect(tree, {op: {op} for op in _OPERATIONS})
