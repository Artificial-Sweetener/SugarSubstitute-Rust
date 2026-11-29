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
"""Connect changed native object members to the SugarCubes expressions that consume them."""

from __future__ import annotations

import json
import re
from pathlib import Path
from typing import Any, NotRequired, TypedDict

_RECEIVERS: dict[str, dict[str, list[str]]] = json.loads(
    (
        Path(__file__).resolve().parents[2]
        / "Sugar/tests/comfy_contract/support/native-member-receivers.json"
    ).read_bytes()
)

_PROTOCOLS: dict[str, list[str]] = {
    receiver: provider["protocols"]
    for receiver, provider in json.loads(
        (
            Path(__file__).resolve().parents[2]
            / "Sugar/tests/comfy_contract/support/backend-protocol-receivers.json"
        ).read_bytes()
    )["providers"].items()
}


class MemberConsumer(TypedDict):
    """An exact inventory expression and its locations in one SugarCubes file."""

    source: str
    lines: list[int]
    expression: str


class MemberChange(TypedDict):
    """An observed difference on one native receiver and its repair evidence."""

    member: str
    control: bool
    candidate: bool
    consumers: list[MemberConsumer]
    controlKind: NotRequired[str]
    candidateKind: NotRequired[str]
    repairs: NotRequired[list[dict[str, Any]]]


def change_sites(
    owner: str,
    member: str,
    inventory: dict[str, list[str]],
    sites: dict[tuple[str, str], list[int]],
) -> list[MemberConsumer]:
    """Resolve both typed and receiver-qualified expressions without matching unrelated widget fields."""
    aliases = {
        "folder_paths": {"folder_paths"},
        "execution": {"execution", "_execution"},
        "server": {"server", "prompt_server", "_prompt_server"},
        "queue": {"prompt_queue"},
        "replacements": {"node_replace_manager"},
    }.get(owner, set(_RECEIVERS.get(owner, {}).get("aliases", [owner])))
    aliases.update(_PROTOCOLS.get(owner, []))
    receivers = "|".join(re.escape(value) for value in sorted(aliases))
    pattern = re.compile(
        rf"(?<![\w$])(?:{receivers})\??\.{re.escape(member)}(?![\w$])", re.IGNORECASE
    )
    classified = {
        "server": ("host server resource",),
        "userFiles": ("host user file operation",),
    }
    exact = {f"{kind} {member}" for kind in classified.get(owner, ())}
    exact.update(
        f"host {kind} {member}"
        for kind in _RECEIVERS.get(owner, {}).get("classifications", ())
    )
    if owner in {"LGraph", "LGraphNode", "LGraphCanvas", "LGraphGroup"}:
        exact.add(f"host prototype member {owner}.{member}")
    if owner.startswith("/scripts/"):
        exact.add(f"host module export {owner}#{member}")
    if owner == "folder_paths":
        exact.add(f"host model-root registry {member}")
        exact.update(
            (
                f"host directory getter {member}",
                f"host import target folder_paths.{member}",
            )
        )
    if owner == "server":
        exact.add(f"host server binding {member}")
    consumers: list[MemberConsumer] = []
    for path, entries in inventory.items():
        for entry in entries:
            if entry in exact or (
                entry.startswith(
                    (
                        "host member ",
                        "typed host member ",
                        "host adapter member ",
                        "host protocol ",
                    )
                )
                and pattern.search(entry)
            ):
                consumers.append(
                    {
                        "source": path,
                        "lines": sites.get((path, entry), []),
                        "expression": entry,
                    }
                )
    return consumers


def module_export_shape(value: object) -> dict[str, dict[str, str]]:
    """Group the real ES module measurements by URL, retaining explicit import exceptions."""
    if not isinstance(value, dict):
        raise ValueError("Malformed frontend export measurements")
    result: dict[str, dict[str, str]] = {}
    for binding, measured in value.items():
        path, separator, export = (
            binding.rpartition("#") if isinstance(binding, str) else ("", "", "")
        )
        if (
            not separator
            or not path.startswith("/scripts/")
            or not export
            or not isinstance(measured, str)
        ):
            raise ValueError(f"Malformed frontend export measurement: {binding!r}")
        if measured != "missing export":
            result.setdefault(path, {})[export] = measured
    return result


def changed_members(
    before: Path,
    after: Path,
    inventory: dict[str, list[str]],
    sites: dict[tuple[str, str], list[int]],
    *,
    backend: bool = False,
) -> list[MemberChange]:
    """Compare captured native object shapes and keep additions as well as removals."""

    def read_shape(path: Path) -> dict[str, dict[str, str | None]]:
        value = json.loads(path.read_text(encoding="utf-8"))
        if path.name.startswith("native-module-exports"):
            return {
                owner: dict(members)
                for owner, members in module_export_shape(value).items()
            }
        shape = value.get("members") if backend and isinstance(value, dict) else value
        if not isinstance(shape, dict):
            raise ValueError(f"Malformed native member snapshot in {path.name}")
        result: dict[str, dict[str, str | None]] = {}
        for owner, fields in shape.items():
            if isinstance(fields, dict) and all(
                isinstance(kind, str) for kind in fields.values()
            ):
                result[owner] = fields
            elif isinstance(fields, list) and all(
                isinstance(key, str) for key in fields
            ):
                result[owner] = dict.fromkeys(fields)
            else:
                raise ValueError(f"Malformed native member snapshot in {path.name}")
        return result

    control, candidate = (read_shape(path) for path in (before, after))
    changes = []
    for owner in sorted(control.keys() | candidate.keys()):
        previous, current = control.get(owner, {}), candidate.get(owner, {})
        for member in sorted(previous.keys() | current.keys()):
            before_kind, after_kind = previous.get(member), current.get(member)
            if (
                member in previous
                and member in current
                and (
                    before_kind is None
                    or after_kind is None
                    or before_kind == after_kind
                )
            ):
                continue
            change: MemberChange = {
                "member": (
                    f"{owner}#{member}"
                    if owner.startswith("/scripts/")
                    else f"{owner}.{member}"
                ),
                "control": member in previous
                and before_kind not in {"absent prototype", "absent member"},
                "candidate": member in current
                and after_kind not in {"absent prototype", "absent member"},
                "consumers": change_sites(owner, member, inventory, sites),
            }
            if before_kind is not None:
                change["controlKind"] = before_kind
            if after_kind is not None:
                change["candidateKind"] = after_kind
            changes.append(change)
    return changes
