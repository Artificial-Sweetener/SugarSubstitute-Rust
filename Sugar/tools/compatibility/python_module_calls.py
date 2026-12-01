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
"""Trace calls on imported native Python modules to the argument forms used by SugarCubes."""

from __future__ import annotations

import ast
from collections import defaultdict
from importlib.util import resolve_name
from pathlib import PurePosixPath

from .python_ast import source_column
from .observation import Touch
from .python_ast import LEXICAL_SCOPES

_COMPREHENSIONS = (ast.ListComp, ast.SetComp, ast.DictComp, ast.GeneratorExp)
_SCOPES = (*LEXICAL_SCOPES, *_COMPREHENSIONS)
Binding = str | ast.expr | None


def call_arguments(call: ast.Call) -> tuple[str, str]:
    """Keep opaque splats visible and expand literal argument tables before finding the installed signature."""
    values: list[str] = []
    for argument in call.args:
        if not isinstance(argument, ast.Starred):
            values.append("_")
        elif isinstance(argument.value, (ast.Tuple, ast.List)) and not any(
            isinstance(item, ast.Starred) for item in argument.value.elts
        ):
            values.extend("_" for _ in argument.value.elts)
        else:
            values.append("*")
    for keyword in call.keywords:
        if keyword.arg is not None:
            values.append(keyword.arg + "=_")
        elif isinstance(keyword.value, ast.Dict) and all(
            isinstance(k, ast.Constant)
            and isinstance(k.value, str)
            and k.value.isidentifier()
            for k in keyword.value.keys
        ):
            values.extend(
                str(k.value) + "=_"
                for k in keyword.value.keys
                if isinstance(k, ast.Constant)
            )
        else:
            values.append("**")
    kind = (
        "host module dynamic call"
        if "*" in values or "**" in values
        else "host module call"
    )
    return kind, ", ".join(values)


def scope_expressions(scope: ast.AST) -> tuple[list[ast.AST], list[ast.AST]]:
    """Separate a scope's body from defaults, decorators and iterators evaluated by its parent."""
    if isinstance(scope, (ast.FunctionDef, ast.AsyncFunctionDef, ast.Lambda)):
        args = scope.args
        parameters = [
            *args.posonlyargs,
            *args.args,
            *args.kwonlyargs,
            args.vararg,
            args.kwarg,
        ]
        inner: list[ast.AST] = [arg for arg in parameters if arg is not None]
        inner.extend([scope.body] if isinstance(scope, ast.Lambda) else scope.body)
        outer: list[ast.AST] = list(args.defaults)
        outer.extend(v for v in args.kw_defaults if v is not None)
        if not isinstance(scope, ast.Lambda):
            outer.extend(scope.decorator_list)
        return inner, outer
    if isinstance(scope, ast.ClassDef):
        return list(scope.body), [*scope.decorator_list, *scope.bases, *scope.keywords]
    if isinstance(scope, (ast.ListComp, ast.SetComp, ast.DictComp, ast.GeneratorExp)):
        inner = (
            [scope.key, scope.value] if isinstance(scope, ast.DictComp) else [scope.elt]
        )
        for index, generator in enumerate(scope.generators):
            inner.extend([generator.target, *generator.ifs])
            if index:
                inner.append(generator.iter)
        return inner, [scope.generators[0].iter]
    return list(ast.iter_child_nodes(scope)), []


def imported_host_contacts(
    path: str, tree: ast.Module, lines: list[str], host_modules: set[str]
) -> list[Touch]:
    """Resolve stable imports and aliases in their lexical scope, leaving ambiguous rebinding unclaimed."""
    roots = host_modules
    composition_keys: set[str] = set()
    if any("COMPOSITION_METADATA_KEY" in line for line in lines):
        roots = host_modules | {"sugarcubes"}
        composition_keys = {
            "sugarcubes.workflow" + suffix + ".COMPOSITION_METADATA_KEY"
            for suffix in ("", ".composition_metadata", ".composed_values")
        }

    def module_name(node: ast.ImportFrom) -> str:
        """Resolve relative pack imports to the same binding as their public absolute name."""
        if not node.level:
            return node.module or ""
        if not composition_keys:
            return ""
        package = ".".join(PurePosixPath(path).parent.parts)
        if len(package.split(".")) < node.level or not package:
            return ""
        return resolve_name("." * node.level + (node.module or ""), package)

    if not any(
        isinstance(n, ast.Import)
        and any(a.name.split(".")[0] in roots for a in n.names)
        or isinstance(n, ast.ImportFrom)
        and module_name(n).split(".")[0] in roots
        for n in ast.walk(tree)
    ):
        return []
    result: list[Touch] = []

    def inspect(scope: ast.AST, inherited: dict[str, str]) -> None:
        bindings: dict[str, list[Binding]] = defaultdict(list)
        body: list[ast.AST] = []
        nested: list[ast.AST] = []
        pending, _ = scope_expressions(scope)
        while pending:
            n = pending.pop()
            if isinstance(n, _SCOPES):
                nested.append(n)
                _, outer = scope_expressions(n)
                pending.extend(outer)
                if isinstance(n, (ast.FunctionDef, ast.AsyncFunctionDef, ast.ClassDef)):
                    bindings[n.name].append(None)
                continue
            body.append(n)
            if not isinstance(n, ast.arg):
                pending.extend(ast.iter_child_nodes(n))

        assignments = {
            target: n.value
            for n in body
            if isinstance(n, (ast.Assign, ast.AnnAssign, ast.NamedExpr))
            for target in (n.targets if isinstance(n, ast.Assign) else [n.target])
            if isinstance(target, ast.Name)
        }
        for n in body:
            if isinstance(n, ast.Import):
                for alias in n.names:
                    name = alias.name if alias.asname else alias.name.split(".")[0]
                    bindings[alias.asname or name].append(
                        name if name.split(".")[0] in roots else None
                    )
            elif isinstance(n, ast.ImportFrom):
                for alias in n.names:
                    module = module_name(n)
                    bindings[alias.asname or alias.name].append(
                        module + "." + alias.name
                        if module.split(".")[0] in roots
                        else None
                    )
            elif isinstance(n, ast.Name) and isinstance(n.ctx, (ast.Store, ast.Del)):
                bindings[n.id].append(assignments.get(n))
            elif isinstance(n, ast.arg):
                bindings[n.arg].append(None)
            elif isinstance(n, ast.ExceptHandler) and n.name:
                bindings[n.name].append(None)
            elif isinstance(n, (ast.MatchAs, ast.MatchStar)) and n.name:
                bindings[n.name].append(None)

        resolved = {k: v for k, v in inherited.items() if k not in bindings}

        def target_name(
            expr: ast.AST, seen: frozenset[str] = frozenset()
        ) -> str | None:
            if isinstance(expr, ast.Attribute):
                base = target_name(expr.value, seen)
                return base + "." + expr.attr if base else None
            if not isinstance(expr, ast.Name) or expr.id in seen:
                return None
            if expr.id in resolved:
                return resolved[expr.id]
            values = bindings.get(expr.id, [])
            origins = {
                (
                    v
                    if isinstance(v, str)
                    else target_name(v, seen | {expr.id}) if v is not None else None
                )
                for v in values
            }
            if len(origins) != 1 or None in origins:
                return None
            value = origins.pop()
            if value:
                resolved[expr.id] = value
            return value

        for n in body:
            if (
                composition_keys
                and isinstance(n, (ast.Name, ast.Attribute))
                and isinstance(n.ctx, ast.Load)
            ):
                if target_name(n) in composition_keys:
                    result.append(
                        Touch(
                            path,
                            n.lineno,
                            "backend workflow composition property",
                            "sugarcubes_composition",
                            column=source_column(lines, n),
                        )
                    )
            if not isinstance(n, ast.Call):
                continue
            target = target_name(n.func)
            if (
                not target
                or "." not in target
                or target.split(".")[0] not in host_modules
            ):
                continue
            kind, arguments = call_arguments(n)
            result.append(
                Touch(
                    path,
                    n.lineno,
                    kind,
                    f"{target}({arguments})",
                    column=source_column(lines, n),
                )
            )
        for name in bindings:
            target_name(ast.Name(id=name))
        for child in nested:
            inspect(child, inherited if isinstance(scope, ast.ClassDef) else resolved)

    inspect(tree, {})
    return result
