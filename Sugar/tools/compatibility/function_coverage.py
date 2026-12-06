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
"""Record which contracts ran each browser function, and select by the functions a change edits.

A complete Chromium run records, per scenario, the functions V8 saw run in every SugarCubes
module, as UTF-16 ranges of the module's shipped ``web`` file. A module shipped as its own file
(not folded into a bundle) keeps those ranges here beside the Git blob they were measured on and
the hosts that measured them. A change to such a module that stays inside functions every
registered host recorded selects the contracts that ran those functions; any other change keeps
the import-chain rule. Coverage comes from Chromium alone, so Firefox keeps the import-chain rule.

Run ``python -m tools.compatibility.host_register`` to record a host; it records this coverage too.
"""

from __future__ import annotations

import json
import re
import subprocess
from collections import defaultdict
from collections.abc import Collection, Iterable, Mapping
from dataclasses import dataclass
from pathlib import Path
from typing import TypedDict

from tools.compatibility.contract_manifest import SUPPORT, LiveContract

COVERAGE_NAME = "host-coverage.json"
# esbuild names each module it folds into a bundle in a comment line before its statements.
BUNDLE_MARKER = re.compile(r"(?m)^// ((?:frontend|integrations)/\S+\.ts)\s*$")
HUNK = re.compile(r"^@@ -(\d+)(?:,(\d+))? \+\d+(?:,\d+)? @@")
SUGAR = "Sugar/"


class ModuleCoverage(TypedDict):
    """The functions that ran in one shipped module, on the hosts that measured this blob.

    ``functions`` maps a ``start-end`` UTF-16 range to an index into the register's ``sets``.
    """

    blob: str
    hosts: list[str]
    functions: dict[str, int]


class FunctionCoverage(TypedDict):
    """Contract sets, the contracts each host measured, and every shipped module's functions.

    Contract sets are hexadecimal bit sets over ``contracts``.
    """

    contracts: list[str]
    measured: dict[str, str]
    sets: list[str]
    modules: dict[str, ModuleCoverage]


@dataclass(frozen=True)
class ChangedCode:
    """The revisions a change compares; ``candidate`` None is the working tree."""

    base: str
    candidate: str | None
    repository: Path


def shipped_asset(module: str) -> str | None:
    """The ``web`` file a TypeScript module compiles to, relative to the component."""
    if module.startswith("frontend/") and module.endswith(".ts"):
        return f"web/{module[len('frontend/') : -len('.ts')]}.js"
    return None


def load_coverage(support: Path = SUPPORT) -> FunctionCoverage:
    """Read the recorded function coverage; a missing file records nothing."""
    path = support / COVERAGE_NAME
    if not path.is_file():
        return {"contracts": [], "measured": {}, "sets": [], "modules": {}}
    coverage: FunctionCoverage = json.loads(path.read_bytes())
    return coverage


def write_coverage(coverage: FunctionCoverage, support: Path = SUPPORT) -> None:
    """Store the coverage in a stable order so a refresh only shows what changed."""
    (support / COVERAGE_NAME).write_text(
        json.dumps(coverage, indent=1, sort_keys=True) + "\n",
        encoding="utf-8",
        newline="\n",
    )


def _git(repository: Path, *args: str) -> str:
    # Decoded without newline translation, so offsets match the bytes the browser loads.
    return subprocess.check_output(["git", *args], cwd=repository).decode("utf-8")


def shipped_modules(revision: str, repository: Path) -> dict[str, str]:
    """Map each module shipped as its own ``web`` file at a revision to that file's blob.

    A module named in a bundle, or whose own file is a bundle, is left out: V8 reports its
    functions at offsets inside the bundle, not inside its own file.
    """
    listing = _git(
        repository, "ls-tree", "-r", "--full-tree", revision, "--", SUGAR + "web"
    )
    blobs: dict[str, str] = {}
    for line in listing.splitlines():
        meta, _, path = line.partition("\t")
        relative = path.removeprefix(SUGAR)
        if relative.startswith("web/") and relative.endswith(".js"):
            blobs["frontend/" + relative[len("web/") : -len(".js")] + ".ts"] = (
                meta.split()[2]
            )
    marked = subprocess.run(
        [
            "git",
            "grep",
            "-I",
            "-E",
            r"^// (frontend|integrations)/",
            revision,
            "--",
            SUGAR + "web",
        ],
        cwd=repository,
        capture_output=True,
        encoding="utf-8",
        check=False,
    )
    if marked.returncode not in (0, 1):
        raise ValueError(
            f"Cannot list bundled modules at {revision}: {marked.stderr.strip()}"
        )
    for line in marked.stdout.splitlines():
        # git grep on a revision prints revision:path:text.
        _, path, text = line.split(":", 2)
        bundle = path.removeprefix(SUGAR)
        blobs.pop("frontend/" + bundle[len("web/") : -len(".js")] + ".ts", None)
        found = BUNDLE_MARKER.match(text)
        if found:
            blobs.pop(found[1], None)
    return blobs


def measured_functions(
    samples: Iterable[Mapping[str, object]], contracts: Collection[LiveContract]
) -> tuple[set[str], dict[str, dict[str, set[str]]]]:
    """Return the contracts a run measured and, per module and function, the contracts that ran it."""
    measured: set[str] = set()
    ran: dict[str, dict[str, set[str]]] = defaultdict(lambda: defaultdict(set))
    for sample in samples:
        title = str(sample["scenario"])
        ids = {c["id"] for c in contracts if c["test"] in title}
        # A scenario that never opens the page still measured its contract: it ran no function.
        measured |= ids
        if sample["runtime"] != "javascript-paths":
            continue
        observed = sample["observed"]
        if not isinstance(observed, dict):
            raise ValueError(f"Malformed coverage sample for {title}")
        for module, functions in observed.items():
            for key in functions:
                ran[module][key] |= ids
    return measured, ran


def _expand(
    coverage: FunctionCoverage,
) -> tuple[dict[str, set[str]], dict[str, dict[str, set[str]]]]:
    contracts = coverage["contracts"]

    def members(bits: str) -> set[str]:
        value = int(bits, 16)
        return {c for index, c in enumerate(contracts) if value >> index & 1}

    sets = [members(bits) for bits in coverage["sets"]]
    measured = {host: members(bits) for host, bits in coverage["measured"].items()}
    functions = {
        module: {key: set(sets[index]) for key, index in entry["functions"].items()}
        for module, entry in coverage["modules"].items()
    }
    return measured, functions


def record_coverage(
    coverage: FunctionCoverage,
    host: str,
    measured: set[str],
    ran: Mapping[str, Mapping[str, set[str]]],
    blobs: Mapping[str, str],
) -> FunctionCoverage:
    """Return the coverage with one host's complete run merged in.

    A module measured on the same blob gains this host and the contracts it saw run; a module
    whose blob changed keeps only this host's functions until the other hosts are measured again.
    """
    known, functions = _expand(coverage)
    known[host] = set(measured)
    entries = coverage["modules"]
    modules: dict[str, tuple[str, set[str], dict[str, set[str]]]] = {}
    for module, blob in blobs.items():
        previous = entries.get(module)
        here = {key: set(ids) for key, ids in ran.get(module, {}).items()}
        if previous is None or previous["blob"] != blob:
            modules[module] = (blob, {host}, here)
            continue
        merged = functions[module]
        for key, ids in here.items():
            merged.setdefault(key, set()).update(ids)
        modules[module] = (blob, set(previous["hosts"]) | {host}, merged)
    contracts = sorted({c for ids in known.values() for c in ids})
    position = {contract: index for index, contract in enumerate(contracts)}

    def bits(ids: Iterable[str]) -> str:
        return format(sum(1 << position[c] for c in ids if c in position), "x")

    sets: dict[str, int] = {}
    stored: dict[str, ModuleCoverage] = {}
    for module, (blob, hosts, ran_here) in sorted(modules.items()):
        indexed: dict[str, int] = {}
        for key, ids in sorted(ran_here.items()):
            encoded = bits(ids)
            indexed[key] = sets.setdefault(encoded, len(sets))
        stored[module] = {"blob": blob, "hosts": sorted(hosts), "functions": indexed}
    return {
        "contracts": contracts,
        "measured": {h: bits(ids) for h, ids in sorted(known.items())},
        "sets": list(sets),
        "modules": stored,
    }


def _utf16_line_starts(text: str) -> list[int]:
    starts = [0]
    offset = 0
    # Git counts lines by line feeds alone.
    for line in text.split("\n")[:-1]:
        offset += len(line.encode("utf-16-le")) // 2 + 1
        starts.append(offset)
    if not text.endswith("\n"):
        starts.append(len(text.encode("utf-16-le")) // 2)
    return starts


def changed_ranges(code: ChangedCode, asset: str) -> list[tuple[int, int]] | None:
    """The UTF-16 ranges of the base file a change rewrites; an insertion is an empty range.

    None means the file is not in the base revision.
    """
    path = SUGAR + asset
    try:
        base = _git(code.repository, "show", f"{code.base}:{path}")
    except subprocess.CalledProcessError:
        return None
    revisions = [code.base, code.candidate] if code.candidate else [code.base]
    diff = _git(
        code.repository,
        "diff",
        "-U0",
        "--no-color",
        "--no-ext-diff",
        *revisions,
        "--",
        path,
    )
    starts = _utf16_line_starts(base)
    ranges: list[tuple[int, int]] = []
    for line in diff.splitlines():
        hunk = HUNK.match(line)
        if not hunk:
            continue
        first, count = int(hunk[1]), int(hunk[2] if hunk[2] is not None else 1)
        if count == 0:
            # Git numbers an insertion by the line it follows.
            point = starts[min(first, len(starts) - 1)]
            ranges.append((point, point))
        else:
            ranges.append(
                (starts[first - 1], starts[min(first - 1 + count, len(starts) - 1)])
            )
    return ranges


def _innermost(functions: Mapping[str, set[str]], start: int, end: int) -> str | None:
    best: tuple[int, str] | None = None
    for key in functions:
        low, high = (int(part) for part in key.split("-"))
        inside = low < start < high if start == end else low <= start and end <= high
        if inside and (best is None or high - low < best[0]):
            best = (high - low, key)
    return None if best is None else best[1]


def covering_contracts(
    coverage: FunctionCoverage,
    module: str,
    code: ChangedCode,
    hosts: Collection[str],
    contracts: Collection[str],
) -> tuple[set[str], str] | None:
    """Return the contracts that ran every function a change edits in one module, and why.

    None keeps the import-chain rule: the module is not recorded on every registered host at its
    base blob, some current contract was never measured, the edit reaches the module's top level
    or a function no scenario ran, or the change does not rewrite the shipped file.
    """
    asset = shipped_asset(module)
    entry = coverage["modules"].get(module)
    if (
        asset is None
        or entry is None
        or not hosts
        or not set(hosts) <= set(entry["hosts"])
    ):
        return None
    # Expand only this module's sets: a change can touch most of the recorded modules at once.
    names = coverage["contracts"]

    def members(bits: str | None) -> set[str]:
        value = int(bits, 16) if bits else 0
        return {name for index, name in enumerate(names) if value >> index & 1}

    if any(
        not set(contracts) <= members(coverage["measured"].get(host)) for host in hosts
    ):
        return None
    try:
        # A module the base revision lacks is an expected answer, not an error to print.
        blob = _git(
            code.repository,
            "rev-parse",
            "--verify",
            "--quiet",
            f"{code.base}:{SUGAR}{asset}",
        ).strip()
    except subprocess.CalledProcessError:
        return None
    if blob != entry["blob"]:
        return None
    ranges = changed_ranges(code, asset)
    if not ranges:
        return None
    ran = {
        key: members(coverage["sets"][index])
        for key, index in entry["functions"].items()
    }
    whole = [key for key in ran if key.startswith("0-")]
    selected: set[str] = set()
    edited: set[str] = set()
    for start, end in ranges:
        key = _innermost(ran, start, end)
        if key is None or key in whole:
            return None
        edited.add(key)
        selected |= ran[key]
    return (
        selected & set(contracts),
        f"{len(edited)} edited browser function{'' if len(edited) == 1 else 's'},"
        " run by these contracts on the registered hosts",
    )
