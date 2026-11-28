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
import re
from pathlib import Path

from .observation import Touch

HOST_MODULES = {
    "folder_paths",
    "comfy",
    "comfy_api",
    "comfy_execution",
    "comfy_extras",
    "server",
    "nodes",
    "execution",
    "node_helpers",
    "latent_preview",
    "comfy_api_nodes",
    "app",
}
HOST_NAMES = {
    "PromptServer",
    "ExecutionBlocker",
    "folder_paths",
    "prompt_queue",
    "prompt_server",
    "_prompt_server",
    "comfy_execution",
    "_execution",
    "node_replace_manager",
    "NODE_CLASS_MAPPINGS",
    "folder_names_and_paths",
}


def server_attribute(node: ast.AST) -> tuple[ast.AST, str] | None:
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
    attribute = server_attribute(node)
    return (
        isinstance(node, ast.Name)
        and node.id in names
        or attribute is not None
        and attribute[1] == "PromptServer"
        or isinstance(node, ast.Call)
        and isinstance(node.func, ast.Name)
        and node.func.id == "installed_prompt_server"
    )


def named_host_setting(path: str, node: ast.AST, exports: set[ast.AST]) -> Touch | None:
    """Recognize directory and metadata capabilities through imports, member reads and literals."""
    if isinstance(node, ast.Attribute):
        name = node.attr
    elif isinstance(node, ast.alias):
        name = node.name
    elif isinstance(node, ast.Constant) and isinstance(node.value, str):
        name = node.value
    else:
        return None
    if re.fullmatch(r"get_(?:input|output|temp|user|system_user)_directory", name):
        return Touch(path, node.lineno, "host directory getter", name)
    if name in {
        "annotated_filepath",
        "get_save_image_path",
        "get_filename_list",
        "get_folder_paths",
        "get_full_path",
    }:
        return Touch(path, node.lineno, "host import target", f"folder_paths.{name}")
    if path.startswith("sugarcubes_model_roots/") and name in {
        "base_path",
        "models_dir",
        "folder_names_and_paths",
        "filename_list_cache",
        "cache_helper",
    }:
        return Touch(path, node.lineno, "host model-root registry", name)
    if (
        name in {"NODE_CLASS_MAPPINGS", "NODE_DISPLAY_NAME_MAPPINGS"}
        and not isinstance(node, ast.alias)
        and node not in exports
    ):
        return Touch(path, node.lineno, "host node registry", name)
    if name == "disable_metadata":
        return Touch(path, node.lineno, "host CLI setting", name)
    return None


def module_access_names(tree: ast.Module) -> tuple[set[str], set[str]]:
    """Resolve the standard import and module-cache APIs even under local import aliases."""
    loaders = {"__import__"}
    caches: set[str] = set()
    for node in ast.walk(tree):
        if isinstance(node, ast.Import):
            for alias in node.names:
                name = alias.asname or alias.name
                if alias.name == "importlib":
                    loaders.add(f"{name}.import_module")
                elif alias.name == "sys":
                    caches.add(f"{name}.modules")
        elif isinstance(node, ast.ImportFrom) and not node.level:
            for alias in node.names:
                name = alias.asname or alias.name
                if (node.module, alias.name) == ("importlib", "import_module"):
                    loaders.add(name)
                elif (node.module, alias.name) == ("sys", "modules"):
                    caches.add(name)
                elif (node.module, alias.name) == ("builtins", "__import__"):
                    loaders.add(name)
    return loaders | {f"{name}.get" for name in caches}, caches


def dynamic_host_module(
    node: ast.AST, loaders: set[str], caches: set[str]
) -> str | None:
    """Identify a literal native module fetched by a loader or from the installed module table."""
    if (
        isinstance(node, ast.Call)
        and node.args
        and isinstance(node.args[0], ast.Constant)
    ):
        value = node.args[0].value
        operation = node.func
        accepted = loaders
    elif (
        isinstance(node, ast.Subscript)
        and isinstance(node.ctx, ast.Load)
        and isinstance(node.slice, ast.Constant)
    ):
        value = node.slice.value
        operation = node.value
        accepted = caches
    else:
        return None
    if (
        isinstance(value, str)
        and value.split(".")[0] in HOST_MODULES
        and ast.unparse(operation) in accepted
    ):
        return value
    return None


def python_observations(path: str, source: str) -> list[Touch]:
    """Follow imported host names and record dynamic module discovery and native adapter protocols."""
    tree = ast.parse(source)
    result: list[Touch] = []
    names = set(HOST_NAMES)
    imported_modules: dict[str, str] = {}
    loaders, caches = module_access_names(tree)
    server_names = prompt_server_names(tree)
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
    for node in ast.walk(tree):
        if (
            isinstance(node, ast.Call)
            and isinstance(node.func, ast.Attribute)
            and node.func.attr == "apply_configured_model_root"
            and len(node.args) == 1
            and dynamic_host_module(node.args[0], loaders, caches) == "folder_paths"
        ):
            result.append(
                Touch(path, node.lineno, "host startup handoff", "folder_paths")
            )
        if isinstance(node, ast.expr) and (attribute := server_attribute(node)):
            receiver, key = attribute
            if key == "PromptServer" or (
                key == "instance" and is_server_binding(receiver, server_names)
            ):
                result.append(Touch(path, node.lineno, "host server binding", key))
        if reference := named_host_setting(path, node, exports):
            result.append(reference)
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
            result.append(Touch(path, node.lineno, "host import", ast.unparse(node)))
        if isinstance(node, ast.Import):
            for alias in node.names:
                if alias.name.split(".")[0] in HOST_MODULES:
                    names.add(alias.asname or alias.name.split(".")[0])
                    imported_modules[alias.asname or alias.name.split(".")[0]] = (
                        alias.name if alias.asname else alias.name.split(".")[0]
                    )
                    result.append(
                        Touch(path, node.lineno, "host import target", alias.name)
                    )
                    result.append(Touch(path, node.lineno, "host import", alias.name))
        if isinstance(node, (ast.Call, ast.Subscript)) and (
            module := dynamic_host_module(node, loaders, caches)
        ):
            result.append(Touch(path, node.lineno, "host import target", module))
            result.append(Touch(path, node.lineno, "dynamic host import", module))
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
                    Touch(path, node.lineno, "host member", ast.unparse(node))
                )
        if (
            isinstance(node, ast.Call)
            and isinstance(node.func, ast.Name)
            and node.func.id in {"getattr", "setattr", "hasattr"}
        ):
            if (
                len(node.args) >= 2
                and isinstance(node.args[1], ast.Constant)
                and isinstance(node.args[1].value, str)
            ):
                if touches_host:
                    result.append(
                        Touch(
                            path,
                            node.lineno,
                            "dynamic attribute",
                            ast.unparse(node)[:260],
                        )
                    )
    # The installed node pack and the standalone versioned prestartup API load independently.
    if path.startswith("sugarcubes/"):
        result.extend(
            Touch(path, line, "host runtime module", "folder_paths")
            for line in sorted(
                {
                    item.line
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
    return [
        Touch(
            item.path,
            item.line,
            item.kind,
            item.assumption,
            documentation.get(item.line, ""),
        )
        for item in result
    ]
