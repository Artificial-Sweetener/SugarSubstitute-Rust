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
"""Derive the native Python calling conventions declared by SugarCubes' host protocols."""

from __future__ import annotations

import ast
import json
from collections import Counter, defaultdict
from collections.abc import Sequence
from pathlib import Path
from typing import NotRequired, TypedDict

from .characterization import test_declarations
from .observation import Touch


class CallForm(TypedDict):
    """The arguments SugarCubes can supply to a bound native callable."""

    case: str
    receiver: str
    member: str
    module: NotRequired[str]
    positional: int
    keywords: list[str]
    declarations: list[str]


def protocol_forms(
    root: Path, entries: Sequence[Touch], registry_path: Path
) -> list[CallForm]:
    """Check each observed protocol has a live provider or an executable value fixture."""
    registry = json.loads(registry_path.read_bytes())
    providers = {
        name: provider
        for provider, binding in registry["providers"].items()
        for name in binding["protocols"]
    }
    declarations = Counter(
        name
        for binding in registry["providers"].values()
        for name in binding["protocols"]
    )
    if duplicates := sorted(name for name, count in declarations.items() if count > 1):
        raise ValueError(
            f"Native protocols must have exactly one provider: {duplicates}"
        )
    fixtures: dict[str, str] = registry["value_fixtures"]
    paths: dict[str, set[str]] = defaultdict(set)
    for entry in entries:
        if entry.kind == "host protocol":
            paths[entry.path].add(entry.assumption.partition(".")[0])
    observed = {name for names in paths.values() for name in names}
    if unknown := observed.symmetric_difference(set(providers) | set(fixtures)):
        raise ValueError(
            f"Review the installed provider or value fixture for Python protocols {sorted(unknown)}"
        )
    if overlap := set(providers) & set(fixtures):
        raise ValueError(
            f"Multiple verification methods declared for native protocol {sorted(overlap)}"
        )
    titles = test_declarations(
        root, {ref.partition("::")[0] for ref in fixtures.values()}
    )
    for ref in fixtures.values():
        path, _, title = ref.partition("::")
        if not any(test["title"] == title for test in titles.get(path, [])):
            raise ValueError(f"Missing Python host value fixture {ref}")
    forms: dict[tuple[str, str, int, tuple[str, ...]], set[str]] = defaultdict(set)
    for path, names in paths.items():
        for cls in ast.walk(ast.parse((root / path).read_bytes())):
            if (
                not isinstance(cls, ast.ClassDef)
                or cls.name not in names
                or cls.name not in providers
            ):
                continue
            for method in cls.body:
                if not isinstance(method, (ast.FunctionDef, ast.AsyncFunctionDef)):
                    continue
                if any(
                    ast.unparse(d) == "property" or ast.unparse(d).endswith(".setter")
                    for d in method.decorator_list
                ):
                    continue
                args = method.args
                positional = [*args.posonlyargs, *args.args]
                if (
                    not positional
                    or positional[0].arg != "self"
                    or args.vararg
                    or args.kwarg
                ):
                    raise ValueError(
                        f"Review Python protocol call form {path}::{cls.name}.{method.name}"
                    )
                full = len(positional) - 1
                required_keywords = tuple(
                    arg.arg
                    for arg, default in zip(args.kwonlyargs, args.kw_defaults)
                    if default is None
                )
                all_keywords = tuple(arg.arg for arg in args.kwonlyargs)
                for count, keywords in {
                    (full - len(args.defaults), required_keywords),
                    (full, all_keywords),
                }:
                    forms[providers[cls.name], method.name, count, keywords].add(
                        f"{path}::{cls.name}.{method.name}"
                    )
    modules: set[str] = set()
    stub_members: dict[str, set[str]] = {}
    for entry in entries:
        if entry.kind != "host module call":
            continue
        target, _, arguments = entry.assumption.partition("(")
        module, _, name = target.rpartition(".")
        stub = Path("stubs", *module.split(".")).with_suffix(".pyi")
        if not (root / stub).is_file():
            stub = stub.with_suffix("") / "__init__.pyi"
        if module not in stub_members:
            stub_members[module] = (
                {
                    node.name
                    for node in ast.parse((root / stub).read_bytes()).body
                    if isinstance(node, (ast.FunctionDef, ast.AsyncFunctionDef))
                }
                if (root / stub).is_file()
                else set()
            )
        call_arguments = (
            arguments.removesuffix(")").split(", ") if arguments != ")" else []
        )
        if any(arg != "_" and not arg.endswith("=_") for arg in call_arguments):
            raise ValueError(
                f"{entry.path}:{entry.line}: qualify the expanded arguments to {target}"
            )
        keywords = tuple(arg[:-2] for arg in call_arguments if arg.endswith("=_"))
        sources = forms[module, name, call_arguments.count("_"), keywords]
        sources.add(entry.path)
        if name in stub_members[module]:
            sources.add(f"{stub.as_posix()}::{name}")
        modules.add(module)
    result = [
        CallForm(
            case=f"{receiver}.{member}({', '.join(['_'] * count + [key + '=_' for key in keys])})",
            receiver=receiver,
            member=member,
            positional=count,
            keywords=list(keys),
            declarations=sorted(sources),
        )
        for (receiver, member, count, keys), sources in sorted(forms.items())
    ]
    for form in result:
        if form["receiver"] in modules:
            form["module"] = form["receiver"]
    return result
