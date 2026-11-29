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
"""Check the installed Python calling conventions without executing native operations."""

from __future__ import annotations

import inspect
import sys
from importlib import import_module
from functools import partial
from pathlib import Path
from pkgutil import resolve_name
from types import MethodDescriptorType, WrapperDescriptorType
from typing import Any


def installed_module_identity(module: str) -> str:
    """Preserve the custom node's package and module across disposable installation roots."""
    _, marker, installed = module.replace("\\", "/").rpartition("/custom_nodes/")
    return installed if marker else module


def installed_call(
    server: object, form: dict[str, Any], core_root: Path | None
) -> dict[str, Any]:
    """Resolve just the requested collaborator so one broken provider cannot mask unrelated results."""
    receiver = form["receiver"]
    target: object | None
    try:
        if module := form.get("module"):
            target = resolve_name(module)
        elif receiver in {"execution", "folder_paths"}:
            target = sys.modules.get(receiver)
        elif receiver in {"imageLoader", "legacyNode"}:
            target = getattr(sys.modules["nodes"], "NODE_CLASS_MAPPINGS").get(
                "LoadImage"
            )
        elif receiver == "meshWriter":
            target = import_module("comfy_extras.nodes_save_3d")
        elif receiver == "server":
            target = server
        else:
            attribute = {
                "queue": "prompt_queue",
                "replacements": "node_replace_manager",
                "routes": "routes",
                "userFiles": "user_manager",
            }[receiver]
            target = getattr(server, attribute, None)
    except Exception as error:
        return {
            **form,
            "accepted": False,
            "nativeSignature": None,
            "reason": f"Cannot resolve {receiver}: {type(error).__name__}: {error}",
        }
    return check_call(
        target, form, instance_method=receiver == "imageLoader", core_root=core_root
    )


def check_call(
    target: object | None,
    form: dict[str, Any],
    *,
    instance_method: bool = False,
    core_root: Path | None = None,
) -> dict[str, Any]:
    """Bind the arguments used by the pack and retain the upstream signature for repairs."""
    result = {**form, "accepted": False, "nativeSignature": None}
    member = form["member"]
    if target is None:
        return {**result, "reason": "provider unavailable"}
    missing = object()
    raw = inspect.getattr_static(target, member, missing)
    if raw is missing:
        return {**result, "reason": "missing method"}
    if not (
        inspect.isfunction(raw)
        or inspect.ismethod(raw)
        or inspect.isbuiltin(raw)
        or isinstance(
            raw,
            (staticmethod, classmethod, MethodDescriptorType, WrapperDescriptorType),
        )
    ):
        return {**result, "reason": f"expected method, found {type(raw).__name__}"}
    definition = (
        raw.__func__
        if isinstance(raw, (staticmethod, classmethod)) or inspect.ismethod(raw)
        else raw
    )
    if inspect.isfunction(definition):
        result["nativeSymbol"] = (
            f"{installed_module_identity(definition.__module__)}.{definition.__qualname__}"
        )
        filename = Path(definition.__code__.co_filename)
        if core_root and filename.is_absolute() and filename.is_relative_to(core_root):
            result["nativeDefinition"] = (
                f"{filename.relative_to(core_root).as_posix()}:{definition.__code__.co_firstlineno}"
            )
    # LoadImage is instantiated by the pack. Its unbound instance method receives the codec as self.
    bound = (
        partial(raw, object())
        if instance_method and inspect.isfunction(raw)
        else getattr(target, member)
    )
    try:
        signature = inspect.signature(bound)
        result["nativeSignature"] = str(signature)
        signature.bind(
            *([None] * form["positional"]), **dict.fromkeys(form["keywords"])
        )
    except (TypeError, ValueError) as error:
        return {**result, "reason": str(error)}
    return {**result, "accepted": True}
