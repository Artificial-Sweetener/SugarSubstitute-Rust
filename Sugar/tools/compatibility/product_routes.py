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
"""Hold the pack's own HTTP routes to their reviewed record, in source as well as on a host.

`registered-route-handlers.json` records each route the backend registers with the handler that
serves it. The installed-host scenario compares that record with a live router; this check
compares it with the registrations in source, so a new, renamed or re-methoded route fails
before any host runs, and every product address the frontend or a native client names must be
one the backend registers. Product routes are the pack's own surface, kept apart from the private
Comfy routes the owner policy reviews.
"""

from __future__ import annotations

import ast
import re
from collections import Counter
from collections.abc import Iterable, Mapping
from dataclasses import dataclass
from pathlib import Path

from tools.compatibility.observation import Touch

ROUTE_FILE = "registered-route-handlers.json"
_METHODS = {"get", "post", "put", "patch", "delete", "head"}
_METHODS_UPPER = {method.upper() for method in _METHODS}
# The backend's accessor for ComfyUI's route table.
_ACCESSOR = "required_route_decorators"
_PARAMETER = re.compile(r"\{(\w+)(?::(?:[^{}]|\{[^{}]*\})*)?\}")


@dataclass(frozen=True, order=True, slots=True)
class RouteRegistration:
    """One `routes.<method>(path)` call in the backend, by route and location."""

    route: str
    path: str
    line: int


def route_template(path: str) -> str:
    """Name each capture by its parameter alone, as the reviewed record does."""
    return _PARAMETER.sub(r"{\1}", path)


def _assignments(scope: ast.AST) -> dict[str, ast.expr]:
    found: dict[str, ast.expr] = {}
    for node in ast.walk(scope):
        if isinstance(node, ast.Assign):
            for target in node.targets:
                if isinstance(target, ast.Name):
                    found[target.id] = node.value
    return found


def _text(
    node: ast.expr, scopes: tuple[Mapping[str, ast.expr], ...], depth: int = 0
) -> str | None:
    """Evaluate a path built from string literals and the names they are assigned to."""
    if depth > 8:
        return None
    if isinstance(node, ast.Constant) and isinstance(node.value, str):
        return node.value
    if isinstance(node, ast.BinOp) and isinstance(node.op, ast.Add):
        left = _text(node.left, scopes, depth + 1)
        right = _text(node.right, scopes, depth + 1)
        return None if left is None or right is None else left + right
    if isinstance(node, ast.Name):
        for scope in scopes:
            if node.id in scope:
                return _text(scope[node.id], scopes, depth + 1)
    return None


def _registered(call: ast.Call) -> str | None:
    """Name the method a call registers on the pack's route table, reached directly or by accessor."""
    function = call.func
    if not isinstance(function, ast.Attribute) or function.attr not in _METHODS:
        return None
    receiver = function.value
    if isinstance(receiver, ast.Call):
        receiver = receiver.func
        table = isinstance(receiver, ast.Name) and receiver.id == _ACCESSOR
    else:
        table = (isinstance(receiver, ast.Name) and receiver.id == "routes") or (
            isinstance(receiver, ast.Attribute) and receiver.attr == "routes"
        )
    return function.attr.upper() if table and len(call.args) == 1 else None


def scan_registrations(
    root: Path, package: str = "sugarcubes"
) -> tuple[list[RouteRegistration], list[str]]:
    """Read every route the backend registers, and name each one whose path is not static."""
    found: list[RouteRegistration] = []
    problems: list[str] = []
    for file in sorted((root / package).rglob("*.py")):
        relative = file.relative_to(root).as_posix()
        tree = ast.parse(file.read_text(encoding="utf-8"), relative)
        module = _assignments(tree)
        functions = [
            node
            for node in ast.walk(tree)
            if isinstance(node, (ast.FunctionDef, ast.AsyncFunctionDef))
        ]
        for node in ast.walk(tree):
            if not isinstance(node, ast.Call) or (method := _registered(node)) is None:
                continue
            enclosing = [
                f
                for f in functions
                if f.lineno <= node.lineno <= (f.end_lineno or f.lineno)
            ]
            scopes = tuple(_assignments(f) for f in reversed(enclosing)) + (module,)
            path = _text(node.args[0], scopes)
            if path is None:
                problems.append(
                    f"{relative}:{node.lineno} registers a {method} route whose path is "
                    "not built from literals; name it with string constants."
                )
                continue
            found.append(
                RouteRegistration(
                    f"{method} {route_template(path)}", relative, node.lineno
                )
            )
    return found, problems


def _caller_path(address: str) -> str:
    return re.split(r"[?#]", address, maxsplit=1)[0]


def _matches(template: str, path: str, *, prefix: bool = False) -> bool:
    """Match an address to a route template; a prefix may stop at any whole segment."""
    wanted = path.rstrip("/").split("/") if prefix else path.split("/")
    offered = template.split("/")
    if len(wanted) > len(offered) or (not prefix and len(wanted) != len(offered)):
        return False
    return all(
        part == given or (part.startswith("{") and bool(given)) or given == "{}"
        for part, given in zip(offered, wanted)
    )


def route_findings(
    registrations: Iterable[RouteRegistration],
    recorded: Iterable[str],
    entries: Iterable[Touch],
) -> list[str]:
    """Compare source registrations with the record both ways, then check every caller."""
    registered = list(registrations)
    record = set(recorded)
    findings = [
        f"{registration.path}:{registration.line} registers {registration.route}, which "
        f"{ROUTE_FILE} does not record; review it there with its handler."
        for registration in registered
        if registration.route not in record
    ]
    counts = Counter(registration.route for registration in registered)
    findings.extend(
        f"{route} is registered {count} times."
        for route, count in counts.items()
        if count > 1
    )
    findings.extend(
        f"{ROUTE_FILE} records {route}, which the backend does not register."
        for route in sorted(record - counts.keys())
    )
    routes = sorted(counts)
    for entry in entries:
        if entry.kind == "extension request path":
            method, _, address = entry.assumption.partition(" ")
            accepted = {method, "GET"} if method == "HEAD" else {method}
            if method == "*":
                accepted = set(_METHODS_UPPER)
            if not any(
                route.partition(" ")[0] in accepted
                and _matches(route.partition(" ")[2], _caller_path(address))
                for route in routes
            ):
                findings.append(
                    f"{entry.path}:{entry.line} requests {method} {_caller_path(address)}, "
                    "which the backend does not register."
                )
        elif entry.kind in {"product route reference", "extension wire route"}:
            path = _caller_path(entry.assumption)
            if not any(
                _matches(route.partition(" ")[2], path, prefix=True) for route in routes
            ):
                findings.append(
                    f"{entry.path}:{entry.line} names {path}, which the backend does not "
                    "register."
                )
    return findings
