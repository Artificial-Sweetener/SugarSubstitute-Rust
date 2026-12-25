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
"""Recognize the ComfyUI modules, names and settings authored Python reaches."""

from __future__ import annotations

import ast
from collections import Counter
import re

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


LOCATED_NODES = (ast.expr, ast.stmt, ast.alias, ast.keyword)


def native_execution_mode_slot(node: ast.AST) -> bool:
    """Recognize the serialized LiteGraph slot without matching seed or image modes."""
    if isinstance(node, ast.Assign):
        return (
            isinstance(node.value, ast.Constant)
            and node.value.value == "mode"
            and any(
                isinstance(t, ast.Name) and t.id == "_MODE_FIELD" for t in node.targets
            )
        )
    if isinstance(node, ast.Dict):
        keys = {key.value for key in node.keys if isinstance(key, ast.Constant)}
        return {"id", "type", "mode"} <= keys
    if isinstance(node, ast.Subscript):
        receiver, key = node.value, node.slice
    elif (
        isinstance(node, ast.Call)
        and isinstance(node.func, ast.Attribute)
        and node.func.attr in {"get", "pop", "setdefault", "__getitem__", "__setitem__"}
        and node.args
    ):
        receiver, key = node.func.value, node.args[0]
    else:
        return False
    if not isinstance(key, ast.Constant) or key.value != "mode":
        return False
    return (
        ast.unparse(receiver).rsplit(".", 1)[-1]
        in {"node", "raw_node", "workflow_node", "node_payload"}
        or ast.unparse(receiver) == "node.data"
    )


def named_host_setting(path: str, node: ast.AST, exports: set[ast.AST]) -> Touch | None:
    """Recognize directory and metadata capabilities through imports, member reads and literals."""
    if isinstance(node, ast.Attribute):
        name = node.attr
    elif isinstance(node, ast.keyword) and node.arg == "widgets_values":
        return Touch(path, node.lineno, "backend serialized widget values", node.arg)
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
    if name == "sugarcubes_composition":
        return Touch(path, node.lineno, "backend workflow composition property", name)
    if name == "widgets_values":
        return Touch(path, node.lineno, "backend serialized widget values", name)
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


def module_constants(tree: ast.Module) -> dict[str, str]:
    """Collect the names the module binds exactly once, at its top level, to a string."""
    bindings: Counter[str] = Counter()
    for node in ast.walk(tree):
        if isinstance(node, ast.Name) and isinstance(node.ctx, ast.Store):
            bindings[node.id] += 1
        elif isinstance(node, ast.arg):
            bindings[node.arg] += 1
        elif isinstance(node, ast.alias):
            bindings[(node.asname or node.name).partition(".")[0]] += 1
        elif isinstance(
            node, (ast.FunctionDef, ast.AsyncFunctionDef, ast.ClassDef)
        ) or (isinstance(node, ast.ExceptHandler) and node.name):
            bindings[node.name or ""] += 1
    constants: dict[str, str] = {}
    for statement in tree.body:
        if isinstance(statement, ast.Assign) and len(statement.targets) == 1:
            target = statement.targets[0]
        elif isinstance(statement, ast.AnnAssign):
            target = statement.target
        else:
            continue
        value = statement.value
        if (
            isinstance(target, ast.Name)
            and bindings[target.id] == 1
            and isinstance(value, ast.Constant)
            and isinstance(value.value, str)
        ):
            constants[target.id] = value.value
    return constants


def computed_module(
    node: ast.AST, loaders: set[str], caches: set[str], constants: dict[str, str]
) -> str | None:
    """Return the expression a loader or the module table is asked for when no literal names it.

    A module the source computes can be a Comfy module the literal checks never see. The module's
    own name and a module-level string that names no host module are static and stay unreported.
    """
    if isinstance(node, ast.Call) and node.args:
        requested, operation, accepted = node.args[0], node.func, loaders
    elif isinstance(node, ast.Subscript) and isinstance(node.ctx, ast.Load):
        requested, operation, accepted = node.slice, node.value, caches
    else:
        return None
    if ast.unparse(operation) not in accepted or isinstance(requested, ast.Constant):
        return None
    if isinstance(requested, ast.Name):
        if requested.id == "__name__":
            return None
        named = constants.get(requested.id)
        if named is not None and named.split(".")[0] not in HOST_MODULES:
            return None
    return ast.unparse(requested)
