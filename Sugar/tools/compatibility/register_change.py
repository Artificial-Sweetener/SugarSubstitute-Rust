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
"""Name the installed-host contracts a changed register obliges a change to prove.

The registers state obligations: the scenario a contract runs and the evidence it must record,
the contracts that prove a capability and the modules allowed to use it, the adapter that owns a
host interaction. A changed statement is proven by the contracts it names. A statement that names
none, a removed contract and a register with no earlier revision to compare leave the reach
unknown, so every contract runs. The prose that explains a record to its reader, and the lists
only the local host-access gate enforces, oblige no installed host.
"""

from __future__ import annotations

import subprocess
import tomllib
from collections.abc import Collection, Mapping
from dataclasses import dataclass
from pathlib import Path, PurePosixPath

from tools.compatibility.api_reference import DOCUMENTED_FILE
from tools.compatibility.browser_surfaces import LOOK_INDEX_NAME
from tools.compatibility.capabilities import (
    CAPABILITY_FILE,
    CONTRACT_FILE,
    INDEX_FILE,
    OWNERSHIP_FILE,
)
from tools.compatibility.contact_review import REVIEW_FILE
from tools.compatibility.contract_manifest import LiveContract
from tools.compatibility.function_coverage import COVERAGE_NAME, SUGAR, ChangedCode
from tools.compatibility.host_register import REGISTER_NAME
from tools.compatibility.scenario_index import BROWSER_INDEX_NAME, INDEX_NAME

OBLIGATION_REGISTERS = frozenset({CONTRACT_FILE, CAPABILITY_FILE, OWNERSHIP_FILE})
# The registers and generated snapshots in the contract tests' support folder. They describe the
# contracts; the sources they describe carry the behavior, so only an obligation selects.
REGISTERS = OBLIGATION_REGISTERS | {
    "host-dependencies.json",
    "source-scope.json",
    INDEX_FILE,
    "backend-call-forms.json",
    INDEX_NAME,
    BROWSER_INDEX_NAME,
    LOOK_INDEX_NAME,
    REGISTER_NAME,
    COVERAGE_NAME,
    REVIEW_FILE,
    DOCUMENTED_FILE,
}
# Prose for the reader of a contract; its scenario and required evidence are its other fields.
CONTRACT_PROSE = frozenset({"assumption", "repair"})
# The local gate reads an interaction's behavior and runs its fixtures; no installed host does.
INTERACTION_LOCAL = frozenset({"behavior", "fixtures"})

Record = Mapping[str, object]
Records = Mapping[str, Record]


@dataclass(frozen=True)
class RegisterChange:
    """The contracts a changed register obliges; ``contracts`` None runs every contract."""

    contracts: frozenset[str] | None
    reason: str


def _records(text: str, table: str, key: str) -> dict[str, Record]:
    """Index one register's records by their identifier."""
    return {str(record[key]): record for record in tomllib.loads(text).get(table, [])}


def _stated(record: Record | None, ignored: Collection[str]) -> Record | None:
    return (
        None
        if record is None
        else {field: value for field, value in record.items() if field not in ignored}
    )


def _differing(
    before: Records, after: Records, ignored: Collection[str] = ()
) -> list[str]:
    """Identifiers of the records added, removed or changed outside the ignored fields."""
    return sorted(
        key
        for key in before.keys() | after.keys()
        if _stated(before.get(key), ignored) != _stated(after.get(key), ignored)
    )


def _names(record: Record | None, field: str) -> set[str]:
    """The identifiers a record lists under one field, or under a dotted field of a table."""
    value: object = record
    for part in field.split("."):
        value = value.get(part) if isinstance(value, Mapping) else None
    if isinstance(value, str):
        return {value}
    return {str(item) for item in value} if isinstance(value, list) else set()


def changed_contracts(before: str, after: str) -> RegisterChange:
    """Select the contracts whose scenario or required evidence the register now states anew."""
    earlier, current = (_records(text, "contract", "id") for text in (before, after))
    changed = _differing(earlier, current, CONTRACT_PROSE)
    removed = [key for key in changed if key not in current]
    if removed:
        return RegisterChange(None, f"Contract {removed[0]} left the register")
    if not changed:
        return RegisterChange(frozenset(), "no contract's obligation changed")
    return RegisterChange(
        frozenset(changed), "contracts whose registered obligation changed"
    )


def _proving(
    changed: list[str],
    kind: str,
    required: Mapping[str, set[str]],
    owners: Mapping[str, set[str]],
    contracts: Collection[LiveContract],
) -> RegisterChange:
    """Select the contracts that prove each changed record: those it requires and its owner's."""
    known = {contract["id"] for contract in contracts}
    selected: set[str] = set()
    for key in changed:
        named = required.get(key, set())
        unknown = sorted(named - known)
        if unknown:
            return RegisterChange(
                None, f"{kind} {key} requires unregistered contract {unknown[0]}"
            )
        owned = {
            c["id"] for c in contracts if owners.get(key, set()) & set(c["owners"])
        }
        if not named | owned:
            return RegisterChange(
                None, f"{kind} {key} names no contract that proves it"
            )
        selected |= named | owned
    if not changed:
        return RegisterChange(frozenset(), f"no {kind.lower()}'s obligation changed")
    return RegisterChange(
        frozenset(selected), f"contracts proving {len(changed)} changed {kind.lower()}s"
    )


def changed_capabilities(
    before: str, after: str, ownership: str, contracts: Collection[LiveContract]
) -> RegisterChange:
    """Select the contracts a changed capability requires and those its interaction's owner has."""
    earlier, current = (_records(text, "capability", "id") for text in (before, after))
    interactions = _records(ownership, "interaction", "name")
    changed = _differing(earlier, current)
    versions = {key: (earlier.get(key), current.get(key)) for key in changed}
    return _proving(
        changed,
        "Capability",
        {
            key: set[str]().union(*(_names(r, "outcomes.required") for r in records))
            for key, records in versions.items()
        },
        {
            key: {
                owner
                for record in records
                for interaction in _names(record, "interaction")
                for owner in _names(interactions.get(interaction), "owner")
            }
            for key, records in versions.items()
        },
        contracts,
    )


def changed_interactions(
    before: str, after: str, capabilities: str, contracts: Collection[LiveContract]
) -> RegisterChange:
    """Select the contracts of a changed interaction's owner and of the capability named for it."""
    earlier, current = (
        _records(text, "interaction", "name") for text in (before, after)
    )
    declared = _records(capabilities, "capability", "id").values()
    changed = _differing(earlier, current, INTERACTION_LOCAL)
    return _proving(
        changed,
        "Interaction",
        {
            key: set[str]().union(
                *(
                    _names(capability, "outcomes.required")
                    for capability in declared
                    if key in _names(capability, "interaction")
                )
            )
            for key in changed
        },
        {
            key: _names(earlier.get(key), "owner") | _names(current.get(key), "owner")
            for key in changed
        },
        contracts,
    )


def _base_text(code: ChangedCode, relative: str) -> str | None:
    """Read a component file at the base revision; None when the base does not hold it."""
    shown = subprocess.run(
        ["git", "show", f"{code.base}:{SUGAR}{relative}"],
        cwd=code.repository,
        capture_output=True,
        check=False,
    )
    return shown.stdout.decode("utf-8") if shown.returncode == 0 else None


def obligations(
    relative: str,
    code: ChangedCode | None,
    root: Path,
    contracts: Collection[LiveContract],
) -> RegisterChange:
    """Compare an obligation register under ``root`` with its base revision.

    Args:
        relative: The register's path relative to the component.
        code: The revisions the change compares; None when there is no base to read.
        root: The component checkout holding the candidate registers.
        contracts: The candidate's registered contracts.
    """
    name = PurePosixPath(relative).name
    if name not in OBLIGATION_REGISTERS:
        return RegisterChange(
            frozenset(), "generated snapshot or locally enforced register"
        )
    if code is None:
        return RegisterChange(None, "Register changed with no base revision to compare")
    before = _base_text(code, relative)
    support = (root / relative).parent
    if before is None or not (root / relative).is_file():
        return RegisterChange(None, "Register added or removed")

    def current(name: str) -> str:
        return (support / name).read_text(encoding="utf-8")

    try:
        if name == CONTRACT_FILE:
            return changed_contracts(before, current(name))
        if name == CAPABILITY_FILE:
            return changed_capabilities(
                before, current(name), current(OWNERSHIP_FILE), contracts
            )
        return changed_interactions(
            before, current(name), current(CAPABILITY_FILE), contracts
        )
    except (OSError, KeyError, TypeError, tomllib.TOMLDecodeError) as error:
        return RegisterChange(
            None, f"Register that cannot be compared with its base ({error!r})"
        )
