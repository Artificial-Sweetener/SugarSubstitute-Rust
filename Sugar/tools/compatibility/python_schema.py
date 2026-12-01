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
from .python_ast import LEXICAL_SCOPES, scope_children, source_column

_PUBLIC = {"INPUT_TYPES", "RETURN_TYPES", "OUTPUT_NODE", "FUNCTION", "INPUT_IS_LIST"}
_PRIVATE = {"GET_NODE_INFO_V1", "_ComfyNodeInternal"}
LEGACY_EXPORT_MEMBERS = {
    "OUTPUT_IS_LIST",
    "RETURN_NAMES",
    "DESCRIPTION",
    "RELATIVE_PYTHON_MODULE",
    "CATEGORY",
    "DEPRECATED",
    "EXPERIMENTAL",
    "API_NODE",
}
SCHEMA_MEMBERS = _PUBLIC | _PRIVATE | LEGACY_EXPORT_MEMBERS
_OPERATIONS = {"getattr", "hasattr", "setattr", "delattr", "callable"}


def direct_schema_observations(
    path: str, tree: ast.Module, lines: list[str]
) -> Iterator[Touch]:
    """Record schema member accesses and native imports separately from class-level node declarations."""
    for node in ast.walk(tree):
        if isinstance(node, ast.Attribute) and node.attr in LEGACY_EXPORT_MEMBERS:
            yield Touch(
                path,
                node.lineno,
                "legacy export schema member",
                node.attr,
                column=source_column(lines, node),
            )
        elif isinstance(node, ast.Attribute) and node.attr in (_PRIVATE | _PUBLIC):
            kind = "host node schema" if node.attr in _PRIVATE else "node schema member"
            yield Touch(
                path, node.lineno, kind, node.attr, column=source_column(lines, node)
            )
        elif isinstance(node, ast.ImportFrom) and node.module == "comfy_api.internal":
            for alias in node.names:
                if alias.name in _PRIVATE:
                    yield Touch(path, node.lineno, "host node schema", alias.name)


def builtin_inspections(
    tree: ast.Module,
) -> Iterator[tuple[ast.Call, set[str], set[str]]]:
    """Resolve builtin attribute and capability inspections through lexical aliases."""

    def inspect(
        scope: ast.AST, inherited: dict[str, set[str]]
    ) -> Iterator[tuple[ast.Call, set[str], set[str]]]:
        nodes = list(scope_children(scope))
        names = inherited.copy()
        for node in nodes:
            if isinstance(node, ast.arg):
                names.pop(node.arg, None)
            elif isinstance(node, ast.alias):
                names.pop(node.asname or node.name.partition(".")[0], None)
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
            if isinstance(node, LEXICAL_SCOPES):
                yield from inspect(
                    node, names if not isinstance(scope, ast.ClassDef) else inherited
                )
            elif (
                isinstance(node, ast.Call)
                and (operations := values(node.func) & _OPERATIONS)
            ):
                if len(node.args) >= 2 and (attributes := operations - {"callable"}):
                    yield node, attributes, values(node.args[1])
                elif len(node.args) == 1 and operations == {"callable"}:
                    yield node, operations, set()

    yield from inspect(tree, {op: {op} for op in _OPERATIONS})


def legacy_module_fallbacks(
    reflections: list[tuple[ast.Call, set[str], set[str]]],
) -> set[ast.Call]:
    """Identify the eagerly evaluated Python module fallback for this same registered node."""
    lookups = {
        call: fields
        for call, operations, fields in reflections
        if operations == {"getattr"}
    }
    return {
        fallback
        for call, fields in lookups.items()
        if fields == {"RELATIVE_PYTHON_MODULE"}
        and len(call.args) == 3
        and isinstance(fallback := call.args[2], ast.Call)
        and lookups.get(fallback) == {"__module__"}
        and ast.dump(fallback.args[0]) == ast.dump(call.args[0])
    }
