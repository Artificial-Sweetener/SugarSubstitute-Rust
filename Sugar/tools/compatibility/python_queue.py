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
_SNAPSHOT_READERS = {"get_current_queue", "get_current_queue_volatile"}
_ENTRY_FIELDS = ("PRIORITY_SLOT", "PROMPT_ID_SLOT", "PROMPT_SLOT", "EXTRA_DATA_SLOT")
_WIRE_GROUPS = {"queue_pending", "queue_running"}


def wire_entries(node: ast.expr) -> bool:
    """Recognize iteration over one concrete collection of the Comfy queue reply."""
    if isinstance(node, ast.Subscript):
        key = node.slice
    elif (
        isinstance(node, ast.Call)
        and isinstance(node.func, ast.Attribute)
        and node.func.attr == "get"
        and node.args
    ):
        key = node.args[0]
    else:
        return False
    return isinstance(key, ast.Constant) and key.value in _WIRE_GROUPS


def queue_entry_contacts(
    path: str, tree: ast.Module, lines: list[str]
) -> Iterator[Touch]:
    """Identify the deployed tuple layout and positional accesses to rows of a native queue reply."""
    if path == "sugarcubes/comfy/queue_entries.py":
        for decl in tree.body:
            if (
                isinstance(decl, ast.AnnAssign)
                and isinstance(decl.target, ast.Name)
                and decl.target.id in _ENTRY_FIELDS
                and isinstance(decl.value, ast.Constant)
                and type(decl.value.value) is int
            ):
                yield Touch(
                    path,
                    decl.lineno,
                    "native queue entry slot",
                    f"{decl.target.id} = {decl.value.value}",
                    column=source_column(lines, decl),
                )
    for loop in ast.walk(tree):
        if (
            not isinstance(loop, ast.For)
            or not isinstance(loop.target, ast.Name)
            or not wire_entries(loop.iter)
        ):
            continue
        nodes = list(scope_children(loop))
        if any(
            isinstance(node, ast.Name)
            and node is not loop.target
            and node.id == loop.target.id
            and isinstance(node.ctx, (ast.Store, ast.Del))
            for node in nodes
        ):
            continue
        for node in nodes:
            if (
                isinstance(node, ast.Subscript)
                and isinstance(node.value, ast.Name)
                and node.value.id == loop.target.id
                and isinstance(node.slice, ast.Constant)
                and type(index := node.slice.value) is int
                and 0 <= index < len(_ENTRY_FIELDS)
            ):
                yield Touch(
                    path,
                    node.lineno,
                    "native queue entry slot",
                    f"{_ENTRY_FIELDS[index]} = {index}",
                    column=source_column(lines, node),
                )


_FACTORIES = {"optional_prompt_queue", "required_prompt_queue"}
_WAITING_MEMBERS = {"mutex", "queue", "server"}


def queue_callable_probes(
    nodes: list[ast.AST],
    reflected: dict[ast.Call, tuple[set[str], set[str]]],
    callable_checks: set[ast.Call],
) -> dict[ast.Call, str]:
    """Keep the inspected member or iteration source when testing a queue capability."""
    probes: dict[ast.Call, str] = {}
    for node in nodes:
        if (
            isinstance(node, ast.Call)
            and node in callable_checks
            and isinstance(lookup := node.args[0], ast.Call)
            and lookup in reflected
            and reflected[lookup][0] == {"getattr"}
        ):
            keys = reflected[lookup][1]
            probes[lookup] = ", ".join(sorted(keys)) or ast.unparse(lookup.args[1])
    for node in nodes:
        if not isinstance(node, (ast.GeneratorExp, ast.ListComp, ast.SetComp)):
            continue
        if not isinstance(node.elt, ast.Call) or not node.elt.args:
            continue
        lookup = node.elt.args[0]
        if not isinstance(lookup, ast.Call) or lookup not in probes:
            continue
        key = lookup.args[1]
        for binding in node.generators:
            if (
                isinstance(key, ast.Name)
                and isinstance(binding.target, ast.Name)
                and key.id == binding.target.id
            ):
                probes[lookup] = "members of " + ast.unparse(binding.iter)
    return probes


def native_queue_contacts(
    path: str,
    tree: ast.Module,
    lines: list[str],
    native_queue_reads: set[tuple[int, int]],
    reflected: dict[ast.Call, tuple[set[str], set[str]]],
    callable_checks: set[ast.Call],
) -> Iterator[Touch]:
    """Follow the installed queue through capability checks, slot writes and release."""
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
            else containing_class.get(parent)
            if parent
            else None
        )
        containing_class[scope] = owner
        names = set(aliases.get(parent, set())) if parent else set()
        fields = class_fields.setdefault(owner, set()) if owner is not None else set()
        nodes = [n for n in scope_children(scope) if not isinstance(n, LEXICAL_SCOPES)]
        probes = queue_callable_probes(nodes, reflected, callable_checks)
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
        queue_parts: dict[str, str] = {}

        def waiting_member(value: ast.expr) -> str | None:
            if isinstance(value, ast.Attribute) and isinstance(value.ctx, ast.Load):
                receiver, key = value.value, value.attr
            elif isinstance(value, ast.Call) and value in reflected:
                operations, keys = reflected[value]
                if operations != {"getattr"} or len(keys) != 1:
                    return None
                receiver, key = value.args[0], next(iter(keys))
            else:
                return None
            if is_queue(receiver) and key in _WAITING_MEMBERS:
                return key
            if isinstance(receiver, ast.Name):
                part = queue_parts.get(receiver.id)
                if (part == "server" and key == "queue_updated") or (
                    part == "mutex" and key in {"__enter__", "__exit__"}
                ):
                    return f"{part}.{key}"
            return None

        for node in ordered:
            if isinstance(node, (ast.Assign, ast.AnnAssign)):
                if node.value is None:
                    continue
                native = is_queue(node.value)
                for target in (
                    node.targets if isinstance(node, ast.Assign) else [node.target]
                ):
                    if isinstance(target, ast.Name):
                        part = (
                            queue_parts.get(node.value.id)
                            if isinstance(node.value, ast.Name)
                            else waiting_member(node.value)
                        )
                        if part:
                            queue_parts[target.id] = part
                        else:
                            queue_parts.pop(target.id, None)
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
            if isinstance(node, ast.expr) and (part := waiting_member(node)):
                yield Touch(
                    path,
                    node.lineno,
                    "host waiting queue member",
                    part,
                    column=source_column(lines, node),
                )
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
                if (
                    operations == {"getattr"}
                    and len(keys) == 1
                    and keys <= _SNAPSHOT_READERS
                ):
                    yield Touch(
                        path,
                        node.lineno,
                        "host optional queue snapshot",
                        next(iter(keys)),
                        column=source_column(lines, node),
                    )
                if node in probes:
                    yield Touch(
                        path,
                        node.lineno,
                        "host queue callable probe",
                        probes[node],
                        column=source_column(lines, node),
                    )
                    continue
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
