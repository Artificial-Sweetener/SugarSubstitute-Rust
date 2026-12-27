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
"""Compare the consumed upstream definitions that exist on either installed host."""

from __future__ import annotations

from typing import Any


def comparable_sources(
    control: dict[str, Any], candidate: dict[str, Any]
) -> tuple[dict[str, Any], dict[str, Any]]:
    """Compare deployed files on both sides when either wheel omits source maps."""
    if not control or control.get("error") or candidate.get("error"):
        return control, candidate
    if "bundled" not in (control.get("frontendMode"), candidate.get("frontendMode")):
        return control, candidate

    def bundle(host: dict[str, Any]) -> dict[str, Any]:
        files = host if host.get("frontendMode") == "bundled" else host.get("bundled")
        if not files or not files.get("frontend") or not files.get("definitions"):
            raise ValueError("Missing installed frontend bundle inventory")
        return {
            **host,
            "frontendMode": "bundled",
            "frontend": files["frontend"],
            "definitions": files["definitions"],
        }

    return bundle(control), bundle(candidate)


def definition_changes(
    control: dict[str, Any], candidate: dict[str, Any]
) -> dict[str, dict[str, Any]]:
    """Retain both definitions and all consumers when a capability appears, disappears or changes."""
    changes = {}
    for section in ("definitions", "coreDefinitions"):
        previous, current = control.get(section, {}), candidate.get(section, {})
        for key in sorted(previous.keys() | current.keys()):
            before, after = previous.get(key), current.get(key)
            if before and after and before["sha256"] == after["sha256"]:
                continue
            owners = set()
            for host, definition in ((control, before), (candidate, after)):
                if definition is None:
                    continue
                if section == "coreDefinitions":
                    owners.update(definition["sugarSources"])
                else:
                    for symbol in definition["anchors"].split(", "):
                        owners.update(host.get("consumers", {}).get(symbol, []))
            changes[key] = {
                "control": before,
                "candidate": after,
                "sugarSources": sorted(owners),
            }
    return changes


def frontend_location(host: dict[str, Any], symbol: str) -> str:
    """Find the installed file and line even if a symbol only exists on the candidate."""
    references = []
    for path in host["frontend"][symbol][:3]:
        lines = (
            host.get("definitions", {}).get(path, {}).get("lines", {}).get(symbol, [])
        )
        references.append(f"{path}:{lines[0]}" if lines else path)
    return ", ".join(f"`{ref}`" for ref in references)


def change_location(key: str, definition: dict[str, Any] | None) -> str:
    """Format a core declaration or the first anchored frontend line for the incident."""
    if definition is None:
        return "absent"
    path = definition.get("file", key)
    line = definition.get("line")
    if not line and isinstance(lines := definition.get("lines"), dict):
        line = min((n for numbers in lines.values() for n in numbers), default=None)
    return f"{path}:{line}" if line else path


def related_core_changes(
    changes: dict[str, dict[str, Any]], owners: list[str]
) -> dict[str, list[str]]:
    """Match changed core definitions to the production owners of one failed behavior."""
    matches = {}
    for key, change in changes.items():
        definition = change["candidate"] or change["control"]
        if "sugarSources" in definition and (
            common := set(owners).intersection(change["sugarSources"])
        ):
            matches[key] = sorted(common)
    return matches


def related_frontend_locations(
    changes: dict[str, dict[str, Any]],
    control: dict[str, Any],
    candidate: dict[str, Any],
    owners: list[str],
) -> list[str]:
    """Locate changed source-map anchors that belong to a failed scenario's production owners."""
    incident_owners = set(owners)
    locations: dict[str, list[str | None]] = {}
    for side, host in enumerate((control, candidate)):
        for symbol, consumers in host.get("consumers", {}).items():
            if incident_owners.isdisjoint(consumers):
                continue
            paths = host.get("frontend", {}).get(symbol, [])
            # A shared token in several unrelated modules cannot pinpoint a repair location.
            if len(paths) != 1 or paths[0] not in changes:
                continue
            path = paths[0]
            lines = (
                host.get("definitions", {}).get(path, {}).get("lines", {}).get(symbol)
            )
            if lines:
                locations.setdefault(symbol, [None, None])[side] = (
                    f"{path}:" + ",".join(str(line) for line in lines[:3])
                )
    return [
        f"{symbol} ({before or 'unlocated'} → {after or 'unlocated'})"
        for symbol, (before, after) in sorted(locations.items())
        if before != after
    ]


def capability_finding(
    symbol: str, lane: str, observation: str, owners: list[str]
) -> str:
    """Put the changed capability and its production callers in the notification."""
    row = f"- **{symbol}** — {lane}. {observation}."
    if owners:
        callers = ", ".join(f"`Sugar/{owner}`" for owner in owners[:3])
        row += f" Check capability selection and calling conventions in {callers}."
    return row
