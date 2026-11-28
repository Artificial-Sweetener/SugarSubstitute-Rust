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
"""Trace direct production imports to host interface owners and their downstream proof areas."""

from __future__ import annotations

from collections import defaultdict
from collections.abc import Iterable
from pathlib import Path
import re
import tomllib

from tools.architecture.scanner import python_imports, typescript_imports


def module_key(path: str) -> str:
    """Normalize a package initializer or an authored module to its import identity."""
    key = Path(path).with_suffix("").as_posix().removesuffix("/__init__")
    return key.removesuffix("/mod") if path.endswith(".rs") else key


def rust_module_imports(path: str, source: str, crate: str) -> set[str]:
    """Resolve native module declarations and crate, self and sibling paths in the companion."""
    base, relative = path.rsplit("/src/", 1)
    root = f"{base}/src"
    directory = Path(relative).parent.as_posix()
    local = root if directory == "." else f"{root}/{directory}"
    module = local if Path(path).stem in {"main", "lib", "mod"} else module_key(path)
    imports = {
        f"{module}/{name}"
        for name in re.findall(
            r"(?m)^\s*(?:pub(?:\([^)]*\))?\s+)?mod\s+(\w+)\s*;", source
        )
    }
    prefixes = {
        "crate": root,
        crate: root,
        "self": module,
        "super": module.rsplit("/", 1)[0],
    }
    for prefix, target in prefixes.items():
        for match in re.finditer(
            rf"\b{re.escape(prefix)}::(\w+|\{{[^{{}}]*\}})", source
        ):
            branch = match[1]
            names = (
                re.findall(r"(?:^|,)\s*(\w+)", branch[1:-1])
                if branch.startswith("{")
                else [branch]
            )
            imports.update(f"{target}/{name}" for name in names)
    return imports


def direct_consumers(root: Path, paths: Iterable[str]) -> dict[str, set[str]]:
    """Return the production files importing a module, including relative Python package imports."""
    sources = {
        p
        for p in paths
        if Path(p).suffix in {".ts", ".tsx", ".py", ".rs"} and (root / p).is_file()
    }
    modules = frozenset(
        module_key(p).replace("/", ".") for p in sources if p.endswith(".py")
    )
    consumers: dict[str, set[str]] = defaultdict(set)
    crates = {}
    for package in {
        p.rsplit("/src/", 1)[0] for p in sources if p.endswith(".rs") and "/src/" in p
    }:
        manifest = root / package / "Cargo.toml"
        if manifest.is_file():
            definition = tomllib.loads(manifest.read_text(encoding="utf-8"))
            crates[package] = definition.get("lib", {}).get("name") or definition[
                "package"
            ]["name"].replace("-", "_")
    for path in sorted(sources):
        source = (root / path).read_text(encoding="utf-8-sig")
        if path.endswith(".py"):
            imports = {
                name.replace(".", "/")
                for name in python_imports(path, source, modules=modules)
            }
        elif path.endswith(".rs"):
            crate = crates.get(path.rsplit("/src/", 1)[0])
            imports = rust_module_imports(path, source, crate) if crate else set()
        else:
            imports = set(typescript_imports(path, source))
        for target in imports:
            consumers[target].add(path)
    return consumers


def downstream_consumers(
    path: str,
    imported_by: dict[str, set[str]],
    *,
    activation_edges: frozenset[tuple[str, str]] = frozenset(),
) -> set[str]:
    """Follow reverse imports through re-exports and cycles to the affected production files."""
    origin = module_key(path)
    pending = [origin]
    visited = {origin}
    callers: set[str] = set()
    while pending:
        target = pending.pop()
        for caller in imported_by.get(target, ()):
            key = module_key(caller)
            if (target, caller) in activation_edges or key in visited:
                continue
            callers.add(caller)
            visited.add(key)
            pending.append(key)
    return callers
