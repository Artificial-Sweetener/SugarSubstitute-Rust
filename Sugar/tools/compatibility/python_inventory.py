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
"""Identify Python host assumptions across native imports, dynamic access and protocols."""

from __future__ import annotations

import ast
from dataclasses import replace
from pathlib import Path

from .observation import Touch
from .python_ast import literal_attribute, source_column
from .python_host_access import (
    HOST_MODULES,
    HOST_NAMES,
    LOCATED_NODES,
    computed_module,
    dynamic_host_module,
    module_access_names,
    module_constants,
    named_host_setting,
    native_execution_mode_slot,
)
from .python_module_calls import imported_host_contacts
from .python_preview_tensor import preview_tensor_contacts
from .python_queue import native_queue_contacts, queue_entry_contacts
from .python_schema import (
    LEGACY_EXPORT_MEMBERS,
    SCHEMA_MEMBERS,
    builtin_inspections,
    direct_schema_observations,
    legacy_module_fallbacks,
)
from .python_server import (
    is_server_binding,
    prompt_server_names,
    server_resource_contacts,
)
from .python_workflow_definitions import workflow_definition_contacts


def python_observations(path: str, source: str) -> list[Touch]:
    """Follow imported host names and record dynamic module discovery and native adapter protocols."""
    tree = ast.parse(source)
    lines = source.splitlines()
    startup_registry_arguments: set[ast.expr] = set()
    result = imported_host_contacts(path, tree, lines, HOST_MODULES)
    names = set(HOST_NAMES)
    imported_modules: dict[str, str] = {}
    loaders, caches = module_access_names(tree)
    constants = module_constants(tree)
    result.extend(workflow_definition_contacts(path, tree, lines))
    result.extend(preview_tensor_contacts(path, tree, loaders, lines))
    server_names = prompt_server_names(tree)
    result.extend(server_resource_contacts(path, tree, server_names, lines))
    exports: set[ast.AST] = {
        element
        for assignment in tree.body
        if isinstance(assignment, ast.Assign)
        and any(
            isinstance(target, ast.Name) and target.id == "__all__"
            for target in assignment.targets
        )
        and isinstance(assignment.value, (ast.Tuple, ast.List))
        for element in assignment.value.elts
    }
    result.extend(direct_schema_observations(path, tree, lines))
    inspections = list(builtin_inspections(tree))
    reflections = [entry for entry in inspections if entry[1] != {"callable"}]
    module_fallbacks = legacy_module_fallbacks(reflections)
    queue_contacts = list(
        native_queue_contacts(
            path,
            tree,
            lines,
            {
                (r.line, r.column)
                for r in result
                if r.kind == "host server resource"
                and r.assumption == "prompt_queue"
                and r.column is not None
            },
            {call: (operations, keys) for call, operations, keys in reflections},
            {call for call, operations, _ in inspections if operations == {"callable"}},
        )
    )
    result.extend(queue_contacts)
    result.extend(queue_entry_contacts(path, tree, lines))
    queue_roles = {
        (row.line, row.column): f"{row.kind} {row.assumption}" for row in queue_contacts
    }
    for call, _, keys in reflections:
        if not isinstance(call.args[1], ast.Constant):
            for field in keys & {"NODE_CLASS_MAPPINGS", "NODE_DISPLAY_NAME_MAPPINGS"}:
                result.append(
                    Touch(
                        path,
                        call.lineno,
                        "host node registry",
                        field,
                        column=source_column(lines, call),
                    )
                )
        for key in keys & SCHEMA_MEMBERS:
            result.append(
                Touch(
                    path,
                    call.lineno,
                    (
                        "legacy export schema member"
                        if key in LEGACY_EXPORT_MEMBERS
                        else "host node schema"
                    ),
                    key,
                    column=source_column(lines, call),
                )
            )
    for node in ast.walk(tree):
        if isinstance(node, LOCATED_NODES) and native_execution_mode_slot(node):
            result.append(
                Touch(
                    path,
                    node.lineno,
                    "backend native node execution mode",
                    "mode",
                    column=source_column(lines, node),
                )
            )
        if isinstance(node, ast.keyword) and node.arg == "sugarcubes_composition":
            result.append(
                Touch(
                    path,
                    node.lineno,
                    "backend workflow composition property",
                    node.arg,
                    column=source_column(lines, node),
                )
            )
        if isinstance(node, ast.Constant) and node.value in (
            "/view",
            "/api/view",
            "/upload/mask",
            "/api/upload/mask",
        ):
            result.append(
                Touch(
                    path,
                    node.lineno,
                    (
                        "host mask upload interception"
                        if node.value.endswith("/upload/mask")
                        else "host media handler route"
                    ),
                    node.value,
                    lines[node.lineno - 1].strip(),
                )
            )
        if (
            isinstance(node, ast.Call)
            and isinstance(node.func, ast.Attribute)
            and node.func.attr == "apply_configured_model_root"
            and len(node.args) == 1
            and dynamic_host_module(node.args[0], loaders, caches) == "folder_paths"
        ):
            startup_registry_arguments.add(node.args[0])
            result.append(
                Touch(path, node.lineno, "host startup handoff", "folder_paths")
            )
        if isinstance(node, ast.expr) and (attribute := literal_attribute(node)):
            receiver, key = attribute
            if key == "PromptServer" or (
                key == "instance" and is_server_binding(receiver, server_names)
            ):
                result.append(
                    Touch(
                        path,
                        node.lineno,
                        "host server binding",
                        key,
                        column=source_column(lines, node),
                    )
                )
        if isinstance(node, LOCATED_NODES) and (
            reference := named_host_setting(path, node, exports)
        ):
            result.append(replace(reference, column=source_column(lines, node)))
        if (
            isinstance(node, ast.ImportFrom)
            and not node.level
            and node.module is not None
            and node.module.split(".")[0] in HOST_MODULES
        ):
            names.update(alias.asname or alias.name for alias in node.names)
            result.append(Touch(path, node.lineno, "host import target", node.module))
            for alias in node.names:
                result.append(
                    Touch(
                        path,
                        node.lineno,
                        "host import target",
                        f"{node.module}.{alias.name}",
                    )
                )
            result.append(
                Touch(
                    path,
                    node.lineno,
                    "host import",
                    ast.unparse(node),
                    native_dependency=f"host import target {node.module}",
                    column=source_column(lines, node),
                )
            )
        if isinstance(node, ast.Import):
            for alias in node.names:
                if alias.name.split(".")[0] in HOST_MODULES:
                    names.add(alias.asname or alias.name.split(".")[0])
                    imported_modules[alias.asname or alias.name.split(".")[0]] = (
                        alias.name if alias.asname else alias.name.split(".")[0]
                    )
                    dependency = (
                        "host runtime module folder_paths"
                        if alias.name == "folder_paths"
                        and path.startswith("sugarcubes/")
                        else ""
                    )
                    result.append(
                        Touch(
                            path,
                            alias.lineno,
                            "host import target",
                            alias.name,
                            native_dependency=dependency,
                            column=source_column(lines, alias),
                        )
                    )
                    result.append(
                        Touch(
                            path,
                            node.lineno,
                            "host import",
                            alias.name,
                            native_dependency=dependency
                            or f"host import target {alias.name}",
                            column=source_column(lines, alias),
                        )
                    )
        if isinstance(node, (ast.Call, ast.Subscript)) and (
            module := dynamic_host_module(node, loaders, caches)
        ):
            column = source_column(lines, node)
            dependency = ""
            if module == "folder_paths":
                if node in startup_registry_arguments:
                    dependency = "host startup handoff folder_paths"
                elif path.startswith("sugarcubes/"):
                    dependency = "host runtime module folder_paths"
                elif path.startswith("sugarcubes_model_roots/"):
                    dependency = "host model-root configuration module folder_paths"
                    result.append(
                        Touch(
                            path,
                            node.lineno,
                            "host model-root configuration module",
                            module,
                            column=column,
                        )
                    )
            for kind in ("host import target", "dynamic host import"):
                result.append(
                    Touch(
                        path,
                        node.lineno,
                        kind,
                        module,
                        native_dependency=(
                            dependency
                            or (
                                f"host import target {module}"
                                if kind == "dynamic host import"
                                and module != "folder_paths"
                                else ""
                            )
                        ),
                        column=column,
                    )
                )
        if isinstance(node, (ast.Call, ast.Subscript)) and (
            computed := computed_module(node, loaders, caches, constants)
        ):
            result.append(
                Touch(
                    path,
                    node.lineno,
                    "computed Python import",
                    computed,
                    column=source_column(lines, node),
                )
            )
    attribute_roles = {
        (
            entry.line,
            entry.column,
            entry.assumption.rsplit(".", 1)[-1],
        ): f"{entry.kind} {entry.assumption}"
        for entry in result
        if entry.column
        and entry.kind
        in {
            "host CLI setting",
            "host directory getter",
            "host import target",
            "host model-root registry",
            "host node registry",
            "host node schema",
            "legacy export schema member",
            "host server binding",
            "host server resource",
            "host server startup hook",
            "host user file operation",
            "host server message sender",
        }
    }

    def attribute_role(node: ast.expr, field: str) -> str:
        """Only associate the raw Python expression with a role at that exact syntax location."""
        return attribute_roles.get((node.lineno, source_column(lines, node), field), "")

    touches_host = (
        bool(result)
        or "comfy" in Path(path).stem
        or any(
            isinstance(node, ast.arg) and node.arg in names for node in ast.walk(tree)
        )
    )
    for node in ast.walk(tree):
        if (
            touches_host
            and isinstance(node, ast.ClassDef)
            and any(
                ast.unparse(base).split(".")[-1] == "Protocol" for base in node.bases
            )
        ):
            for member in node.body:
                if isinstance(member, (ast.FunctionDef, ast.AsyncFunctionDef)):
                    result.append(
                        Touch(
                            path,
                            member.lineno,
                            "host protocol",
                            f"{node.name}.{member.name}({ast.unparse(member.args)})",
                        )
                    )
                elif isinstance(member, ast.AnnAssign):
                    result.append(
                        Touch(
                            path,
                            member.lineno,
                            "host protocol",
                            f"{node.name}.{ast.unparse(member)}",
                        )
                    )
        if isinstance(node, ast.Attribute):
            if isinstance(node.value, ast.Name) and node.value.id in imported_modules:
                result.append(
                    Touch(
                        path,
                        node.lineno,
                        "host import target",
                        f"{imported_modules[node.value.id]}.{node.attr}",
                    )
                )
            parts = ast.unparse(node).split(".")
            if any(p in names for p in parts[:-1]):
                result.append(
                    Touch(
                        path,
                        node.lineno,
                        "host member",
                        ast.unparse(node),
                        column=source_column(lines, node),
                        native_dependency=attribute_role(node, node.attr),
                    )
                )
    for call, _, keys in reflections:
        literal = isinstance(call.args[1], ast.Constant) and isinstance(
            call.args[1].value, str
        )
        field = next(iter(keys)) if len(keys) == 1 else ""
        column = source_column(lines, call)
        queue_role = queue_roles.get((call.lineno, column))
        result.append(
            Touch(
                path,
                call.lineno,
                "dynamic attribute" if literal else "computed Python attribute",
                ast.unparse(call),
                column=column,
                native_dependency=(
                    queue_role
                    if queue_role
                    else (
                        (
                            attribute_role(call, field)
                            or attribute_role(call.args[1], field)
                            or (
                                "legacy export schema member RELATIVE_PYTHON_MODULE"
                                if call in module_fallbacks
                                else ""
                            )
                        )
                        if field
                        else ""
                    )
                ),
            )
        )
    # The installed node pack and the standalone versioned prestartup API load independently.
    if path.startswith("sugarcubes/"):
        result.extend(
            Touch(path, line, "host runtime module", "folder_paths", column=column)
            for line, column in sorted(
                {
                    (item.line, item.column)
                    for item in result
                    if item.kind == "host import target"
                    and item.assumption == "folder_paths"
                }
            )
        )
    documentation: dict[int, str] = {}
    for owner in ast.walk(tree):
        if isinstance(
            owner, (ast.Module, ast.ClassDef, ast.FunctionDef, ast.AsyncFunctionDef)
        ):
            description = ast.get_docstring(owner)
            if description:
                start = getattr(owner, "lineno", 1)
                end = getattr(owner, "end_lineno", len(source.splitlines()))
                for line in range(start, (end or start) + 1):
                    documentation[line] = description.split("\n\n")[0]
    return [replace(item, intent=documentation.get(item.line, "")) for item in result]
