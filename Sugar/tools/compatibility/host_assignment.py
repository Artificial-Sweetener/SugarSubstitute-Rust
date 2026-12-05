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
"""Choose the known hosts each selected contract runs on from the forms of its modules.

The control runs every selected contract. Another registered host runs a contract when the
modules the contract depends on resolved there to a combination of forms that neither the control
nor an already chosen host covers. A contract runs on every registered host when it checks the
look or the installed environment, or when any of its modules has no current form record. A
standalone host, serving a newer frontend than its core pins, runs only those look and environment
contracts and covers no form for the others. Hosts outside the register run every selected contract.
"""

from __future__ import annotations

from collections.abc import Collection, Mapping

from tools.compatibility.host_register import UNREACHED, RegisteredHost


def _version(key: str) -> tuple[int, ...]:
    frontend = key.partition("@")[2]
    return tuple(int(part) for part in frontend.split(".") if part.isdigit())


def _forms(
    modules: Collection[str],
    host: RegisteredHost,
    sources: Mapping[str, str],
) -> tuple[str, ...] | None:
    """The forms a contract's modules took on a host, or None when a record is stale."""
    forms = []
    for module in sorted(modules):
        recorded = host["modules"].get(module)
        if recorded is None or recorded["source"] != sources.get(module):
            return None
        forms.append(recorded["form"])
    return tuple(forms)


def assign_hosts(
    selected: Collection[str],
    modules: Mapping[str, Collection[str]],
    every_host: Collection[str],
    register: Mapping[str, RegisteredHost],
    sources: Mapping[str, str],
    control: str,
) -> dict[str, list[str]]:
    """Return the selected contracts each registered host other than the control runs.

    Args:
        selected: Contract IDs the change selected.
        modules: The product modules each contract depends on, within the reviewed source scope.
        every_host: Contract IDs that check the look or the environment and run everywhere.
        register: Recorded module forms by host key.
        sources: Current source digests of the reviewed product modules.
        control: The control's host key.
    """
    # Prefer the newest frontend when several hosts share a form, so the proof runs where users are.
    hosts = sorted(
        (key for key in register if key != control),
        key=lambda key: (_version(key), key),
        reverse=True,
    )
    runs: dict[str, list[str]] = {key: [] for key in hosts}
    for contract in sorted(selected):
        scoped = sorted(module for module in modules[contract] if module in sources)
        forms = {
            key: _forms(scoped, register[key], sources)
            for key in (control, *hosts)
            if key in register
        }
        unknown = (
            contract in every_host
            or not scoped
            or control not in forms
            or any(value is None for value in forms.values())
            # A module no host ever ran has no measured form to compare.
            or any(
                all(
                    value is not None and value[i] == UNREACHED
                    for value in forms.values()
                )
                for i in range(len(scoped))
            )
        )
        covered = {forms.get(control)}
        for key in hosts:
            if register[key]["standalone"]:
                if contract in every_host:
                    runs[key].append(contract)
            elif unknown or forms[key] not in covered:
                covered.add(forms[key])
                runs[key].append(contract)
    return runs
