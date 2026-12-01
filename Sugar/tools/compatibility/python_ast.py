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
"""Read Python lexical bindings and literal attribute operations from authored sources."""

from __future__ import annotations

import ast
from collections.abc import Iterator

LEXICAL_SCOPES = (ast.FunctionDef, ast.AsyncFunctionDef, ast.ClassDef, ast.Lambda)


def scope_children(scope: ast.AST) -> Iterator[ast.AST]:
    """Stop at nested bindings so a parameter cannot inherit a module constant of the same name."""
    pending = list(ast.iter_child_nodes(scope))
    while pending:
        node = pending.pop()
        yield node
        if not isinstance(node, LEXICAL_SCOPES):
            pending.extend(ast.iter_child_nodes(node))


def function_scopes(
    tree: ast.Module, *, include_classes: bool = False
) -> Iterator[tuple[ast.AST, ast.AST | None]]:
    """Visit outer scopes before closures, which inherit bindings unless a parameter or assignment shadows them."""
    pending: list[tuple[ast.AST, ast.AST | None]] = [(tree, None)]
    while pending:
        node, parent = pending.pop()
        if isinstance(
            node, (ast.Module, ast.FunctionDef, ast.AsyncFunctionDef, ast.Lambda)
        ) or (include_classes and isinstance(node, ast.ClassDef)):
            yield node, parent
            parent = node
        pending.extend((child, parent) for child in ast.iter_child_nodes(node))


def literal_attribute(node: ast.AST) -> tuple[ast.AST, str] | None:
    """Return the receiver and literal name for Python attribute inspection."""
    if isinstance(node, ast.Attribute):
        return node.value, node.attr
    if (
        isinstance(node, ast.Call)
        and isinstance(node.func, ast.Name)
        and node.func.id in {"getattr", "hasattr", "setattr", "delattr"}
        and len(node.args) >= 2
        and isinstance(node.args[1], ast.Constant)
        and isinstance(node.args[1].value, str)
    ):
        return node.args[0], node.args[1].value
    return None


def source_column(
    lines: list[str], node: ast.expr | ast.stmt | ast.alias | ast.keyword
) -> int:
    """Translate the AST's UTF-8 byte offset into a one-based source character column."""
    return (
        len(lines[node.lineno - 1].encode("utf-8")[: node.col_offset].decode("utf-8"))
        + 1
    )
