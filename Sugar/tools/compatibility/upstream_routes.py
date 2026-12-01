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
"""Fingerprint consumed Comfy HTTP routes and the native functions that implement their responses."""

from __future__ import annotations

import ast
import hashlib
import re
from collections import defaultdict
from pathlib import Path

Handler = ast.FunctionDef | ast.AsyncFunctionDef


class HandlerSources:
    """Resolve direct local functions without importing or executing the host checkout."""

    def __init__(self, core: Path):
        self.core = core
        self.modules: dict[Path, ast.Module] = {}
        self.parents: dict[ast.AST, ast.AST] = {}

    def module(self, file: Path) -> ast.Module:
        if file not in self.modules:
            tree = ast.parse(file.read_text(encoding="utf-8-sig"))
            self.modules[file] = tree
            self.parents.update(
                (child, parent)
                for parent in ast.walk(tree)
                for child in ast.iter_child_nodes(parent)
            )
        return self.modules[file]

    def qualified(self, function: Handler) -> str:
        parts = [function.name]
        parent = self.parents.get(function)
        while parent:
            if isinstance(
                parent, (ast.FunctionDef, ast.AsyncFunctionDef, ast.ClassDef)
            ):
                parts.append(parent.name)
            parent = self.parents.get(parent)
        return ".".join(reversed(parts))

    def helpers(self, file: Path, handler: Handler) -> dict[tuple[Path, str], Handler]:
        """Follow bare calls in their lexical scope, including closures and imported job codecs."""
        found: dict[tuple[Path, str], Handler] = {}
        visited = {handler}
        pending = [(file, handler)]
        while pending:
            current_file, fn = pending.pop()
            names = {
                node.func.id
                for node in ast.walk(fn)
                if isinstance(node, ast.Call) and isinstance(node.func, ast.Name)
            }
            candidates: dict[str, tuple[Path, Handler]] = {}
            for binding in self.module(current_file).body:
                if (
                    not isinstance(binding, ast.ImportFrom)
                    or binding.level
                    or not binding.module
                ):
                    continue
                for alias in binding.names:
                    name = alias.asname or alias.name
                    if name not in names:
                        continue
                    imported = self.core.joinpath(
                        *binding.module.split(".")
                    ).with_suffix(".py")
                    if not imported.is_file():
                        imported = imported.with_suffix("") / "__init__.py"
                    if imported.is_file():
                        for item in self.module(imported).body:
                            if (
                                isinstance(
                                    item, (ast.FunctionDef, ast.AsyncFunctionDef)
                                )
                                and item.name == alias.name
                            ):
                                candidates[name] = (imported, item)
            # Inner functions shadow a same-named module definition. Ignore argument callbacks.
            scopes = []
            scope: ast.AST | None = fn
            while scope:
                if isinstance(
                    scope, (ast.FunctionDef, ast.AsyncFunctionDef, ast.Module)
                ):
                    scopes.append(scope)
                scope = self.parents.get(scope)
            for scope in reversed(scopes):
                for item in scope.body:
                    if (
                        isinstance(item, (ast.FunctionDef, ast.AsyncFunctionDef))
                        and item.name in names
                    ):
                        candidates[item.name] = (current_file, item)
                if isinstance(scope, (ast.FunctionDef, ast.AsyncFunctionDef)):
                    for arg in (
                        *scope.args.posonlyargs,
                        *scope.args.args,
                        *scope.args.kwonlyargs,
                    ):
                        candidates.pop(arg.arg, None)
            for origin, target in candidates.values():
                if target in visited:
                    continue
                visited.add(target)
                found[origin, self.qualified(target)] = target
                pending.append((origin, target))
        return found


def legacy_metadata_statements(
    helper: Handler, requested: set[str]
) -> dict[str, list[ast.stmt]]:
    """Find the statements that turn a registered legacy class attribute into object_info metadata."""
    registered = {
        target.id
        for statement in helper.body
        if isinstance(statement, ast.Assign)
        and isinstance(statement.value, ast.Subscript)
        and isinstance(statement.value.value, ast.Attribute)
        and statement.value.value.attr == "NODE_CLASS_MAPPINGS"
        for target in statement.targets
        if isinstance(target, ast.Name)
    }
    returned = {
        statement.value.id
        for statement in helper.body
        if isinstance(statement, ast.Return) and isinstance(statement.value, ast.Name)
    }
    fields: dict[str, list[ast.stmt]] = defaultdict(list)
    output_keys: dict[str, set[str]] = defaultdict(set)
    writes: dict[str, list[ast.stmt]] = defaultdict(list)
    for statement in helper.body:
        reads: set[str] = set()
        for node in ast.walk(statement):
            if (
                isinstance(node, ast.Attribute)
                and isinstance(node.value, ast.Name)
                and node.value.id in registered
            ):
                reads.add(node.attr)
            elif (
                isinstance(node, ast.Call)
                and isinstance(node.func, ast.Name)
                and node.func.id in {"hasattr", "getattr"}
                and len(node.args) >= 2
                and isinstance(node.args[0], ast.Name)
                and node.args[0].id in registered
                and isinstance(node.args[1], ast.Constant)
                and isinstance(node.args[1].value, str)
            ):
                reads.add(node.args[1].value)
        keys = {
            target.slice.value
            for target in ast.walk(statement)
            if isinstance(target, ast.Subscript)
            and isinstance(target.ctx, ast.Store)
            and isinstance(target.value, ast.Name)
            and target.value.id in returned
            and isinstance(target.slice, ast.Constant)
            and isinstance(target.slice.value, str)
        }
        for key in keys:
            writes[key].append(statement)
        for name in reads & requested:
            fields[name].append(statement)
            output_keys[name].update(keys)
    for name, keys in output_keys.items():
        statements = set(fields[name]).union(*(writes[key] for key in keys))
        fields[name] = sorted(statements, key=lambda node: node.lineno)
    return fields


def native_request_definitions(
    core: Path, entries: dict[str, list[str]]
) -> tuple[dict[str, str], dict[str, dict[str, object]]]:
    """Connect fetchApi path producers to the installed backend's HTTP method and route."""
    requests: dict[tuple[str, str], set[str]] = defaultdict(set)
    metadata_readers: dict[str, set[str]] = defaultdict(set)
    for consumer, sites in entries.items():
        for site in sites:
            if site.startswith(
                ("host input image upload route ", "host mask upload interception ")
            ):
                address = site.rsplit(" ", 1)[1]
                if address.startswith("/api/"):
                    address = address.removeprefix("/api")
                requests["POST", address].add(consumer)
            elif site.startswith(
                ("host queue response collection ", "native queue entry slot ")
            ):
                requests["GET", "/queue"].add(consumer)
            elif site.startswith("legacy export schema member "):
                requests["GET", "/object_info/{}"].add(consumer)
                metadata_readers[site.rsplit(" ", 1)[-1]].add(consumer)
            elif site.startswith("native request path "):
                method, _, address = site.removeprefix(
                    "native request path "
                ).partition(" ")
                requests[method, re.split(r"[?#]", address, maxsplit=1)[0]].add(
                    consumer
                )
    signatures: dict[str, str] = {}
    definitions: dict[str, dict[str, object]] = {}
    if not requests:
        return signatures, definitions
    files = [
        core / "server.py",
        *(core / "app").rglob("*.py"),
        *(core / "api_server").rglob("*.py"),
    ]
    sources = HandlerSources(core)
    for source in sorted(files):
        if not source.is_file():
            continue
        content = source.read_text(encoding="utf-8-sig")
        if not re.search(
            r"@(?:\w+\.)+(?:get|post|patch|put|delete|head|options)\(", content
        ):
            continue
        for handler in ast.walk(sources.module(source)):
            if not isinstance(handler, (ast.AsyncFunctionDef, ast.FunctionDef)):
                continue
            for decorator in handler.decorator_list:
                if not (
                    isinstance(decorator, ast.Call)
                    and isinstance(decorator.func, ast.Attribute)
                    and decorator.func.attr
                    in {"get", "post", "put", "patch", "delete", "head", "options"}
                    and decorator.args
                    and isinstance(decorator.args[0], ast.Constant)
                    and isinstance(path := decorator.args[0].value, str)
                    and path.startswith("/")
                ):
                    continue
                verb = decorator.func.attr.upper()
                template = re.sub(r"\{[^}]+\}", "{}", path)
                # Comfy's browser client prefixes its argument with /api. Some core routes
                # explicitly contain it and others are exposed through PromptServer.add_routes.
                addresses = {
                    template,
                    (
                        template.removeprefix("/api")
                        if template.startswith("/api/")
                        else template
                    ),
                }
                callers = {
                    caller
                    for address in addresses
                    for method in (verb, "*")
                    for caller in requests.get((method, address), ())
                }
                if not callers:
                    continue
                key = verb + " " + path
                file = source.relative_to(core).as_posix()
                if key in definitions:
                    key += f" [{file}:{handler.name}]"
                signatures[key] = ast.unparse(handler.args)
                definitions[key] = {
                    "file": file,
                    "line": decorator.lineno,
                    "sha256": hashlib.sha256(ast.dump(handler).encode()).hexdigest(),
                    "sugarSources": sorted(callers),
                }
                for (origin, name), target in sources.helpers(source, handler).items():
                    relative = origin.relative_to(core).as_posix()
                    helper = f"{key} -> {relative}::{name}"
                    signatures[helper] = ast.unparse(target.args)
                    definitions[helper] = {
                        "file": relative,
                        "line": target.lineno,
                        "sha256": hashlib.sha256(ast.dump(target).encode()).hexdigest(),
                        "sugarSources": sorted(callers),
                    }
                    if (
                        verb == "GET"
                        and "/object_info/{}" in addresses
                        and metadata_readers
                    ):
                        for field, statements in legacy_metadata_statements(
                            target, set(metadata_readers)
                        ).items():
                            symbol = f"{helper}.{field}"
                            signatures[symbol] = "legacy object_info field"
                            definitions[symbol] = {
                                "file": relative,
                                "line": statements[0].lineno,
                                "lines": [statement.lineno for statement in statements],
                                "sha256": hashlib.sha256(
                                    "\n".join(
                                        ast.dump(statement) for statement in statements
                                    ).encode()
                                ).hexdigest(),
                                "sugarSources": sorted(metadata_readers[field]),
                            }
    return signatures, definitions
