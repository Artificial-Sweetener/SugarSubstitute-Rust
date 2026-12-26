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
"""Prove a changed register obligation selects the contracts it names, or every contract."""

from __future__ import annotations

import subprocess
from pathlib import Path

import pytest

from tools.compatibility import impact as impact_module
from tools.compatibility.contract_manifest import LiveContract
from tools.compatibility.function_coverage import ChangedCode
from tools.compatibility.impact import ROOT, assess
from tools.compatibility.register_change import (
    RegisterChange,
    changed_capabilities,
    changed_contracts,
    changed_interactions,
    obligations,
)

SUPPORT = "tests/comfy_contract/support/"
MENU_OWNER = "frontend/menu/ComfyMenu.ts"
STORE_OWNER = "frontend/store/ComfyStore.ts"
CONTRACTS: list[LiveContract] = [
    LiveContract(
        evidence={"kind": "assertion"},
        id="menu-rows",
        test="menu rows paint",
        owners=[MENU_OWNER],
        assumption="",
        repair="",
    ),
    LiveContract(
        evidence={"kind": "assertion"},
        id="menu-keys",
        test="menu keys move",
        owners=[MENU_OWNER],
        assumption="",
        repair="",
    ),
    LiveContract(
        evidence={"kind": "assertion"},
        id="store-state",
        test="store keeps state",
        owners=[STORE_OWNER],
        assumption="",
        repair="",
    ),
]

CONTRACT_REGISTER = """
[[contract]]
id = "menu-rows"
test = "menu rows paint"
owners = ["frontend/menu/ComfyMenu.ts"]
assumption = "The host paints one row per entry."
repair = "Read the row element again."

[[contract]]
id = "store-state"
test = "store keeps state"
owners = ["frontend/store/ComfyStore.ts"]
assumption = "The host keeps node state."
repair = "Find the new store."
"""

CAPABILITIES = """
[[capability]]
id = "menu.rows"
interaction = "menu rows"
operation = "observe"
consumers = ["frontend/features/Finder.ts"]
[capability.outcomes]
required = ["menu-rows"]

[[capability]]
id = "store.state"
interaction = "node state store"
operation = "observe"
unproven = { reason = "No contract reads the store.", owner = "SugarCubes graph", review_by = 2027-03-31 }
[capability.outcomes]
required = []

[[capability]]
id = "clipboard.write"
interaction = "clipboard write"
operation = "invoke"
unproven = { reason = "No scenario writes the clipboard.", owner = "SugarCubes graph", review_by = 2027-03-31 }
[capability.outcomes]
required = []
"""

OWNERSHIP = """
protected_kinds = ["host private member"]

[[interaction]]
name = "menu rows"
owner = "frontend/menu/ComfyMenu.ts"
dependencies = ["host DOM .p-menu-item"]
behavior = "Rows paint one entry each."
fixtures = ["tests/menu/unit/rows.test.ts::paints"]

[[interaction]]
name = "node state store"
owner = "frontend/store/ComfyStore.ts"
dependencies = ["host store nodeState"]
behavior = "State survives a reload."
fixtures = ["tests/store/unit/state.test.ts::survives"]

[[interaction]]
name = "clipboard write"
owner = "frontend/clipboard/ComfyClipboard.ts"
dependencies = ["host clipboard"]
behavior = "Writes text."
fixtures = ["tests/clipboard/unit/write.test.ts::writes"]
"""


def test_only_a_contracts_explanation_changing_selects_nothing() -> None:
    reworded = CONTRACT_REGISTER.replace("one row per entry", "a row for each entry")
    commented = "# The menu contracts.\n" + reworded.replace(
        "Find the new store.", "Locate the store the host now exposes."
    )
    assert changed_contracts(CONTRACT_REGISTER, commented).contracts == frozenset()


@pytest.mark.parametrize(
    "old, new",
    [
        ('test = "menu rows paint"', 'test = "menu rows repaint"'),
        ('owners = ["frontend/menu/ComfyMenu.ts"]', 'owners = ["frontend/menu/M.ts"]'),
        (
            'repair = "Read the row element again."',
            'repair = "Read the row element again."\nenvironment = true',
        ),
        (
            'repair = "Read the row element again."',
            'repair = "Read the row element again."\n'
            '[contract.conditions.language]\nsteps = [{ locale = "es" }]',
        ),
    ],
)
def test_a_changed_scenario_owner_or_required_evidence_selects_its_contract(
    old: str, new: str
) -> None:
    change = changed_contracts(CONTRACT_REGISTER, CONTRACT_REGISTER.replace(old, new))
    assert change.contracts == frozenset({"menu-rows"})


def test_a_new_contract_selects_itself_and_a_removed_one_runs_everything() -> None:
    added = CONTRACT_REGISTER + (
        '\n[[contract]]\nid = "menu-keys"\ntest = "menu keys move"\n'
        'owners = ["frontend/menu/ComfyMenu.ts"]\nassumption = ""\nrepair = ""\n'
    )
    assert changed_contracts(CONTRACT_REGISTER, added).contracts == frozenset(
        {"menu-keys"}
    )
    removed = changed_contracts(added, CONTRACT_REGISTER)
    assert removed.contracts is None and "menu-keys" in removed.reason
    renamed = changed_contracts(
        CONTRACT_REGISTER, CONTRACT_REGISTER.replace('"store-state"', '"store-kept"')
    )
    assert renamed.contracts is None


def test_a_new_consumer_selects_the_contracts_that_prove_its_capability() -> None:
    wider = CAPABILITIES.replace(
        '["frontend/features/Finder.ts"]',
        '["frontend/features/Finder.ts", "frontend/features/Palette.ts"]',
    )
    change = changed_capabilities(CAPABILITIES, wider, OWNERSHIP, CONTRACTS)
    # The contract it requires and every contract of the adapter that owns its interaction.
    assert change.contracts == frozenset({"menu-rows", "menu-keys"})


def test_a_capability_whose_proof_is_owed_selects_its_owners_contracts() -> None:
    changed = CAPABILITIES.replace(
        "No contract reads the store.", "No contract reads the store's state."
    )
    change = changed_capabilities(CAPABILITIES, changed, OWNERSHIP, CONTRACTS)
    assert change.contracts == frozenset({"store-state"})


def test_a_changed_capability_no_contract_proves_runs_everything() -> None:
    changed = CAPABILITIES.replace('operation = "invoke"', 'operation = "mutate"')
    change = changed_capabilities(CAPABILITIES, changed, OWNERSHIP, CONTRACTS)
    assert change.contracts is None and "clipboard.write" in change.reason
    dangling = CAPABILITIES.replace('["menu-rows"]', '["menu-rows", "menu-gone"]')
    unknown = changed_capabilities(CAPABILITIES, dangling, OWNERSHIP, CONTRACTS)
    assert unknown.contracts is None and "menu-gone" in unknown.reason


def test_a_removed_capability_selects_what_proved_it() -> None:
    start = CAPABILITIES.index('[[capability]]\nid = "store.state"')
    end = CAPABILITIES.index('[[capability]]\nid = "clipboard.write"')
    without = CAPABILITIES[:start] + CAPABILITIES[end:]
    removed = changed_capabilities(CAPABILITIES, without, OWNERSHIP, CONTRACTS)
    assert removed.contracts == frozenset({"store-state"})
    assert (
        changed_capabilities(CAPABILITIES, CAPABILITIES, OWNERSHIP, CONTRACTS).contracts
        == frozenset()
    )


def test_a_changed_interaction_selects_its_owners_and_its_capabilitys_contracts() -> (
    None
):
    changed = OWNERSHIP.replace(
        '["host DOM .p-menu-item"]', '["host DOM .p-menu-item", "host DOM .p-menuitem"]'
    )
    change = changed_interactions(OWNERSHIP, changed, CAPABILITIES, CONTRACTS)
    assert change.contracts == frozenset({"menu-rows", "menu-keys"})
    moved = OWNERSHIP.replace(
        'owner = "frontend/store/ComfyStore.ts"', 'owner = "frontend/store/Next.ts"'
    )
    # The contracts of the owner it left still prove what the interaction did.
    assert changed_interactions(
        OWNERSHIP, moved, CAPABILITIES, CONTRACTS
    ).contracts == frozenset({"store-state"})


def test_what_only_the_local_gate_enforces_selects_nothing() -> None:
    local = OWNERSHIP.replace("Rows paint one entry each.", "Each entry paints a row.")
    local = local.replace("rows.test.ts::paints", "rows.test.ts::paints every row")
    local = local.replace('["host private member"]', '["host private member", "x"]')
    change = changed_interactions(OWNERSHIP, local, CAPABILITIES, CONTRACTS)
    assert change.contracts == frozenset()


def test_a_changed_interaction_no_contract_proves_runs_everything() -> None:
    changed = OWNERSHIP.replace('["host clipboard"]', '["host clipboard", "host x"]')
    change = changed_interactions(OWNERSHIP, changed, CAPABILITIES, CONTRACTS)
    assert change.contracts is None and "clipboard write" in change.reason


def git(repository: Path, *args: str) -> str:
    return subprocess.check_output(
        [
            "git",
            "-c",
            "user.email=fixture@example.test",
            "-c",
            "user.name=Fixture",
            "-c",
            "commit.gpgSign=false",
            "-c",
            "core.autocrlf=false",
            *args,
        ],
        cwd=repository,
        text=True,
    ).strip()


def committed(repository: Path) -> tuple[Path, ChangedCode]:
    """Commit the three registers under a component folder and return it with the change."""
    support = repository / "Sugar" / SUPPORT
    support.mkdir(parents=True)
    for name, text in (
        ("host-contracts.toml", CONTRACT_REGISTER),
        ("host-capabilities.toml", CAPABILITIES),
        ("host-ownership.toml", OWNERSHIP),
    ):
        (support / name).write_bytes(text.encode("utf-8"))
    git(repository, "init", "-q")
    git(repository, "add", "--all", ".")
    git(repository, "commit", "-qm", "base")
    return repository / "Sugar", ChangedCode(
        git(repository, "rev-parse", "HEAD"), None, repository
    )


def test_a_register_is_compared_with_the_revision_the_change_started_from(
    tmp_path: Path,
) -> None:
    root, code = committed(tmp_path)
    contracts = SUPPORT + "host-contracts.toml"
    assert obligations(contracts, code, root, CONTRACTS).contracts == frozenset()
    (root / contracts).write_text(
        CONTRACT_REGISTER.replace("menu rows paint", "menu rows repaint"),
        encoding="utf-8",
    )
    assert obligations(contracts, code, root, CONTRACTS).contracts == frozenset(
        {"menu-rows"}
    )
    capabilities = SUPPORT + "host-capabilities.toml"
    (root / capabilities).write_text(
        CAPABILITIES.replace('"frontend/features/Finder.ts"', '"frontend/Other.ts"'),
        encoding="utf-8",
    )
    assert obligations(capabilities, code, root, CONTRACTS).contracts == frozenset(
        {
            "menu-rows",
            "menu-keys",
        }
    )
    ownership = SUPPORT + "host-ownership.toml"
    (root / ownership).write_text(
        OWNERSHIP.replace("host store nodeState", "host store nodes"), encoding="utf-8"
    )
    assert obligations(ownership, code, root, CONTRACTS).contracts == frozenset(
        {"store-state"}
    )


@pytest.mark.parametrize("fault", ["no base", "new register", "removed", "unreadable"])
def test_a_register_that_cannot_be_compared_runs_everything(
    tmp_path: Path, fault: str
) -> None:
    root, code = committed(tmp_path)
    relative = SUPPORT + "host-contracts.toml"
    compared: ChangedCode | None = code
    if fault == "no base":
        compared = None
    elif fault == "new register":
        relative = SUPPORT + "host-capabilities.toml"
        git(tmp_path, "rm", "-q", "--cached", "Sugar/" + relative)
        git(tmp_path, "commit", "-qm", "before the register")
        compared = ChangedCode(git(tmp_path, "rev-parse", "HEAD"), None, tmp_path)
    elif fault == "removed":
        (root / relative).unlink()
    else:
        (root / relative).write_text("[[contract]\nid = ", encoding="utf-8")
    assert obligations(relative, compared, root, CONTRACTS).contracts is None


@pytest.mark.parametrize(
    "register", ["host-contracts.toml", "host-capabilities.toml", "host-ownership.toml"]
)
def test_selection_runs_what_a_changed_register_obliges(
    monkeypatch: pytest.MonkeyPatch, register: str
) -> None:
    """The three registers reach the selection; its hosts and browsers follow as for a spec."""
    path = "Sugar/" + SUPPORT + register
    code = ChangedCode("HEAD", None, ROOT.parent)

    def obliging(change: RegisterChange) -> None:
        monkeypatch.setattr(impact_module, "obligations", lambda *_: change)

    obliging(RegisterChange(frozenset({"native-dimension-actions"}), "changed"))
    selected = assess((path,), code=code)
    assert selected.contracts == ("native-dimension-actions",)
    assert not selected.complete and not selected.area_local
    assert selected.browsers == ("chromium", "firefox")
    obliging(RegisterChange(None, "Contract menu-rows left the register"))
    everything = assess((path,), code=code)
    assert everything.complete and "left the register" in everything.reason
    obliging(RegisterChange(frozenset(), "no contract's obligation changed"))
    nothing = assess((path,), code=code)
    assert nothing.contracts == () and not nothing.complete


def test_an_obligation_register_without_a_base_runs_everything() -> None:
    for register in (
        "host-contracts.toml",
        "host-capabilities.toml",
        "host-ownership.toml",
    ):
        impact = assess(("Sugar/" + SUPPORT + register,))
        assert impact.complete and "no base revision" in impact.reason, register
