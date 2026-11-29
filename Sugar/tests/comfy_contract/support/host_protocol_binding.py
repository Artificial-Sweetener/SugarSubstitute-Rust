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
from functools import partial
from pathlib import Path
from types import MethodDescriptorType, WrapperDescriptorType
from typing import Any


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
        result["nativeSymbol"] = f"{definition.__module__}.{definition.__qualname__}"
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
