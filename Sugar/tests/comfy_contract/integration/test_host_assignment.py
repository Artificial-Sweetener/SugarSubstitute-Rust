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
"""Prove which recorded hosts a selected contract runs on, and what each host run receives."""

from __future__ import annotations

import json
from pathlib import Path

import pytest

from tools.compatibility.contract_manifest import LiveContract
from tools.compatibility.host_assignment import assign_hosts
from tools.compatibility.host_register import (
    UNREACHED,
    HostRegister,
    MeasuredHost,
    RegisteredHost,
    contract_reach,
    host_key,
    load_register,
    measured_host,
    record_host,
)
from tools.compatibility.browser_plan import decode_share, encode_share
from tools.compatibility.impact import ROOT, SUPPORT_DIRECTORY, assess
from tools.compatibility import select_proof
from tools.compatibility.select_proof import (
    SelectionError,
    contracts_for_host,
    host_contracts,
)

CONTROL_IDENTITY = json.loads(
    (ROOT / SUPPORT_DIRECTORY / "control.json").read_text(encoding="utf-8")
)
CONTROL = "c0@1.47.11"
OLD = "c1@1.57.6"
NEW = "c2@1.59.6"
NEWEST = "c3@1.59.15"
MENU = "frontend/comfyui/ui/core/ComfyMenuParts.ts"
STORE = "frontend/comfyui/ui/surface/ComfyNodeStateStore.ts"
SOURCES = {MENU: "menu-v1", STORE: "store-v1"}


def host(
    menu: str, store: str, *, menu_source: str = "menu-v1", standalone: bool = False
) -> RegisteredHost:
    """A recorded host whose menu and store adapters took the given paths."""
    return {
        "names": ["release"],
        "standalone": standalone,
        "modules": {
            MENU: {"source": menu_source, "form": menu},
            STORE: {"source": "store-v1", "form": store},
        },
    }


def assign(
    register: dict[str, RegisteredHost],
    *,
    modules: tuple[str, ...] = (MENU, STORE),
    every_host: frozenset[str] = frozenset(),
) -> dict[str, list[str]]:
    """Assign one contract that runs the given modules."""
    return assign_hosts(
        ["menu-rows"],
        {"menu-rows": set(modules)},
        every_host,
        register,
        SOURCES,
        CONTROL,
    )


def test_a_host_runs_a_contract_only_for_an_adapter_path_no_chosen_host_covers() -> (
    None
):
    register = {
        CONTROL: host("legacy", "plain"),
        OLD: host("legacy", "plain"),
        NEW: host("modern", "plain"),
        NEWEST: host("modern", "plain"),
    }
    # The newest of the hosts that share a path proves it.
    assert assign(register) == {NEWEST: ["menu-rows"], NEW: [], OLD: []}


def test_every_distinct_combination_of_adapter_paths_runs_once() -> None:
    register = {
        CONTROL: host("legacy", "plain"),
        OLD: host("modern", "plain"),
        NEW: host("modern", "reactive"),
        NEWEST: host("modern", "reactive"),
    }
    assert assign(register) == {NEWEST: ["menu-rows"], NEW: [], OLD: ["menu-rows"]}


def test_a_changed_adapter_runs_its_contracts_on_every_host() -> None:
    register = {
        CONTROL: host("legacy", "plain"),
        OLD: host("legacy", "plain", menu_source="menu-v0"),
        NEW: host("legacy", "plain"),
    }
    assert assign(register) == {NEW: ["menu-rows"], OLD: ["menu-rows"]}


@pytest.mark.parametrize("look_or_environment", [False, True])
def test_a_standalone_frontend_runs_only_look_and_environment_contracts(
    look_or_environment: bool,
) -> None:
    register = {
        CONTROL: host("legacy", "plain"),
        NEW: host("modern", "plain"),
        NEWEST: host("modern", "plain", standalone=True),
    }
    every_host = frozenset({"menu-rows"} if look_or_environment else ())
    # The standalone host covers no path, so the newest pinned host proves the modern menu.
    assert assign(register, every_host=every_host) == {
        NEWEST: ["menu-rows"] if look_or_environment else [],
        NEW: ["menu-rows"],
    }


@pytest.mark.parametrize(
    "case",
    ["look or environment", "unmeasured control", "no measured module", "never run"],
)
def test_a_contract_without_a_comparable_path_runs_on_every_recorded_host(
    case: str,
) -> None:
    register = {CONTROL: host("legacy", "plain"), OLD: host("legacy", "plain")}
    every_host: frozenset[str] = frozenset()
    modules: tuple[str, ...] = (MENU, STORE)
    if case == "look or environment":
        every_host = frozenset({"menu-rows"})
    elif case == "unmeasured control":
        del register[CONTROL]
    elif case == "no measured module":
        modules = ("tools/compatibility/references.py",)
    else:
        register = {
            CONTROL: host(UNREACHED, "plain"),
            OLD: host(UNREACHED, "plain"),
        }
    assert assign(register, modules=modules, every_host=every_host) == {
        OLD: ["menu-rows"]
    }


def write_run(
    run: Path,
    *,
    core: str = "c1",
    core_frontend: str = "1.57.6",
    failed: int = 0,
    passed: int = 2,
    menu: list[str] | None = None,
) -> Path:
    """Write the evidence a measured host run leaves behind."""
    coverage = run / "source-coverage"
    coverage.mkdir(parents=True)
    (run / "versions.json").write_text(
        json.dumps(
            {"core": core, "frontend": "1.57.6", "core_frontend": core_frontend}
        ),
        encoding="utf-8",
    )
    (run / "source-digests.json").write_text(
        json.dumps({MENU: "a" * 64, STORE: "b" * 64}), encoding="utf-8"
    )
    (run / "checks.json").write_text(
        json.dumps({"stats": {"expected": passed, "unexpected": failed}}),
        encoding="utf-8",
    )
    for index, title in enumerate(("menu rows paint", "store keeps state")):
        observed = {MENU: {"0-90": menu or []}} if index == 0 else {STORE: {"0-9": []}}
        (coverage / f"{run.name}-{index}.json").write_text(
            json.dumps(
                {
                    "scenario": f"{run.name} {title}",
                    "browser": "chromium",
                    "runtime": "javascript-paths",
                    "observed": observed,
                }
            ),
            encoding="utf-8",
        )
    return run


CONTRACTS: list[LiveContract] = [
    {
        "id": "menu",
        "evidence": {"kind": "assertion"},
        "test": "menu rows paint",
        "owners": [MENU],
        "assumption": "",
        "repair": "",
    },
    {
        "id": "store",
        "evidence": {"kind": "assertion"},
        "test": "store keeps state",
        "owners": [STORE],
        "assumption": "",
        "repair": "",
    },
]


def measure(*runs: Path, scenarios: int) -> MeasuredHost:
    """Measure the runs as one host, recording the menu and store adapters."""
    return measured_host(list(runs), CONTRACTS, {MENU, STORE}, scenarios)


def test_a_host_record_combines_its_workers_and_keeps_what_each_contract_ran(
    tmp_path: Path,
) -> None:
    measured = measure(
        write_run(tmp_path / "one"), write_run(tmp_path / "two"), scenarios=4
    )
    assert measured["key"] == "c1@1.57.6"
    assert not measured["standalone"]
    assert measured["modules"][MENU]["source"] == "a" * 16
    assert measured["reach"] == {"menu": {MENU}, "store": {STORE}}
    empty: HostRegister = {"modules": [], "reach": {}, "hosts": {}}
    register = record_host("v0.44.0", measured, empty)
    again = record_host("v0.44.1", measured, register)
    assert again["hosts"]["c1@1.57.6"]["names"] == ["v0.44.0", "v0.44.1"]
    assert contract_reach(again) == {"menu": {MENU}, "store": {STORE}}
    newer = measure(write_run(tmp_path / "three", core_frontend="1.57.5"), scenarios=2)
    assert record_host("standalone", newer, empty)["hosts"]["c1@1.57.6"]["standalone"]


@pytest.mark.parametrize("fault", ["failed", "partial", "two hosts", "no pin"])
def test_a_host_record_needs_one_hosts_complete_passing_run(
    tmp_path: Path, fault: str
) -> None:
    runs = [write_run(tmp_path / "one", failed=int(fault == "failed"))]
    if fault == "two hosts":
        runs.append(write_run(tmp_path / "two", core="c2"))
    if fault == "no pin":
        versions = runs[0] / "versions.json"
        versions.write_text(
            json.dumps({"core": "c1", "frontend": "1.57.6"}), encoding="utf-8"
        )
    with pytest.raises(ValueError):
        measure(*runs, scenarios=3 if fault == "partial" else 2 * len(runs))


SELECTION: dict[str, object] = {
    "host_proof": "required",
    "browsers": ["chromium"],
    "selected_contracts": {"menu": "menu rows paint", "store": "store keeps state"},
    "hosts": {OLD: ["menu"], NEW: []},
}


def test_a_host_run_takes_its_own_share_of_the_selection() -> None:
    assert contracts_for_host(SELECTION, OLD, False) == {"menu": "menu rows paint"}
    # A host the register does not know has no measured form: it runs everything selected,
    # whether its frontend is the one its core pins or a newer standalone one.
    assert (
        contracts_for_host(SELECTION, NEWEST, False) == SELECTION["selected_contracts"]
    )
    full = {**SELECTION, "selected_contracts": None}
    assert contracts_for_host(full, OLD, False) is None
    assert contracts_for_host(full, NEWEST, False) is None


def test_a_recorded_standalone_frontend_runs_only_look_and_environment_contracts() -> (
    None
):
    """Its record assigns it that share; the selection applies no second standalone rule."""
    register = {
        CONTROL: host("legacy", "plain"),
        NEWEST: host("modern", "plain", standalone=True),
    }
    assigned = assign_hosts(
        ["menu", "store"],
        {"menu": {MENU}, "store": {STORE}},
        {"store"},
        register,
        SOURCES,
        CONTROL,
    )
    assert assigned == {NEWEST: ["store"]}
    record = {**SELECTION, "hosts": assigned}
    assert contracts_for_host(record, NEWEST, False) == {"store": "store keeps state"}
    assert (
        contracts_for_host(record, "unrecorded@9.9.9", False)
        == SELECTION["selected_contracts"]
    )


@pytest.mark.parametrize(
    "record, key, firefox",
    [
        (SELECTION, NEW, False),
        (SELECTION, OLD, True),
        ({**SELECTION, "host_proof": "none"}, OLD, False),
        ({**SELECTION, "host_proof": "none"}, NEWEST, False),
    ],
)
def test_a_host_refuses_a_selection_that_gives_it_nothing_to_run(
    record: dict[str, object], key: str, firefox: bool
) -> None:
    """An empty selection hands no host a scenario, so no host run can stand as its proof."""
    with pytest.raises(SelectionError):
        contracts_for_host(record, key, firefox)


def test_a_change_across_proof_areas_still_chooses_hosts_by_adapter_paths() -> None:
    impact = assess(("Sugar/frontend/comfyui/ui/core/ComfyTooltipParts.ts",))
    assert not impact.area_local and not impact.complete
    assigned = host_contracts(impact)
    recorded = load_register()["hosts"]
    assert set(assigned) == set(recorded) - {host_key(CONTROL_IDENTITY)}
    # The tooltip adapter changed, so every contract that runs it is proven on every host.
    tooltip_users = {
        contract
        for contract, modules in contract_reach(load_register()).items()
        if "frontend/comfyui/ui/core/ComfyTooltipParts.ts" in modules
    }
    for key, ids in assigned.items():
        if not recorded[key]["standalone"]:
            assert tooltip_users & set(impact.contracts) <= set(ids)


def test_a_hosts_share_survives_its_stored_bit_set() -> None:
    selected = ["menu", "store", "tooltip", "frame"]
    share = encode_share(selected, ["tooltip", "menu"])
    assert decode_share(selected, share) == {"menu", "tooltip"}
    assert decode_share(selected, encode_share(selected, [])) == set()


def test_the_stored_selection_creates_its_folder(
    tmp_path: Path, monkeypatch: pytest.MonkeyPatch
) -> None:
    """CI stores the selection under a runner folder nothing has created yet."""
    record: dict[str, object] = {"host_proof": "none", "selected_contracts": None}
    monkeypatch.setattr(
        select_proof, "selection_record", lambda base, candidate: (record, "none")
    )
    output = tmp_path / "selection" / "selection.json"
    monkeypatch.setattr(
        "sys.argv",
        ["select_proof", "--base", "a", "--candidate", "b", "--output", str(output)],
    )
    select_proof.main()
    assert json.loads(output.read_text(encoding="utf-8")) == record
