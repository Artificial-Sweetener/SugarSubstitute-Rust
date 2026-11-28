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

from tools.architecture.scanner import python_imports, typescript_imports


def module_key(path: str) -> str:
    """Normalize a package initializer or an authored module to its import identity."""
    return Path(path).with_suffix("").as_posix().removesuffix("/__init__")


def direct_consumers(root: Path, paths: Iterable[str]) -> dict[str, set[str]]:
    """Return the production files importing a module, including relative Python package imports."""
    sources = {
        p
        for p in paths
        if Path(p).suffix in {".ts", ".tsx", ".py"} and (root / p).is_file()
    }
    modules = frozenset(
        module_key(p).replace("/", ".") for p in sources if p.endswith(".py")
    )
    consumers: dict[str, set[str]] = defaultdict(set)
    for path in sorted(sources):
        source = (root / path).read_text(encoding="utf-8-sig")
        if path.endswith(".py"):
            imports = {
                name.replace(".", "/")
                for name in python_imports(path, source, modules=modules)
            }
        else:
            imports = set(typescript_imports(path, source))
        for target in imports:
            consumers[target].add(path)
    return consumers
