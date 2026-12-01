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
"""Trace installed browser appearance changes to SugarCubes source and historical behavior."""

from __future__ import annotations

import json
import re
from pathlib import Path
from typing import Any


def presentation(location: Path) -> dict[tuple[str, str], dict[str, list[str]]]:
    """Read observed native element roles and CSS properties by scenario and browser."""
    samples = {}
    for file in (location / "presentation").glob("*.json"):
        sample = json.loads(file.read_text(encoding="utf-8"))
        samples[sample["scenario"], sample["browser"]] = sample["observed"]
    return samples


AppearanceStates = dict[tuple[str, str, str], dict[str, list[str]]]


def appearance_states(location: Path) -> AppearanceStates:
    """Read the native state recorded on each visible screenshot target before dismissal."""
    samples: AppearanceStates = {}
    for file in (location / "appearance").glob("*.json"):
        sample = json.loads(file.read_bytes())
        identity = (sample["scenario"], sample["browser"], sample["state"])
        if identity in samples or not isinstance(sample["observed"], dict):
            raise ValueError(f"Invalid appearance measurement {file.name}")
        samples[identity] = sample["observed"]
    return samples


def reviewed_selectors(
    dependency: str, entries: list[str], delegated: set[str]
) -> tuple[str, ...]:
    """Keep ID queries distinct from tag names even when both use the same literal."""
    if dependency.startswith("DOM selector declaration "):
        value = dependency.removeprefix("DOM selector declaration ")
        return tuple(
            key
            for key in (value, "ID=" + value)
            if key in delegated
            or f"DOM probe {key}" in entries
            or (key == value and value.startswith(("#", ".", "[")))
        )
    for prefix in (
        "CSS custom property ",
        "product CSS custom property ",
        "product theme role ",
        "product CSS property pattern ",
        "host selector or token ",
    ):
        if dependency.startswith(prefix):
            return (dependency.removeprefix(prefix),)
    return ()


def presentation_owners(
    rules: list[dict[str, Any]],
    inventory: dict[str, list[str]],
    delegated_probes: dict[str, set[str]],
) -> dict[str, dict[str, Any]]:
    """Resolve the browser's exact CSS or ID query to an unambiguous historical interface."""
    owners: dict[str, dict[str, dict[str, Any]]] = {}
    for rule in rules:
        entries = inventory.get(rule["owner"], [])
        for dependency in rule["dependencies"]:
            for key in reviewed_selectors(
                dependency, entries, delegated_probes.get(rule["owner"], set())
            ):
                owners.setdefault(key, {})[rule["name"]] = rule
    return {
        key: next(iter(matches.values()))
        for key, matches in owners.items()
        if len(matches) == 1
    }


def appearance_change(
    identity: tuple[str, str],
    selector: str,
    expected: list[str],
    actual: list[str],
    sources: dict[str, list[str]],
    rule: dict[str, Any] | None,
) -> dict[str, Any]:
    """Retain the observed native values and the exact SugarCubes repair contract."""
    scenario, browser = identity
    change: dict[str, Any] = {
        "scenario": scenario,
        "browser": browser,
        "selector": selector,
        "expected": expected,
        "actual": actual,
        "sugarSources": sources.get(selector, []),
    }
    if rule:
        change["repair"] = {
            key: rule[key] for key in ("name", "owner", "behavior", "fixtures")
        }
    return change


def appearance_differences(
    control: AppearanceStates,
    candidate: AppearanceStates,
    sources: dict[str, list[str]],
    style_rules: dict[str, dict[str, Any]],
) -> list[dict[str, Any]]:
    """Compare the same mounted surface within each browser, including added and removed values."""
    changes = []
    for identity in sorted(control.keys() & candidate.keys()):
        scenario, browser, state = identity
        before, after = control[identity], candidate[identity]
        for selector in sorted(before.keys() | after.keys()):
            expected, actual = before.get(selector, []), after.get(selector, [])
            if expected == actual:
                continue
            row = appearance_change(
                (scenario, browser),
                selector,
                expected,
                actual,
                sources,
                style_rules.get(selector),
            )
            row["state"] = state
            changes.append(row)
    return changes


def presentation_differences(
    control: dict[tuple[str, str], dict[str, list[str]]],
    candidate: dict[tuple[str, str], dict[str, list[str]]],
    passed: set[tuple[str, str]],
    sources: dict[str, list[str]],
    style_rules: dict[str, dict[str, Any]] | None = None,
) -> list[dict[str, object]]:
    """Compare the full recorded scene against its passing control in the same browser."""
    changes = []
    for identity in sorted(passed & control.keys() & candidate.keys()):
        expected, actual = control[identity], candidate[identity]
        for selector in sorted(expected.keys() | actual.keys()):
            before, after = expected.get(selector, []), actual.get(selector, [])
            if before != after:
                changes.append(
                    appearance_change(
                        identity,
                        selector,
                        before,
                        after,
                        sources,
                        style_rules.get(selector) if style_rules else None,
                    )
                )
    return changes


def presentation_sources(
    inventory: dict[str, list[str]],
    sites: dict[tuple[str, str], list[int]],
    delegated_probes: dict[str, set[str]],
) -> tuple[dict[str, list[str]], dict[str, set[tuple[str, int]]]]:
    """Index selector declarations and uses by the exact query observed in the browser."""
    selectors: dict[str, list[str]] = {}
    visual_sites: dict[str, set[tuple[str, int]]] = {}
    for path, entries in inventory.items():
        decoded_probes = any(entry.startswith("DOM probe ") for entry in entries)
        for entry in entries:
            if declaration := reviewed_selectors(
                entry, entries, delegated_probes.get(path, set())
            ):
                keys = declaration
            elif entry.startswith("native CSS consumer "):
                keys = (entry.removeprefix("native CSS consumer "),)
            elif entry.startswith("native selector consumer "):
                value = entry.removeprefix("native selector consumer ")
                keys = (value if value.startswith((".", "#", "[")) else "ID=" + value,)
            elif entry.startswith("DOM probe "):
                keys = (entry.removeprefix("DOM probe "),)
            elif not decoded_probes and (
                match := re.fullmatch(r"""DOM lookup (?:'([^']+)'|"([^"]+)")""", entry)
            ):
                keys = (match[1] or match[2],)
            else:
                continue
            for selector in keys:
                visual_sites.setdefault(selector, set()).update(
                    (path, line) for line in sites.get((path, entry), [])
                )
                sources_for_selector = selectors.setdefault(selector, [])
                if path not in sources_for_selector:
                    sources_for_selector.append(path)
    return selectors, visual_sites


def generated_css_locations(
    selectors: dict[str, list[str]], visual_sites: dict[str, set[tuple[str, int]]]
) -> list[tuple[re.Pattern[str], list[str], set[tuple[str, int]]]]:
    """Match measured property names to the exact numeric slots and suffixes built by the editor."""
    slots = {"{number}": r"-?[0-9]+", "{number|null}": r"(?:-?[0-9]+|null)"}
    patterns = []
    for name, paths in selectors.items():
        if not name.startswith("--") or not any(slot in name for slot in slots):
            continue
        parts = re.split(r"(\{number(?:\|null)?\})", name)
        pattern = re.compile(
            "".join(slots.get(part, re.escape(part)) for part in parts)
        )
        patterns.append((pattern, paths, visual_sites.get(name, set())))
    return patterns


def theme_input_chain(
    payload: dict[str, Any],
    role: str,
    source_sites: dict[str, set[tuple[str, int]]],
    bundled_properties: dict[str, list[dict[str, Any]]],
) -> dict[str, Any]:
    """Follow the recorded declarations for this role, including alternate rules and fallback inputs."""
    if "inputs" not in payload and "computed" not in payload:
        return {}
    inputs, computed = payload.get("inputs"), payload.get("computed")
    if not isinstance(inputs, dict) or not isinstance(computed, dict):
        raise ValueError(f"Invalid CSS input evidence for {role}")
    found: dict[str, Any] = {}
    pending = [role]
    while pending:
        name = pending.pop()
        if name in found:
            continue
        children = inputs.get(name)
        if (
            not isinstance(children, list)
            or not all(
                isinstance(child, str) and child.startswith("--") for child in children
            )
            or not isinstance(computed.get(name), str)
        ):
            raise ValueError(f"Incomplete CSS input evidence for {name}")
        found[name] = {
            "inputs": children,
            "computedOnNode": computed[name],
            "matchingDeclarations": payload["declarations"].get(name, []),
            "sourceLocations": [
                f"{path}:{line}" for path, line in sorted(source_sites.get(name, set()))
            ],
        }
        if name in bundled_properties:
            found[name]["bundledSourceUses"] = bundled_properties[name]
        pending.extend(reversed(children))
    return found


def theme_snapshot_changes(
    directory: Path,
    references: Path,
    scenario: str,
    browser: str,
    attachments: tuple[str, ...],
    provider_sites: dict[str, list[str]],
    source_sites: dict[str, set[tuple[str, int]]] | None = None,
    bundled_properties: dict[str, list[dict[str, Any]]] | None = None,
) -> list[dict[str, Any]]:
    """Trace every changed portable theme value to its checked-in baseline and authored providers."""
    rows: dict[tuple[str, str, str], dict[str, Any]] = {}
    for attachment in sorted(
        attachments, key=lambda file: "theme-role-evidence-" in Path(file).name
    ):
        filename = Path(attachment).name
        snapshot = re.fullmatch(
            r"([a-z][a-z0-9-]*)-native-theme-actual\.json", filename
        )
        trace = re.fullmatch(
            r"theme-role-evidence-(mounted|remounted)(?:-[a-f0-9]+)?\.json", filename
        )
        if not snapshot and not trace:
            continue
        if browser not in {"chromium", "firefox"}:
            raise ValueError(f"Unknown theme reference browser {browser}")
        payload = json.loads((directory / attachment).read_bytes())
        if not isinstance(payload, dict):
            raise ValueError(f"Invalid native theme evidence in {attachment}")
        if snapshot:
            style, phase, after = snapshot[1], "mounted", payload
        else:
            assert trace is not None
            style, phase, after = payload["style"], payload["phase"], payload["values"]
            if (
                not isinstance(style, str)
                or not re.fullmatch(r"[a-z][a-z0-9-]*", style)
                or phase != trace[1]
            ):
                raise ValueError(f"Invalid native theme evidence in {attachment}")
        reference = Path(browser) / (style + "-native-theme.json")
        before = json.loads((references / reference).read_bytes())
        if (
            not isinstance(before, dict)
            or not all(
                key.startswith("--sc-") and isinstance(value, str)
                for key, value in before.items()
            )
            or not isinstance(after, dict)
            or not all(
                key.startswith("--sc-")
                and (isinstance(value, str) or (trace and value is None))
                for key, value in after.items()
            )
        ):
            raise ValueError(f"Invalid computed theme roles for {reference.as_posix()}")
        if trace:
            if (
                not isinstance(payload.get("ancestors"), list)
                or not isinstance(payload.get("unreadableSheets"), list)
                or not isinstance(payload.get("declarations"), dict)
            ):
                raise ValueError(f"Invalid installed CSS declarations in {attachment}")
            for matched in payload["declarations"].values():
                if not isinstance(matched, list) or not all(
                    isinstance(rule, dict)
                    and all(
                        isinstance(rule.get(field), str)
                        for field in ("sheet", "rule", "selector", "priority", "value")
                    )
                    and isinstance(rule.get("matches"), list)
                    and all(type(index) is int for index in rule["matches"])
                    for rule in matched
                ):
                    raise ValueError(f"Invalid installed CSS rule in {attachment}")
        roles = before.keys() | after.keys() if snapshot else after.keys()
        for role in sorted(roles):
            if before.get(role) == after.get(role):
                continue
            row = rows.setdefault(
                (style, phase, role),
                {
                    "scenario": scenario,
                    "browser": browser,
                    "phase": phase,
                    "role": role,
                    "expected": before.get(role),
                    "actual": after.get(role),
                    "reference": "tests/comfy_contract/support/reference-images/"
                    + reference.as_posix(),
                    "measurement": attachment,
                    "providerLocations": provider_sites.get(role, []),
                },
            )
            if trace:
                if row["actual"] != after.get(role):
                    raise ValueError(f"Conflicting {phase} measurements for {role}")
                row.update(
                    declarationEvidence=attachment,
                    matchingDeclarations=payload["declarations"].get(role, []),
                    ancestors=payload["ancestors"],
                    unreadableSheets=payload["unreadableSheets"],
                    propertyInputs=theme_input_chain(
                        payload, role, source_sites or {}, bundled_properties or {}
                    ),
                )
    return list(rows.values())
