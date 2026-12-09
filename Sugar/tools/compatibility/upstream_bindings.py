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
"""Resolve the ComfyUI server objects that native Python dependencies are bound to."""

from __future__ import annotations

import ast
from collections import defaultdict
from copy import copy


def prompt_server_bindings(
    tree: ast.Module,
) -> dict[str, tuple[int, str]]:
    """Identify the exported class and the live singleton writes independently of other methods."""
    server = next(
        (
            node
            for node in tree.body
            if isinstance(node, ast.ClassDef) and node.name == "PromptServer"
        ),
        None,
    )
    if server is None:
        return {}
    declaration = copy(server)
    declaration.body = [ast.Pass()]
    header = ast.unparse(declaration).removesuffix("\n    pass")
    bindings = {"PromptServer": (server.lineno, header)}
    writes = []
    for node in ast.walk(tree):
        if not isinstance(node, (ast.Assign, ast.AnnAssign)):
            continue
        targets = node.targets if isinstance(node, ast.Assign) else [node.target]
        if any(
            isinstance(target, ast.Attribute)
            and isinstance(target.value, ast.Name)
            and target.value.id == "PromptServer"
            and target.attr == "instance"
            or isinstance(target, ast.Name)
            and target.id == "instance"
            and node in server.body
            for target in targets
        ):
            writes.append((node.lineno, ast.unparse(node)))
    if writes:
        writes.sort()
        bindings["PromptServer.instance"] = (
            writes[0][0],
            "\n".join(shape for _, shape in writes),
        )
    return bindings


def constructor_resource_bindings(
    owner: str, constructor: ast.FunctionDef, requested: set[str]
) -> dict[str, tuple[int, str]]:
    """Keep each startup field's assignment, selecting branch, and local registry construction."""
    parameters = [*constructor.args.posonlyargs, *constructor.args.args]
    if not parameters:
        return {}
    receiver = parameters[0].arg
    locals_by_name: dict[str, list[str]] = defaultdict(list)
    resources: dict[str, list[tuple[int, str]]] = defaultdict(list)
    for statement in constructor.body:
        shape = ast.unparse(statement)
        pending: list[ast.AST] = [statement]
        while pending:
            node = pending.pop()
            if isinstance(
                node, (ast.ClassDef, ast.FunctionDef, ast.AsyncFunctionDef, ast.Lambda)
            ):
                continue
            if isinstance(node, (ast.Assign, ast.AnnAssign)):
                targets = (
                    node.targets if isinstance(node, ast.Assign) else [node.target]
                )
                for target in targets:
                    if isinstance(target, ast.Name):
                        locals_by_name[target.id].append(shape)
                    if not (
                        isinstance(target, ast.Attribute)
                        and isinstance(target.value, ast.Name)
                        and target.value.id == receiver
                    ):
                        continue
                    key = f"{owner}.{target.attr}"
                    if key in requested:
                        origins = (
                            locals_by_name[node.value.id]
                            if isinstance(node.value, ast.Name)
                            else []
                        )
                        resources[key].append(
                            (node.lineno, "\n".join(dict.fromkeys([*origins, shape])))
                        )
            pending.extend(reversed(list(ast.iter_child_nodes(node))))
    return {
        key: (writes[0][0], "\n".join(value for _, value in writes))
        for key, writes in resources.items()
    }


def folder_registry_bindings(
    tree: ast.Module, names: set[str]
) -> dict[str, list[tuple[int, str]]]:
    """Locate module-level registry assignments and retain the branches that choose their values."""
    bindings: dict[str, list[tuple[int, str]]] = defaultdict(list)
    for statement in tree.body:
        pending: list[ast.AST] = [statement]
        written: dict[str, set[int]] = defaultdict(set)
        while pending:
            node = pending.pop()
            if isinstance(
                node, (ast.FunctionDef, ast.AsyncFunctionDef, ast.ClassDef, ast.Lambda)
            ):
                continue
            if isinstance(node, (ast.Name, ast.Subscript)) and isinstance(
                node.ctx, ast.Store
            ):
                target: ast.AST = node
                while isinstance(target, ast.Subscript):
                    target = target.value
                if isinstance(target, ast.Name) and target.id in names:
                    written[target.id].add(node.lineno)
            pending.extend(ast.iter_child_nodes(node))
        if written:
            shape = ast.dump(statement)
            for name, lines in written.items():
                bindings[name].extend((line, shape) for line in sorted(lines))
    return bindings
