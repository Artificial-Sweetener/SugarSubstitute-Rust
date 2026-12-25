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
"""Prove each invalid capability declaration is refused and a valid one passes.

Each schema fixture changes one thing in a valid declaration, so each rule is shown to fail on
its own. The collector fixture shows which imports bind an owner at run time.
"""

from __future__ import annotations

import copy
import json
import os
import subprocess
from collections.abc import Callable
from dataclasses import replace
from datetime import date
from pathlib import Path
from typing import Any

import pytest

from tools.compatibility.capabilities import (
    Registers,
    capability_exclusions,
    capability_index,
    check_capabilities,
    resolve_alias,
)
from tools.compatibility.exclusion import exclusion_findings
from tools.compatibility.inventory import ROOT

REGISTERS = Registers(
    interactions={
        "Read the queue": {
            "owner": "ui/queue/Queue.ts",
            "dependencies": ["host private member queue"],
            "fixtures": ["tests/queue/unit/queue.test.ts::reads the queue"],
        },
        "Style the menu": {
            "owner": "ui/menu/Menu.ts",
            "dependencies": ["CSS custom property --p-menu"],
            "fixtures": ["tests/menu/unit/menu.test.ts::styles the menu"],
        },
    },
    contracts=frozenset({"queue-read", "menu-look"}),
    frontends=frozenset({"1.57.6", "1.61.13"}),
)
IMPORTERS = {"ui/queue/Queue.ts": {"ui/queue/QueueButton.ts"}}


def valid() -> dict[str, Any]:
    return {
        "schema_version": 1,
        "capability": [
            {
                "id": "read-queue",
                "interaction": "Read the queue",
                "operation": "observe",
                "authority": "private",
                "applicability": ["1.57.6", "1.61.13"],
                "safety": "read-only",
                "outcomes": {"required": ["queue-read"]},
                "consumers": ["ui/queue/QueueButton.ts"],
            },
            {
                "id": "style-menu",
                "interaction": "Style the menu",
                "operation": "style",
                "authority": "private",
                "applicability": ["1.61.13"],
                "safety": "reversible",
                "outcomes": {"required": []},
                "unproven": {
                    "reason": "No live contract measures the menu.",
                    "owner": "SugarCubes menus",
                    "review_by": date(2027, 3, 31),
                },
            },
        ],
        "alias": [{"id": "queue-reader", "canonical": "read-queue"}],
    }


def problems(
    declaration: dict[str, Any], importers: dict[str, set[str]] | None = None
) -> list[str]:
    return check_capabilities(
        declaration, REGISTERS, IMPORTERS if importers is None else importers
    )


def test_a_valid_declaration_passes_and_local_logic_needs_no_capability() -> None:
    assert problems(valid()) == []
    # A module that binds no owner, such as pure local logic or a documented call, is not
    # observed as an importer and needs nothing declared.
    assert problems(valid(), dict(IMPORTERS)) == []


def changed(edit: Callable[[dict[str, Any]], object]) -> list[str]:
    declaration = copy.deepcopy(valid())
    edit(declaration)
    return problems(declaration)


@pytest.mark.parametrize("operation", ["mutate", "register", "style"])
def test_effectful_operations_require_write_safety(operation: str) -> None:
    """Changing the operation without reviewing its impact cannot keep read-only safety."""
    declaration = valid()
    action = declaration["capability"][0]
    action["operation"] = operation
    assert problems(declaration) == [f"read-queue: {operation} cannot be read-only"]
    for safety in ("reversible", "persistent"):
        action["safety"] = safety
        assert problems(declaration) == []


@pytest.mark.parametrize(
    ("edit", "expected"),
    [
        (
            lambda d: d["capability"][1].update(id="read-queue"),
            "duplicate or missing capability id 'read-queue'",
        ),
        (
            lambda d: d["capability"][0].update(interaction="Read the queues"),
            "read-queue: interaction 'Read the queues' is not in host-ownership.toml",
        ),
        (
            lambda d: d["capability"][0]["outcomes"].update(required=["queue-gone"]),
            "read-queue: outcome queue-gone is not in host-contracts.toml",
        ),
        (
            lambda d: d["capability"][1].update(interaction="Read the queue"),
            "'Read the queue' is declared by both read-queue and style-menu",
        ),
        (
            lambda d: d["alias"].append(
                {"id": "read-queue", "canonical": "style-menu"}
            ),
            "alias read-queue is already a capability or another alias",
        ),
        (
            lambda d: d["alias"].extend(
                [
                    {"id": "old-a", "canonical": "old-b"},
                    {"id": "old-b", "canonical": "old-a"},
                ]
            ),
            "alias cycle: old-a -> old-b -> old-a",
        ),
        (
            lambda d: d["alias"].append({"id": "old", "canonical": "never-was"}),
            "alias old leads to unknown capability never-was",
        ),
        (
            lambda d: d["capability"][0].update(operation="peek"),
            "read-queue: operation must be one of",
        ),
        (
            lambda d: d["capability"][0].update(applicability=["1.40.0"]),
            "read-queue: applicability must name reviewed frontends",
        ),
        (
            lambda d: d["capability"][1].pop("unproven"),
            "style-menu: name a required outcome, or exclude it in unproven with its "
            "reason, owner and review_by",
        ),
        (
            lambda d: d["capability"][1].update(unproven="No live menu contract."),
            "host-capabilities.toml: style-menu: an exclusion gives exactly its reason, "
            "owner and review_by",
        ),
        (
            lambda d: d["capability"][1]["unproven"].update(owner=" "),
            "host-capabilities.toml: style-menu: an exclusion states its owner",
        ),
        (
            lambda d: d["capability"][0].update(
                unproven=d["capability"][1]["unproven"]
            ),
            "read-queue: a capability with a required outcome is proven",
        ),
        (
            lambda d: d["capability"][0].update(lifecycle="owned"),
            "read-queue: unknown field lifecycle",
        ),
        (
            lambda d: d["capability"][0].update(owner="ui/Other.ts"),
            "read-queue: unknown field owner",
        ),
        (
            lambda d: d["capability"].pop(1),
            "interaction 'Style the menu' has no capability",
        ),
        (
            lambda d: d["capability"][0].update(consumers=[]),
            "read-queue: ui/queue/QueueButton.ts binds ui/queue/Queue.ts but is missing from consumers",
        ),
        (
            lambda d: d["capability"][1].update(consumers=["ui/menu/Old.ts"]),
            "ui/menu/Old.ts is a declared consumer of ui/menu/Menu.ts but no longer binds it",
        ),
        (lambda d: d.update(schema_version=2), "unsupported schema"),
    ],
)
def test_each_invalid_declaration_is_refused_on_its_own(
    edit: Callable[[dict[str, Any]], object], expected: str
) -> None:
    found = changed(edit)
    assert any(expected in problem for problem in found), found


def test_an_owner_bound_by_a_module_that_owns_nothing_is_refused() -> None:
    assert problems(
        valid(), {**IMPORTERS, "ui/Resolver.ts": {"ui/queue/Queue.ts"}}
    ) == ["ui/Resolver.ts is imported as an owner but owns no capability"]


def test_one_capability_cannot_hide_a_missing_consumer_on_a_shared_owner() -> None:
    """Keep each operation's lookup view complete when an adapter exposes both."""
    registers = replace(
        REGISTERS,
        interactions={
            **REGISTERS.interactions,
            "Style the menu": {
                **REGISTERS.interactions["Style the menu"],
                "owner": "ui/queue/Queue.ts",
            },
        },
    )
    declaration = valid()
    menu = declaration["capability"][1]
    menu["consumers"] = ["ui/queue/QueueButton.ts"]
    assert check_capabilities(declaration, registers, IMPORTERS) == []
    menu["consumers"] = []
    assert check_capabilities(declaration, registers, IMPORTERS) == [
        "style-menu: ui/queue/QueueButton.ts binds ui/queue/Queue.ts but is missing from consumers"
    ]


def test_aliases_resolve_through_a_chain() -> None:
    assert (
        resolve_alias("a", {"a": "b", "b": "read-queue"}, ["read-queue"])
        == "read-queue"
    )


def test_the_lookup_views_are_generated_from_the_registers() -> None:
    index = capability_index(valid(), REGISTERS)
    assert index["by_dependency"] == {
        "CSS custom property --p-menu": ["style-menu"],
        "host private member queue": ["read-queue"],
    }
    assert index["by_owner"]["ui/queue/Queue.ts"] == ["read-queue"]
    assert index["by_contract"] == {"queue-read": ["read-queue"]}
    assert index["by_consumer"] == {"ui/queue/QueueButton.ts": ["read-queue"]}
    assert index["aliases"] == {"queue-reader": "read-queue"}
    assert index["by_id"]["read-queue"] == {
        "applicability": ["1.57.6", "1.61.13"],
        "authority": "private",
        "consumers": ["ui/queue/QueueButton.ts"],
        "interaction": "Read the queue",
        "operation": "observe",
        "outcomes": {"required": ["queue-read"]},
        "safety": "read-only",
        "owner": "ui/queue/Queue.ts",
        "forms": ["host private member queue"],
        "proof": {
            "fixtures": ["tests/queue/unit/queue.test.ts::reads the queue"],
            "contracts": ["queue-read"],
        },
        "aliases": ["queue-reader"],
    }
    assert index["by_id"]["style-menu"]["unproven"] == {
        "reason": "No live contract measures the menu.",
        "owner": "SugarCubes menus",
        "review_by": "2027-03-31",
    }
    assert index["by_id"]["style-menu"]["aliases"] == []
    json.dumps(index)


def test_an_unproven_capability_is_reviewed_by_its_date() -> None:
    excluded = capability_exclusions(valid())
    assert [item.subject for item in excluded] == ["host-capabilities.toml: style-menu"]
    assert exclusion_findings(excluded, date(2027, 3, 31)) == []
    assert exclusion_findings(excluded, date(2027, 4, 1)) == [
        "host-capabilities.toml: style-menu: the review of this exclusion was due on "
        "2027-03-31 (SugarCubes menus). Prove it and remove the exclusion, or review it "
        "again and set the next date."
    ]


def test_the_collector_observes_runtime_bindings_of_an_owner_only(
    tmp_path: Path,
) -> None:
    files = {
        "Owner.ts": "export interface Shape { size: number }\nexport const read = () => 1;\n",
        "Feature.ts": "import { read } from './Owner.js';\nexport const value = read();\n",
        "TypeOnly.ts": "import type { Shape } from './Owner.js';\nexport let shape: Shape;\n",
        "Elided.ts": "import { Shape } from './Owner.js';\nexport let shaped: Shape;\n",
        "Barrel.ts": "export { read } from './Owner.js';\n",
        "Lazy.ts": "export const later = () => import('./Owner.js');\n",
        "Local.ts": "import { value } from './Feature.js';\nexport const twice = value * 2;\n",
        "ViaBarrel.ts": "import { read } from './Barrel.js';\nexport const again = read();\n",
        "Whole.ts": "import * as owner from './Owner.js';\nexport const all = owner.read();\n",
        "Host.ts": "export const $el = (): number => 0;\n",
        "Relay.ts": "export { $el as make } from './Host.js';\n",
        "Dispatch.ts": (
            "import * as relay from './Relay.js';\n"
            "const table = { make: relay.make };\n"
            "export const run = (): number => table.make();\n"
        ),
    }
    for name, source in files.items():
        (tmp_path / name).write_text(source, encoding="utf-8")
    (tmp_path / "tsconfig.json").write_text(
        '{"compilerOptions":{"module":"esnext","target":"es2022"},"files":[]}',
        encoding="utf-8",
    )
    rows = json.loads(
        subprocess.check_output(
            [
                "node",
                str(ROOT / "node_modules/tsx/dist/cli.mjs"),
                str(ROOT / "scripts/compatibility/frontend-inventory.ts"),
            ],
            cwd=tmp_path,
            input=json.dumps(sorted(files)),
            text=True,
            env={**os.environ, "SUGARCUBES_OWNER_MODULES": '["Owner.ts", "Relay.ts"]'},
        )
    )
    bound = sorted(
        (row["path"], row["assumption"])
        for row in rows
        if row["kind"] == "owner import"
    )
    assert bound == [
        ("Barrel.ts", "Owner.ts"),
        ("Dispatch.ts", "Relay.ts"),
        ("Feature.ts", "Owner.ts"),
        ("Lazy.ts", "Owner.ts"),
        ("ViaBarrel.ts", "Owner.ts"),
        ("Whole.ts", "Owner.ts"),
    ]
