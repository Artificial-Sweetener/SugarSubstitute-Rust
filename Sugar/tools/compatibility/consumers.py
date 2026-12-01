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
from dataclasses import dataclass
from functools import cached_property
from pathlib import Path
import re
import tomllib

from tools.architecture.scanner import (
    python_imports,
    typescript_imports,
    visible_repository_paths,
)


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
    if re.search(rf"\b{re.escape(crate)}::", source):
        imports.add(f"{root}/lib")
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
    """Return imports between the supplied modules, including relative Python package imports."""
    sources = {
        p
        for p in paths
        if Path(p).suffix in {".ts", ".tsx", ".py", ".rs"} and (root / p).is_file()
    }
    families = {
        ".ts": "typescript",
        ".tsx": "typescript",
        ".py": "python",
        ".rs": "rust",
    }
    definitions: dict[tuple[str, str], set[str]] = defaultdict(set)
    for path in sources:
        definitions[families[Path(path).suffix], module_key(path)].add(path)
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
            for provider in definitions.get((families[Path(path).suffix], target), ()):
                consumers[provider].add(path)
    return consumers


def reachable_modules(
    path: str,
    edges: dict[str, set[str]],
    *,
    excluded_edges: frozenset[tuple[str, str]] = frozenset(),
) -> set[str]:
    """Follow resolved file paths in either import direction once through cycles and re-exports."""
    visited = {path}
    pending = [path]
    while pending:
        source = pending.pop()
        for target in edges.get(source, ()):
            if target not in visited and (source, target) not in excluded_edges:
                visited.add(target)
                pending.append(target)
    return visited - {path}


@dataclass(frozen=True)
class HostDependencies:
    """Resolve compatibility proof against the production sources in one checkout or staged snapshot."""

    root: Path
    scope: frozenset[str]
    owners: frozenset[str]
    file_loads: tuple[tuple[str, str], ...] = ()
    test_root: str = "tests"

    @cached_property
    def test_callers(self) -> dict[str, set[str]]:
        """Follow imports of area-owned support through other helpers into the actual proof modules."""
        files = visible_repository_paths(self.root)
        if files is None:
            files = frozenset(
                path.relative_to(self.root).as_posix()
                for path in (self.root / self.test_root).rglob("*")
                if path.is_file()
            )
        return direct_consumers(
            self.root, (path for path in files if path.startswith(self.test_root + "/"))
        )

    @cached_property
    def callers(self) -> dict[str, set[str]]:
        """Scan imports once for this snapshot's policy selection and release matrix."""
        graph = direct_consumers(self.root, self.scope)
        for caller, target in self.file_loads:
            if caller in self.scope and target in self.scope:
                graph.setdefault(target, set()).add(caller)
        return graph

    @cached_property
    def fixture_owners(self) -> dict[str, set[str]]:
        """Select an owner for changes anywhere in its caller chain or implementation dependencies."""
        providers: dict[str, set[str]] = defaultdict(set)
        for dependency, callers in self.callers.items():
            for caller in callers:
                providers[caller].add(dependency)
        obligations: dict[str, set[str]] = defaultdict(set)
        for owner in self.owners:
            affected = (
                {owner}
                | reachable_modules(owner, self.callers)
                | reachable_modules(owner, providers)
            )
            for source in affected:
                obligations[source].add(owner)
        return obligations
