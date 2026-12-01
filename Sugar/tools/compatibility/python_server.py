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
"""Identify Comfy server classes, instances and request-user resources across Python bindings."""

from __future__ import annotations

import ast
from collections import Counter
from collections.abc import Iterator

from .observation import Touch
from .python_ast import (
    LEXICAL_SCOPES,
    function_scopes,
    literal_attribute,
    scope_children,
    source_column,
)


def prompt_server_names(tree: ast.Module) -> set[str]:
    """Follow local aliases for the server class without claiming unrelated instance fields."""
    names = {"PromptServer", "prompt_server", "_prompt_server"}
    assignments: list[tuple[str, ast.expr]] = []
    for node in ast.walk(tree):
        if (
            isinstance(node, ast.ImportFrom)
            and node.module == "server"
            and not node.level
        ):
            names.update(
                alias.asname or alias.name
                for alias in node.names
                if alias.name == "PromptServer"
            )
        if isinstance(node, ast.Assign):
            assignments.extend(
                (target.id, node.value)
                for target in node.targets
                if isinstance(target, ast.Name)
            )
        if (
            isinstance(node, ast.AnnAssign)
            and isinstance(node.target, ast.Name)
            and node.value is not None
        ):
            assignments.append((node.target.id, node.value))
    while True:
        aliases = {
            name for name, value in assignments if is_server_binding(value, names)
        }
        if aliases <= names:
            return names
        names.update(aliases)


def is_server_binding(node: ast.AST, names: set[str]) -> bool:
    """Identify class references, including lookup through an installed server module."""
    attribute = literal_attribute(node)
    return (
        isinstance(node, ast.Name)
        and node.id in names
        or attribute is not None
        and attribute[1] == "PromptServer"
        or isinstance(node, ast.Call)
        and isinstance(node.func, ast.Name)
        and node.func.id == "installed_prompt_server"
    )


_SERVER_FIELDS = {"app", "routes", "prompt_queue", "user_manager"}
_INSTANCE_FACTORIES = {"prompt_server_instance", "installed_prompt_server_instance"}
_SERVER_ACCESSORS = {
    "server_application",
    "server_route_table",
    "required_route_decorators",
    "optional_prompt_queue",
    "required_prompt_queue",
    "server_user_files",
    "watch_comfy_start",
}


def server_resource_contacts(
    path: str, tree: ast.Module, class_names: set[str], lines: list[str]
) -> Iterator[Touch]:
    """Follow native instance and manager aliases and keep unrelated application attributes separate."""
    modules = {
        "installed_runtime",
        "server_http",
        "server_queue",
        "user_files",
        "comfy_start",
    }
    imports: dict[str, str] = {}
    namespaces: set[str] = set()
    for declaration in ast.walk(tree):
        if isinstance(declaration, ast.Import):
            namespaces.update(
                alias.asname or alias.name
                for alias in declaration.names
                if alias.name.rsplit(".", 1)[-1] in modules
            )
        elif isinstance(declaration, ast.ImportFrom):
            if (declaration.module or "").rsplit(".", 1)[-1] in modules:
                imports.update(
                    (alias.asname or alias.name, alias.name)
                    for alias in declaration.names
                )
            if (declaration.module or "").rsplit(".", 1)[-1] == "comfy":
                namespaces.update(
                    alias.asname or alias.name
                    for alias in declaration.names
                    if alias.name in modules
                )

    def called_accessor(call: ast.Call) -> str | None:
        """Resolve a directly imported adapter or a member of its imported module."""
        if isinstance(call.func, ast.Name):
            return imports.get(call.func.id)
        if (
            isinstance(call.func, ast.Attribute)
            and ast.unparse(call.func.value) in namespaces
        ):
            return call.func.attr
        return None

    inherited: dict[ast.AST, dict[str, str]] = {}
    for scope, parent in function_scopes(tree):
        nodes = [
            node
            for node in scope_children(scope)
            if not isinstance(node, LEXICAL_SCOPES)
        ]
        resources = inherited[parent].copy() if parent is not None else {}
        for local in nodes:
            if isinstance(local, ast.Name) and isinstance(local.ctx, ast.Store):
                resources.pop(local.id, None)
        if isinstance(scope, (ast.FunctionDef, ast.AsyncFunctionDef, ast.Lambda)):
            for arg in (
                *scope.args.posonlyargs,
                *scope.args.args,
                *scope.args.kwonlyargs,
            ):
                resources.pop(arg.arg, None)
                annotation = ast.unparse(arg.annotation) if arg.annotation else ""
                if (
                    arg.arg == "prompt_server"
                    or (
                        arg.arg == "server"
                        and path
                        in {
                            "sugarcubes/backend/self_update/comfy_start.py",
                            "sugarcubes/backend/self_update_routes.py",
                        }
                    )
                    or annotation.split("[")[0]
                    in {
                        "NativeQueueServer",
                        "PromptServerLike",
                    }
                ):
                    resources[arg.arg] = "server"
                if annotation == "NativeUserFiles":
                    resources[arg.arg] = "user files"

        def origin(node: ast.AST) -> str | None:
            """Resolve the native role of a receiver observed in this scope."""
            if isinstance(node, ast.Constant) and isinstance(node.value, str):
                return f"literal:{node.value}"
            if isinstance(node, ast.Name):
                return resources.get(node.id)
            if isinstance(node, ast.Call):
                factory = called_accessor(node)
                if factory in _INSTANCE_FACTORIES:
                    return "server"
                if factory == "server_user_files":
                    return "user files"
            if attribute := literal_attribute(node):
                receiver, field = attribute
                if field == "_prompt_server" or (
                    field == "instance" and is_server_binding(receiver, class_names)
                ):
                    return "server"
                if (
                    field == "send_sync"
                    and (
                        isinstance(node, ast.Attribute)
                        or (
                            isinstance(node, ast.Call)
                            and isinstance(node.func, ast.Name)
                            and node.func.id == "getattr"
                        )
                    )
                    and origin(receiver) == "server"
                ):
                    return "websocket sender"
                if field == "user_manager" and origin(receiver) == "server":
                    return "user files"
            return None

        # An accessor's argument identifies native receivers even at a structural route entry point.
        for node in nodes:
            if (
                isinstance(node, ast.Call)
                and node.args
                and isinstance(node.args[0], ast.Name)
            ):
                accessor = called_accessor(node)
                if accessor in _SERVER_ACCESSORS:
                    resources[node.args[0].id] = "server"
                elif accessor == "request_user_folder":
                    resources[node.args[0].id] = "user files"
        assignments = [
            (target.id, node.value)
            for node in nodes
            if isinstance(node, (ast.Assign, ast.AnnAssign)) and node.value is not None
            for target in (
                node.targets if isinstance(node, ast.Assign) else [node.target]
            )
            if isinstance(target, ast.Name)
        ]
        writes = Counter(
            node.id
            for node in nodes
            if isinstance(node, ast.Name) and isinstance(node.ctx, (ast.Store, ast.Del))
        )
        while additions := {
            name: role
            for name, value in assignments
            if name not in resources
            and (role := origin(value))
            and (
                writes[name] == 1
                or not (role.startswith("literal:") or role == "websocket sender")
            )
        }:
            resources.update(additions)
        inherited[scope] = resources
        for node in nodes:
            if isinstance(node, ast.Call) and origin(node.func) == "websocket sender":
                event = (
                    node.args[0]
                    if node.args
                    else next(
                        (kw.value for kw in node.keywords if kw.arg == "event"), None
                    )
                )
                if (
                    event is not None
                    and (binding := origin(event))
                    and binding.startswith("literal:")
                ):
                    yield Touch(
                        path,
                        node.lineno,
                        "host websocket publication",
                        binding.removeprefix("literal:"),
                    )
            if not isinstance(node, ast.expr) or not (
                attribute := literal_attribute(node)
            ):
                continue
            receiver, field = attribute
            role = origin(receiver)
            if role == "server" and field == "start_multi_address":
                yield Touch(
                    path,
                    node.lineno,
                    "host server startup hook",
                    field,
                    column=source_column(lines, node),
                )
            elif role == "server" and field == "send_sync":
                yield Touch(
                    path,
                    node.lineno,
                    "host server message sender",
                    field,
                    column=source_column(lines, node),
                )
            elif role == "server" and field in _SERVER_FIELDS:
                yield Touch(
                    path,
                    node.lineno,
                    "host server resource",
                    field,
                    column=source_column(lines, node),
                )
            elif role == "user files" and field == "get_request_user_filepath":
                yield Touch(
                    path,
                    node.lineno,
                    "host user file operation",
                    field,
                    column=source_column(lines, node),
                )
