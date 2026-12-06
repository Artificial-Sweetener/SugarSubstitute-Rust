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
"""Keep the reviewed record of the form every host adapter resolved to on each known host.

Only adapters contact ComfyUI outside its documented API, so two hosts can treat a scenario
differently only where an adapter it runs takes a different path. A complete Chromium run
measures, on one host, the path the suite took through every adapter and contract owner and the
modules each contract's scenarios ran. The register keeps each path beside the source digest it
was measured on, so selection reuses it only while that code is unchanged, and keeps every
module a contract ran on any recorded host.

Run ``python -m tools.compatibility.host_register --name v0.47.1 RUN [RUN ...]`` with the output
folders of one host's complete run (one per worker) to record or refresh that host; it records
the browser functions each contract ran there too (:mod:`tools.compatibility.function_coverage`).
"""

from __future__ import annotations

import argparse
import json
import re
import tomllib
from collections import defaultdict
from collections.abc import Iterable, Mapping, Sequence
from pathlib import Path
from typing import TypedDict

from tools.compatibility.contract_manifest import SUPPORT, LiveContract, load_contracts
from tools.compatibility.host_forms import DIGESTS_NAME, module_forms

REGISTER_NAME = "host-forms.json"
# A module the complete suite never ran on a host has a form too: absent.
UNREACHED = "unreached"
# Digests are compared, never trusted for integrity, so a short prefix keeps the register small.
DIGEST_LENGTH = 16


class OwnerForm(TypedDict):
    """The path a module took on one host and the source it was measured on."""

    source: str
    form: str


class RegisteredHost(TypedDict):
    """The release names a host identity was measured as, and its module forms.

    ``standalone`` marks a host serving a newer frontend than its core pins.
    """

    names: list[str]
    standalone: bool
    modules: dict[str, OwnerForm]


class HostRegister(TypedDict):
    """Recorded hosts and the modules each contract ran on any of them.

    ``reach`` stores each contract's modules as a hexadecimal bit set over ``modules``.
    """

    modules: list[str]
    reach: dict[str, str]
    hosts: dict[str, RegisteredHost]


class MeasuredHost(TypedDict):
    """One host's forms and the modules each contract's scenarios ran there."""

    key: str
    standalone: bool
    modules: dict[str, OwnerForm]
    reach: dict[str, set[str]]


def host_key(identity: Mapping[str, object]) -> str:
    """Name a host by the exact core commit and frontend it runs."""
    return f"{identity['core']}@{identity['frontend']}"


def pinned_frontend(checkout: Path) -> str:
    """The frontend version a ComfyUI checkout's requirements pin."""
    requirements = (checkout / "requirements.txt").read_text(encoding="utf-8")
    pin = re.search(r"(?m)^comfyui-frontend-package==(\S+)\s*$", requirements)
    if not pin:
        raise ValueError(f"{checkout} pins no comfyui-frontend-package")
    return pin[1]


def is_standalone(identity: Mapping[str, object]) -> bool:
    """Whether a host serves a frontend other than the one its core pins."""
    return identity["frontend"] != identity["core_frontend"]


def load_register(support: Path = SUPPORT) -> HostRegister:
    """Read the recorded host forms; a missing register knows no host."""
    path = support / REGISTER_NAME
    if not path.is_file():
        return {"modules": [], "reach": {}, "hosts": {}}
    register: HostRegister = json.loads(path.read_bytes())
    return register


def contract_reach(register: HostRegister) -> dict[str, frozenset[str]]:
    """Expand the stored bit sets into the modules each contract ran."""
    modules = register["modules"]
    reach: dict[str, frozenset[str]] = {}
    for contract, bits in register["reach"].items():
        value = int(bits, 16)
        reach[contract] = frozenset(
            module for index, module in enumerate(modules) if value >> index & 1
        )
    return reach


def recorded_modules(
    contracts: Iterable[LiveContract], support: Path = SUPPORT
) -> set[str]:
    """List the modules whose forms decide host selection: every adapter and contract owner."""
    with (support / "host-ownership.toml").open("rb") as source:
        adapters = {item["owner"] for item in tomllib.load(source)["interaction"]}
    return adapters | {owner for contract in contracts for owner in contract["owners"]}


def _mapping(value: object) -> dict[str, object]:
    if not isinstance(value, dict):
        raise ValueError("Malformed host run evidence")
    return value


def _read(run: Path, name: str) -> dict[str, object]:
    path = run / name
    if not path.is_file():
        raise ValueError(f"{run} has no {name}; record forms from a measured host run")
    return _mapping(json.loads(path.read_bytes()))


def _count(stats: Mapping[str, object], kind: str) -> int:
    value = stats.get(kind, 0)
    if not isinstance(value, int):
        raise ValueError(f"Malformed {kind} count in checks.json")
    return value


def run_samples(runs: Sequence[Path], scenarios: int) -> list[dict[str, object]]:
    """Read the coverage samples of one host's complete passing run, split across workers.

    Samples from a partial or failed run would understate the paths the host offers, so every
    listed scenario must have run and none may have failed.
    """
    ran = failed = 0
    samples: list[dict[str, object]] = []
    for run in runs:
        stats = _mapping(_read(run, "checks.json")["stats"])
        failed += _count(stats, "unexpected")
        ran += sum(_count(stats, kind) for kind in ("expected", "flaky", "skipped"))
        samples += [
            _mapping(json.loads(file.read_bytes()))
            for file in sorted((run / "source-coverage").glob("*.json"))
        ]
    if failed or ran != scenarios:
        raise ValueError(
            f"A host's forms need its complete passing run: {ran} of {scenarios} scenarios ran"
            f" and {failed} failed"
        )
    return samples


def measured_commit(runs: Sequence[Path]) -> str:
    """The SugarCubes commit whose shipped browser files a run measured.

    Uncommitted changes elsewhere leave those files as committed; a run with uncommitted
    browser files has no commit to name.
    """
    identity = _read(runs[0], "versions.json")
    status = identity.get("sugar_status")
    if not isinstance(status, str) or not isinstance(identity.get("sugar"), str):
        raise ValueError(f"{runs[0]} does not record the SugarCubes commit it measured")
    if any(line[3:].startswith("web/") for line in status.splitlines()):
        raise ValueError(f"{runs[0]} measured uncommitted SugarCubes browser files")
    return str(identity["sugar"])


def measured_host(
    runs: Sequence[Path],
    contracts: Sequence[LiveContract],
    modules: set[str],
    scenarios: int,
) -> MeasuredHost:
    """Combine one host's complete run, split across workers, into its module forms."""
    if not runs:
        raise ValueError("Name the output folders of the host's run")
    identities = [_read(run, "versions.json") for run in runs]
    keys = {host_key(identity) for identity in identities}
    if len(keys) != 1:
        raise ValueError(f"The runs come from different hosts: {sorted(keys)}")
    if "core_frontend" not in identities[0]:
        raise ValueError(f"{runs[0]} does not record the frontend its core pins")
    digests = [_read(run, DIGESTS_NAME) for run in runs]
    if any(other != digests[0] for other in digests[1:]):
        raise ValueError("The runs measured different SugarCubes sources")
    samples = run_samples(runs, scenarios)
    forms = module_forms(samples)
    reach: dict[str, set[str]] = defaultdict(set)
    for sample in samples:
        title = str(sample["scenario"])
        ran_here = {m for m, hits in _mapping(sample["observed"]).items() if hits}
        for contract in contracts:
            if contract["test"] in title:
                reach[contract["id"]].update(ran_here & modules)
    sources = digests[0]
    return {
        "key": keys.pop(),
        "standalone": is_standalone(identities[0]),
        "modules": {
            module: {
                "source": str(sources[module])[:DIGEST_LENGTH],
                "form": forms.get(module, UNREACHED)[:DIGEST_LENGTH],
            }
            for module in sorted(modules)
            if module in sources
        },
        "reach": dict(reach),
    }


def record_host(
    name: str,
    measured: MeasuredHost,
    register: HostRegister,
) -> HostRegister:
    """Return the register with one host recorded or refreshed."""
    hosts = dict(register["hosts"])
    key = measured["key"]
    names = set(hosts[key]["names"]) if key in hosts else set()
    hosts[key] = {
        "names": sorted(names | {name}),
        "standalone": measured["standalone"],
        "modules": measured["modules"],
    }
    reach = {
        contract: set(modules) for contract, modules in contract_reach(register).items()
    }
    for contract, ran in measured["reach"].items():
        reach.setdefault(contract, set()).update(ran)
    modules = sorted({m for ran in reach.values() for m in ran})
    position = {module: index for index, module in enumerate(modules)}
    return {
        "modules": modules,
        "reach": {
            contract: format(sum(1 << position[m] for m in ran), "x")
            for contract, ran in sorted(reach.items())
        },
        "hosts": dict(sorted(hosts.items())),
    }


def write_register(register: HostRegister, support: Path = SUPPORT) -> None:
    """Store the register in a stable order so a refresh only shows what changed."""
    (support / REGISTER_NAME).write_text(
        json.dumps(register, indent=1, sort_keys=True) + "\n",
        encoding="utf-8",
        newline="\n",
    )


def main() -> None:
    """Record a host from the output folders of its complete Chromium run."""
    from tools.compatibility.function_coverage import (
        load_coverage,
        measured_functions,
        record_coverage,
        shipped_modules,
        write_coverage,
    )
    from tools.compatibility.inventory import ROOT
    from tools.compatibility.scenario_index import listed_scenarios

    parser = argparse.ArgumentParser(description=__doc__)
    parser.add_argument("--name", required=True, help="Release name, such as v0.47.1")
    parser.add_argument("runs", nargs="+", type=Path)
    args = parser.parse_args()
    contracts = load_contracts(SUPPORT)
    scenarios = len(listed_scenarios(ROOT))
    measured = measured_host(
        args.runs, contracts, recorded_modules(contracts), scenarios
    )
    measured_ids, ran = measured_functions(run_samples(args.runs, scenarios), contracts)
    blobs = shipped_modules(measured_commit(args.runs), ROOT.parent)
    write_register(record_host(args.name, measured, load_register()))
    write_coverage(
        record_coverage(load_coverage(), measured["key"], measured_ids, ran, blobs)
    )
    print(f"Recorded {args.name} as {measured['key']}")


if __name__ == "__main__":
    main()
