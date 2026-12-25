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
"""Name the producer of every deployed web file and check the deployed graph against Git.

``npm run build:check`` proves the deployed tree equals a fresh build. It does not record which
input produced each file, and it walks the filesystem, so an untracked module satisfies it while a
Git-based package would omit it. This census answers both from Git membership alone.
"""

from __future__ import annotations

import posixpath
import re
from collections import Counter
from collections.abc import Mapping
from pathlib import Path, PurePosixPath

from tools.compatibility.census_scope import Diagnostic, Membership, known_review

WEB = "Sugar/web/"
FRONTEND = "Sugar/frontend/"
STATIC = "Sugar/frontend/static/"
SCRIPT_KINDS = (".js", ".mjs")
MODULE_SPECIFIER = re.compile(
    r"""(?:\bfrom\s*|\bimport\s*\(\s*|\bimport\s+)(["'])(?P<spec>[^"'\n]+)\1"""
)
URL_LITERAL = re.compile(
    r"""new\s+URL\(\s*(["'])(?P<spec>[^"'\n]+)\1\s*,\s*import\.meta\.url"""
)
COMPUTED_URL = re.compile(
    r"""new\s+URL\(\s*`(?P<prefix>[^`$]*/)\$\{[^}]*\}(?P<suffix>[^`$]*)`\s*,\s*import\.meta\.url"""
)
# A dynamic import is an expression, so it follows an operator or keyword; ``async import(...)``
# and ``.import(...)`` are method definitions and calls.
COMPUTED_IMPORT = re.compile(
    r"""(?:\bawait|\breturn|=>|[=(,:?\[!&|])\s*import\(\s*(?![\s'"`])"""
)
PATH_LITERAL = re.compile(
    r"""(["'`])(?P<spec>[^"'`\n$]*/[^"'`\n$/]+\.[A-Za-z0-9]+)\1"""
)
COMMENT = re.compile(r"/\*.*?\*/|//[^\n]*", re.DOTALL)
COMMENT_OR_STRING = re.compile(
    r"""(?P<comment>/\*.*?\*/|//[^\n]*)|'(?:\\.|[^'\\\n])*'|"(?:\\.|[^"\\\n])*"|`(?:\\.|[^`\\])*`""",
    re.DOTALL,
)
TYPE_ONLY_STATEMENT = re.compile(
    r"^(?:import\s+type\b|export\s+(?:type|interface|declare)\b|(?:type|interface|declare)\b"
    r"|export\s*\{\s*\}\s*;?$)"
)
TYPE_CONTINUATION = frozenset("|&>,.?:=")


def _deployed_name(path: str) -> str:
    """Return the web-relative name of a deployed file."""
    return path.removeprefix(WEB)


def _producer(
    path: str, membership: Membership, derived: Mapping[str, Mapping[str, str]]
) -> tuple[str, str | None]:
    """Name the build step and authored input that produced one deployed file."""
    name = _deployed_name(path)
    suffix = PurePosixPath(name).suffix
    if path in derived:
        return derived[path]["producer"], derived[path]["source"]
    if suffix in SCRIPT_KINDS:
        source = FRONTEND + name.removesuffix(suffix) + ".ts"
        if source in membership.files:
            return ("deferred compile" if suffix == ".mjs" else "compile"), source
        if PurePosixPath(name).name.startswith("chunk-"):
            return "bundle chunk", None
        return "unknown", None
    candidates = (
        ("static copy", STATIC + name),
        (
            "third-party notice",
            "Sugar/" + name if name.startswith("third_party/") else "",
        ),
        (
            "shared icon",
            (
                "Sugar/integrations/contracts/ui/icons/"
                + name.removeprefix("icons/shared/")
                if name.startswith("icons/shared/")
                else ""
            ),
        ),
    )
    for producer, source in candidates:
        if source and source in membership.files:
            return producer, source
    return "unknown", None


def is_empty_module(text: str) -> bool:
    """Report whether an emitted module has no executable statement beyond ``export {}``."""
    return COMMENT.sub("", text).split() == ["export", "{};"]


def is_type_only_source(text: str) -> bool:
    """Report whether a TypeScript source only declares types and type-only imports."""
    body = COMMENT_OR_STRING.sub(
        lambda match: "" if match.group("comment") else "''", text
    )
    return all(
        TYPE_ONLY_STATEMENT.match(statement)
        for statement in _top_level_statements(body)
    )


def _top_level_statements(body: str) -> list[str]:
    """Split comment- and string-free TypeScript into its top-level statements.

    A statement ends at a top-level ``;`` or at a top-level ``}`` that closes its line, which
    is how a formatted interface, enum or function body ends, unless the next line continues
    the same type expression (a union, intersection or generic argument list).
    """
    statements: list[str] = []
    start = depth = 0
    for index, char in enumerate(body):
        if char in "{([":
            depth += 1
        elif char in "})]":
            depth -= 1
        closes_line = (
            char == "}"
            and body[index + 1 : index + 2] in ("\n", "\r", "")
            and body[index + 1 :].lstrip()[:1] not in TYPE_CONTINUATION
        )
        if depth == 0 and (char == ";" or closes_line):
            statements.append(body[start : index + 1].strip())
            start = index + 1
    statements.append(body[start:].strip())
    return [statement for statement in statements if statement]


def _tables(declarations: Mapping[str, object], name: str) -> list[dict[str, object]]:
    """Read one optional array of declaration tables."""
    raw = declarations.get(name, [])
    return (
        [entry for entry in raw if isinstance(entry, dict)]
        if isinstance(raw, list)
        else []
    )


def computed_imports(
    texts: Mapping[str, str], declarations: Mapping[str, object]
) -> tuple[dict[str, list[int]], list[Diagnostic]]:
    """Match every ``import(<expression>)`` in deployed scripts to a reviewed declaration.

    A computed import loads a module the static graph cannot name, so each site is reviewed once
    and a new or vanished site is reported.
    """
    declared = {
        str(entry["deployed"]): known_review(
            entry["review"], f"computed import {entry['deployed']}"
        )
        for entry in _tables(declarations, "computed_import")
    }
    sites: dict[str, list[int]] = {}
    for path, text in sorted(texts.items()):
        for match in COMPUTED_IMPORT.finditer(text):
            sites.setdefault(path, []).append(text.count("\n", 0, match.start()) + 1)
    problems = [
        Diagnostic(
            "undeclared computed import",
            f"{path}:{lines[0]}",
            "This module imports a module whose URL is computed at runtime. Declare it as "
            "[[computed_import]] with the check that reviews what it loads.",
            "host-access",
        )
        for path, lines in sites.items()
        if path not in declared
    ] + [
        Diagnostic(
            "missing computed import",
            path,
            "The declared computed import is no longer in this deployed module.",
            review,
        )
        for path, review in sorted(declared.items())
        if path not in sites
    ]
    return sites, problems


def asset_leads(texts: Mapping[str, str], assets: list[str]) -> dict[str, list[str]]:
    """Find where deployed scripts name an asset without a resolvable static URL.

    A computed URL (``new URL(`../icons/${name}.svg`, import.meta.url)``) leads to every asset
    in the folder it resolves to that has its suffix. A string literal ending in the asset's own
    folder and file name leads to that asset. Both are leads: the name is computed or resolved
    against a base the census does not evaluate, so neither proves a request.
    """
    by_folder: dict[str, list[str]] = {}
    by_tail: dict[str, list[str]] = {}
    for asset in assets:
        by_folder.setdefault(posixpath.dirname(asset), []).append(asset)
        by_tail.setdefault("/".join(asset.rsplit("/", 2)[-2:]), []).append(asset)
    leads: dict[str, list[str]] = {}
    for path, text in sorted(texts.items()):
        for match in COMPUTED_URL.finditer(text):
            folder = posixpath.normpath(
                posixpath.join(posixpath.dirname(path), match["prefix"])
            )
            site = f"{path}:{text.count(chr(10), 0, match.start()) + 1} computed URL"
            for asset in by_folder.get(folder, []):
                if asset.endswith(match["suffix"]):
                    leads.setdefault(asset, []).append(site)
        for match in PATH_LITERAL.finditer(text):
            line = text.count("\n", 0, match.start()) + 1
            for asset in by_tail.get("/".join(match["spec"].rsplit("/", 2)[-2:]), []):
                leads.setdefault(asset, []).append(f"{path}:{line} path literal")
    return leads


def deployed_census(
    root: Path, membership: Membership, declarations: Mapping[str, object]
) -> tuple[dict[str, object], list[Diagnostic]]:
    """Classify every deployed file by producer, resolve the deployed graph and asset use."""
    derived = {
        str(entry["deployed"]): {str(k): str(v) for k, v in entry.items()}
        for entry in _tables(declarations, "derived")
    }
    problems: list[Diagnostic] = []
    deployed = sorted(path for path in membership.files if path.startswith(WEB))
    files: dict[str, dict[str, object]] = {}
    importers: Counter[str] = Counter()
    url_consumers: dict[str, list[str]] = {}
    edges = Counter[str]()
    texts: dict[str, str] = {}
    for path in deployed:
        producer, source = _producer(path, membership, derived)
        record: dict[str, object] = {
            "producer": producer,
            "source": source,
            "sha256": membership.files[path],
            "blob": membership.blobs[path],
        }
        if producer == "unknown":
            problems.append(
                Diagnostic(
                    "unexpected deployed file",
                    path,
                    "No authored source, bundle or declared derivation produces this file.",
                    "shipped-form",
                )
            )
        if path.endswith(SCRIPT_KINDS):
            text = (root / path).read_text(encoding="utf-8")
            texts[path] = text
            if is_empty_module(text):
                typed = source is not None and is_type_only_source(
                    (root / source).read_text(encoding="utf-8-sig")
                )
                record["empty"] = "type-only emission" if typed else "empty output"
                if not typed:
                    problems.append(
                        Diagnostic(
                            "empty deployed module",
                            path,
                            "The module emits nothing, but its source is not type-only.",
                            "shipped-form",
                        )
                    )
            for pattern, kind in ((MODULE_SPECIFIER, "import"), (URL_LITERAL, "url")):
                for match in pattern.finditer(text):
                    specifier = match["spec"]
                    if not specifier.startswith("."):
                        edges[
                            f"{kind} {'absolute' if specifier.startswith('/') else 'bare'}"
                        ] += 1
                        continue
                    target = posixpath.normpath(
                        posixpath.join(posixpath.dirname(path), specifier)
                    )
                    line = text.count("\n", 0, match.start()) + 1
                    if target not in membership.files:
                        problems.append(
                            Diagnostic(
                                (
                                    "missing deployed module"
                                    if kind == "import"
                                    else "missing deployed asset"
                                ),
                                f"{path}:{line}",
                                f"{specifier} resolves to {target}, which Git does not "
                                "contain. A package built from Git would omit it.",
                                "shipped-form",
                            )
                        )
                        continue
                    edges[f"{kind} resolved"] += 1
                    if target in membership.untracked:
                        problems.append(
                            Diagnostic(
                                "untracked deployed target",
                                f"{path}:{line}",
                                f"{target} exists only in this worktree.",
                                "shipped-form",
                            )
                        )
                    if kind == "import":
                        importers[target] += 1
                    else:
                        url_consumers.setdefault(target, []).append(f"{path}:{line}")
        files[path] = record
    resources = {str(entry["deployed"]) for entry in _tables(declarations, "resource")}
    leads = asset_leads(texts, [p for p in files if not p.endswith(SCRIPT_KINDS)])
    for path, record in files.items():
        if record["producer"] == "bundle chunk" and importers[path] == 0:
            problems.append(
                Diagnostic(
                    "orphan bundle chunk",
                    path,
                    "No deployed module imports this shared chunk.",
                    "shipped-form",
                )
            )
        if not path.endswith(SCRIPT_KINDS):
            if path.startswith(WEB + "third_party/"):
                record["use"] = "distributable"
            elif path in url_consumers:
                record["use"] = "consumed"
                record["consumers"] = url_consumers[path]
            elif path in resources:
                record["use"] = "runtime resource"
            else:
                record["use"] = "pending"
                record["leads"] = leads.get(path, [])
                if not record["leads"]:
                    problems.append(
                        Diagnostic(
                            "unreferenced deployed asset",
                            path,
                            "No deployed script requests, computes or names this asset. "
                            "Remove it or record the consumer that loads it.",
                            "shipped-form",
                        )
                    )
    computed, computed_problems = computed_imports(texts, declarations)
    problems.extend(computed_problems)
    summary = {
        "producers": dict(Counter(str(r["producer"]) for r in files.values())),
        "assets": dict(Counter(str(r["use"]) for r in files.values() if "use" in r)),
        "unled": sorted(p for p, r in files.items() if r.get("leads") == []),
        "edges": dict(edges),
        "computed_imports": computed,
        "empty": sorted(p for p, r in files.items() if "empty" in r),
        "entries": sorted(
            p for p in files if p.endswith(SCRIPT_KINDS) and importers[p] == 0
        ),
    }
    return {"summary": summary, "files": files}, problems
