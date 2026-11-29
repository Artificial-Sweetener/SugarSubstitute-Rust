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
"""Detect interception of Comfy queue slots independently of the installation helper."""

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

_SLOTS = {"put", "task_done", "wipe_queue", "delete_queue_item"}
_FACTORIES = {"optional_prompt_queue", "required_prompt_queue"}


def queue_replacements(
    path: str,
    tree: ast.Module,
    lines: list[str],
    native_queue_reads: set[tuple[int, int]],
    reflected: dict[ast.Call, tuple[set[str], set[str]]],
) -> Iterator[Touch]:
    """Recognize direct, reflected and aliased writes while keeping typed application queues independent."""
    factories = {
        alias.asname or alias.name
        for node in ast.walk(tree)
        if isinstance(node, ast.ImportFrom)
        and (node.module or "").rsplit(".", 1)[-1] == "server_queue"
        for alias in node.names
        if alias.name in _FACTORIES
    }
    aliases: dict[ast.AST, set[str]] = {}
    class_fields: dict[ast.AST, set[str]] = {}
    containing_class: dict[ast.AST, ast.AST | None] = {}
    scopes = list(function_scopes(tree, include_classes=True))
    # Initializers identify stored receivers for every method, including methods declared earlier.
    order: dict[ast.AST, tuple[int, ...]] = {}
    for scope, parent in scopes:
        rank = (
            0
            if isinstance(parent, ast.ClassDef)
            and getattr(scope, "name", "") == "__init__"
            else getattr(scope, "lineno", 0) + 1
        )
        order[scope] = (*order.get(parent, ()), rank) if parent else ()
    scopes.sort(key=lambda pair: order[pair[0]])
    for scope, parent in scopes:
        owner = (
            scope
            if isinstance(scope, ast.ClassDef)
            else containing_class.get(parent) if parent else None
        )
        containing_class[scope] = owner
        names = set(aliases.get(parent, set())) if parent else set()
        fields = class_fields.setdefault(owner, set()) if owner is not None else set()
        nodes = [n for n in scope_children(scope) if not isinstance(n, LEXICAL_SCOPES)]
        # Python assigns a local scope to a name even when an outer binding has the same spelling.
        names.difference_update(
            n.id
            for n in nodes
            if isinstance(n, ast.Name) and isinstance(n.ctx, ast.Store)
        )
        server_parameters: set[str] = set()
        if isinstance(scope, (ast.FunctionDef, ast.AsyncFunctionDef, ast.Lambda)):
            for arg in (
                *scope.args.posonlyargs,
                *scope.args.args,
                *scope.args.kwonlyargs,
            ):
                names.discard(arg.arg)
                annotation = ast.unparse(arg.annotation) if arg.annotation else ""
                if arg.arg == "server" and annotation in {"", "object", "Any"}:
                    server_parameters.add(arg.arg)
                if annotation.rsplit(".", 1)[-1] == "PromptQueue" or (
                    arg.arg in {"queue", "prompt_queue"}
                    and annotation in {"", "object", "Any"}
                ):
                    names.add(arg.arg)

        def is_queue(value: ast.expr | None) -> bool:
            if isinstance(value, ast.Name):
                return value.id in names
            if isinstance(value, ast.Attribute) and ast.unparse(value) in fields:
                return True
            if (
                value is not None
                and (access := literal_attribute(value))
                and access[1] == "prompt_queue"
            ):
                receiver, _ = access
                return (
                    value.lineno,
                    source_column(lines, value),
                ) in native_queue_reads or (
                    isinstance(receiver, ast.Name) and receiver.id in server_parameters
                )
            return (
                isinstance(value, ast.Call)
                and isinstance(value.func, ast.Name)
                and value.func.id in factories
            )

        body = getattr(scope, "body", ())
        unconditional = set(body) if isinstance(body, list) else set()
        # Process completed expressions in Python evaluation order, including semicolon-separated rebindings.
        ordered = sorted(
            (
                n
                for n in nodes
                if isinstance(n, (ast.Assign, ast.AnnAssign, ast.Attribute, ast.Call))
            ),
            key=lambda n: (n.end_lineno or 0, n.end_col_offset or 0),
        )
        for node in ordered:
            if isinstance(node, (ast.Assign, ast.AnnAssign)):
                if node.value is None:
                    continue
                native = is_queue(node.value)
                for target in (
                    node.targets if isinstance(node, ast.Assign) else [node.target]
                ):
                    if isinstance(target, ast.Name):
                        if native:
                            names.add(target.id)
                        elif node in unconditional:
                            names.discard(target.id)
                    elif (
                        isinstance(target, ast.Attribute)
                        and isinstance(target.value, ast.Name)
                        and target.value.id == "self"
                        and native
                    ):
                        fields.add(ast.unparse(target))
                continue
            if (
                isinstance(node, ast.Attribute)
                and isinstance(node.ctx, (ast.Store, ast.Del))
                and is_queue(node.value)
            ):
                keys = {node.attr}
            elif (
                isinstance(node, ast.Call)
                and node in reflected
                and is_queue(node.args[0])
            ):
                operations, keys = reflected[node]
                if not operations.intersection({"setattr", "delattr"}):
                    continue
            else:
                continue
            # Preserve unknown field writes for review when future Comfy releases add queue operations.
            if not keys or keys.intersection(_SLOTS):
                yield Touch(
                    path,
                    node.lineno,
                    "host queue method replacement",
                    "native method slot",
                    column=source_column(lines, node),
                )
            for key in sorted(keys - _SLOTS):
                yield Touch(
                    path,
                    node.lineno,
                    "host queue attribute write",
                    key,
                    column=source_column(lines, node),
                )
        aliases[scope] = names
