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
"""Identify a host-access site by what it is and where it lives, not by its line number.

A site's identity joins its file, host dependency, enclosing declarations and the normalized
text of the access, numbered among identical accesses in the same declaration. Moving lines
or reformatting keeps the identity. Moving an access into another declaration, or changing the
expression that reaches the host, gives it a new identity even when per-file counts stay the
same.
"""

from __future__ import annotations

import ast
import hashlib
import re
from collections import defaultdict
from collections.abc import Callable, Iterable
from dataclasses import dataclass

from tools.compatibility.observation import Touch

SCRIPT_SUFFIXES = (".ts", ".tsx", ".js", ".mjs", ".cjs")
_PYTHON_SCOPES = (ast.FunctionDef, ast.AsyncFunctionDef, ast.ClassDef)
_STRING = re.compile(r"""(['"`])(?:\\.|(?!\1).)*\1""")
_WORD = re.compile(r"[\w$#.?@:\-]+")
_RUST_ITEM = re.compile(r"\b(fn|impl|mod|trait)\s+([^\s(<{]+)")
_TRAILING_COMMA = re.compile(r",(?=[)\]}])")


@dataclass(frozen=True, order=True, slots=True)
class SiteIdentity:
    """One located host-access site and the identity that survives line moves."""

    path: str
    dependency: str
    scope: str
    expression: str
    fingerprint: str
    line: int
    column: int


def normalized_expression(text: str) -> str:
    """Drop formatting so a reflow or trailing comma never changes a site's identity."""
    return _TRAILING_COMMA.sub("", "".join(text.split()))


def site_expression(lines: list[str], entry: Touch) -> str:
    """Return the accessed source span, or the token at the reported column when no span is known."""
    if not entry.line or entry.line > len(lines):
        return ""
    if entry.end_line and entry.end_line <= len(lines) and entry.column:
        span = lines[entry.line - 1 : entry.end_line]
        if len(span) == 1:
            text = span[0][entry.column - 1 : entry.end_column - 1]
        else:
            text = "\n".join(
                [
                    span[0][entry.column - 1 :],
                    *span[1:-1],
                    span[-1][: entry.end_column - 1],
                ]
            )
        return normalized_expression(text)
    line = lines[entry.line - 1]
    if entry.column:
        index = entry.column - 1
        for literal in _STRING.finditer(line):
            if literal.start() <= index < literal.end():
                return normalized_expression(literal[0])
        word = _WORD.match(line, index)
        if word:
            return normalized_expression(word[0])
    return normalized_expression(line)


def python_scope(tree: ast.Module, line: int) -> str:
    """Name the classes and functions whose bodies contain the line."""
    names: list[str] = []
    nodes: list[ast.AST] = list(tree.body)
    while nodes:
        node = nodes.pop(0)
        if isinstance(node, _PYTHON_SCOPES) and node.lineno <= line <= (
            node.end_lineno or node.lineno
        ):
            names.append(node.name)
            nodes = list(node.body)
        elif isinstance(node, ast.stmt) and not isinstance(node, _PYTHON_SCOPES):
            nodes.extend(
                child
                for child in ast.iter_child_nodes(node)
                if isinstance(child, ast.stmt)
            )
    return ".".join(names)


def braced_scope(text: str, offset: int, *, rust: bool) -> str:
    """Name the brace blocks around an offset: selectors in a stylesheet, items in Rust."""
    headers: list[str] = []
    start = 0
    for index, character in enumerate(text[:offset]):
        if character == "{":
            headers.append(" ".join(text[start:index].split()))
            start = index + 1
        elif character == "}":
            if headers:
                headers.pop()
            start = index + 1
        elif character == ";":
            start = index + 1
    if rust:
        return ".".join(
            f"{item[1]} {item[2]}"
            for header in headers
            if (item := _RUST_ITEM.search(header))
        )
    return " > ".join(headers)


def _offset(lines: list[str], entry: Touch) -> int:
    return sum(len(line) + 1 for line in lines[: entry.line - 1]) + max(
        entry.column - 1, 0
    )


def site_scope(path: str, source: str, lines: list[str], entry: Touch) -> str:
    """Return the declaration chain that encloses a site in its own language."""
    if path.endswith(SCRIPT_SUFFIXES):
        return entry.enclosing
    if path.endswith(".py"):
        return python_scope(ast.parse(source), entry.line)
    if path.endswith((".css", ".rs")):
        return braced_scope(source, _offset(lines, entry), rust=path.endswith(".rs"))
    return ""


def site_identities(
    entries: Iterable[Touch], source_text: Callable[[str], str]
) -> list[SiteIdentity]:
    """Identify each distinct located site, numbering identical accesses in one declaration."""
    located: dict[tuple[str, str, int, int], Touch] = {}
    for entry in entries:
        located.setdefault(
            (entry.path, f"{entry.kind} {entry.assumption}", entry.line, entry.column),
            entry,
        )
    sources: dict[str, tuple[str, list[str]]] = {}
    groups: dict[tuple[str, str, str, str], list[tuple[int, int]]] = defaultdict(list)
    for (path, dependency, line, column), entry in sorted(located.items()):
        if path not in sources:
            text = source_text(path)
            sources[path] = (text, text.splitlines())
        text, lines = sources[path]
        key = (
            path,
            dependency,
            site_scope(path, text, lines, entry),
            site_expression(lines, entry),
        )
        groups[key].append((line, column))
    identities = []
    for (path, dependency, scope, expression), locations in groups.items():
        for occurrence, (line, column) in enumerate(sorted(locations)):
            digest = hashlib.sha256(
                "\0".join(
                    (path, dependency, scope, expression, str(occurrence))
                ).encode("utf-8")
            ).hexdigest()[:16]
            identities.append(
                SiteIdentity(path, dependency, scope, expression, digest, line, column)
            )
    return sorted(
        identities,
        key=lambda site: (site.path, site.line, site.column, site.dependency),
    )
