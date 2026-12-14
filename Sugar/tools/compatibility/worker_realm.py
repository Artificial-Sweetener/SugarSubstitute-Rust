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
"""Hold every worker entry the pack starts to its declaration and to the page-realm gate.

ComfyUI imports each `.js` file the pack serves into its page, so a worker entry's top level runs
there as well as in its worker. The census declares each entry once as a `[[worker]]` with its
loader and script; the compiler collector reports every worker the source starts and anything an
entry runs on import besides `installInDedicatedWorker`.
"""

from __future__ import annotations

import posixpath
import tomllib
from collections.abc import Iterable, Sequence
from dataclasses import dataclass

from tools.compatibility.observation import Touch

CENSUS_FILE = "dependency-census.toml"
# The census names files from the repository root; the collector names them from the component.
_COMPONENT = "Sugar/"


@dataclass(frozen=True, order=True, slots=True)
class WorkerDeclaration:
    """One reviewed worker: the module that starts it and the entry it starts."""

    loader: str
    source: str


def declared_workers(census: str) -> tuple[WorkerDeclaration, ...]:
    """Read the census workers, refusing one whose script is not the entry it names."""
    declarations = []
    for raw in tomllib.loads(census).get("worker", []):
        loader = str(raw["loader"]).removeprefix(_COMPONENT)
        source = str(raw["source"]).removeprefix(_COMPONENT)
        script = posixpath.normpath(
            posixpath.join(posixpath.dirname(loader), str(raw["script"]))
        )
        if script.removesuffix(".js") != source.removesuffix(".ts"):
            raise ValueError(
                f"{CENSUS_FILE}: {loader} starts {raw['script']}, not {source}."
            )
        declarations.append(WorkerDeclaration(loader, source))
    return tuple(sorted(declarations))


def worker_findings(
    entries: Iterable[Touch], declared: Sequence[WorkerDeclaration]
) -> list[str]:
    """Explain every worker that is undeclared, stale, unresolvable or live in the page."""
    findings: list[str] = []
    started: set[WorkerDeclaration] = set()
    for entry in sorted(entries):
        if entry.kind == "worker entry":
            started.add(WorkerDeclaration(entry.path, entry.assumption))
            if WorkerDeclaration(entry.path, entry.assumption) not in declared:
                findings.append(
                    f"{entry.path}:{entry.line} starts worker entry {entry.assumption}, "
                    f"which {CENSUS_FILE} does not declare as a [[worker]]."
                )
        elif entry.kind == "unresolved worker entry":
            findings.append(
                f"{entry.path}:{entry.line} starts a worker from `{entry.assumption}`. "
                "Name its script with a literal module-relative URL so the entry is declared "
                "and gated."
            )
        elif entry.kind == "worker entry top level":
            findings.append(
                f"{entry.path}:{entry.line} worker entry runs `{entry.assumption}` on import, "
                "in every page that imports it. Install it through installInDedicatedWorker."
            )
        elif entry.kind == "worker entry ungated":
            findings.append(
                f"{entry.path}: worker entry does not install through "
                "installInDedicatedWorker, which keeps it inert in the page."
            )
    findings.extend(
        f"{declaration.loader}: declared worker entry {declaration.source} is no longer "
        f"started; remove its [[worker]] from {CENSUS_FILE}."
        for declaration in declared
        if declaration not in started
    )
    return findings
