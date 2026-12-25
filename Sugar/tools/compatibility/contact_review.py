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
"""Account for every observation that has neither a registered owner nor documented API status.

The scanners report more than private host contact: the pack's own styling, routes and
workers, members of its own objects that share a name with a host object, and the selectors
and tokens a surface reads inside the mount it controls. `reviewed-contact.toml` says what each
of those is. A class either covers its kinds outright, because another check holds every
observation of them, or lists the reviewed sites file by file. An observation no class accounts
for fails as unexplained, so new contact is reviewed before it lands. A listed site that no
longer occurs fails as stale, and a refresh deletes it.
"""

from __future__ import annotations

import json
import tomllib
from collections.abc import Collection, Iterable, Mapping, Sequence
from dataclasses import dataclass, replace
from pathlib import Path

from tools.compatibility.observation import Touch
from tools.compatibility.ownership import (
    OwnedInteraction,
    pending_entries,
    requires_owner,
)

REVIEW_FILE = "reviewed-contact.toml"
POLICY_FILE = "host-ownership.toml"
SCHEMA = 1
_FIELDS = frozenset({"id", "kinds", "meaning", "held_by", "sites"})
_HEADER = """\
# What every observation without a registered owner or documented API status is. A class with
# `sites` lists the reviewed observations of its kinds, file by file; a class without covers its
# kinds outright because the check it names holds each one. `npm run check:host-access` fails on
# an observation no class accounts for and on a listed site that no longer occurs.
# `python -m tools.compatibility.inventory --write-index` deletes the stale sites and adds none.
"""


@dataclass(frozen=True, slots=True)
class ContactClass:
    """One reviewed answer to what a family of observations is and what holds it."""

    id: str
    kinds: tuple[str, ...]
    meaning: str
    held_by: str
    sites: Mapping[str, frozenset[str]] | None


def _text(raw: Mapping[str, object], field: str) -> str:
    value = raw.get(field)
    if not isinstance(value, str) or not value.strip():
        raise ValueError(f"{REVIEW_FILE}: class {raw.get('id')!r} needs {field}.")
    return value.strip()


def _sites(name: str, kinds: Collection[str], raw: object) -> dict[str, frozenset[str]]:
    if not isinstance(raw, dict) or not raw:
        raise ValueError(f"{REVIEW_FILE}: {name} lists no site; delete `sites`.")
    listed: dict[str, frozenset[str]] = {}
    prefixes = tuple(f"{kind} " for kind in kinds)
    for path, dependencies in raw.items():
        if (
            not isinstance(dependencies, list)
            or not dependencies
            or not all(isinstance(item, str) for item in dependencies)
        ):
            raise ValueError(f"{REVIEW_FILE}: {name} {path} needs its observations.")
        if len(set(dependencies)) != len(dependencies):
            raise ValueError(f"{REVIEW_FILE}: {name} {path} repeats an observation.")
        for dependency in dependencies:
            if not dependency.startswith(prefixes):
                raise ValueError(
                    f"{REVIEW_FILE}: {name} {path} lists {dependency!r}, "
                    "which is none of its kinds."
                )
        listed[path] = frozenset(dependencies)
    return listed


def load_classes(text: str) -> list[ContactClass]:
    """Parse the register, refusing a class that cannot be read as one reviewed answer."""
    document = tomllib.loads(text)
    if document.get("schema") != SCHEMA:
        raise ValueError(f"{REVIEW_FILE} must declare schema = {SCHEMA}.")
    classes: list[ContactClass] = []
    claimed: dict[str, str] = {}
    for raw in document.get("class", []):
        name = _text(raw, "id")
        if unknown := sorted(set(raw) - _FIELDS):
            raise ValueError(f"{REVIEW_FILE}: {name} has unknown fields {unknown}.")
        kinds = raw.get("kinds")
        if (
            not isinstance(kinds, list)
            or not kinds
            or not all(isinstance(kind, str) and kind for kind in kinds)
        ):
            raise ValueError(f"{REVIEW_FILE}: {name} needs the kinds it covers.")
        for kind in kinds:
            if kind in claimed:
                raise ValueError(
                    f"{REVIEW_FILE}: {kind!r} belongs to both {claimed[kind]} and {name}."
                )
            claimed[kind] = name
        classes.append(
            ContactClass(
                name,
                tuple(kinds),
                _text(raw, "meaning"),
                _text(raw, "held_by"),
                _sites(name, kinds, raw["sites"]) if "sites" in raw else None,
            )
        )
    if len({item.id for item in classes}) != len(classes):
        raise ValueError(f"{REVIEW_FILE} repeats a class id.")
    return classes


def render_classes(classes: Iterable[ContactClass]) -> str:
    """Write the register in one canonical form so a review shows only real changes."""
    blocks = [_HEADER + f"schema = {SCHEMA}\n"]
    for item in classes:
        lines = [
            "[[class]]",
            f"id = {json.dumps(item.id)}",
            f"kinds = {json.dumps(list(item.kinds), ensure_ascii=False)}",
            f"meaning = {json.dumps(item.meaning, ensure_ascii=False)}",
            f"held_by = {json.dumps(item.held_by, ensure_ascii=False)}",
        ]
        if item.sites is not None:
            lines += ["", "[class.sites]"]
            lines += [
                f"{json.dumps(path)} = "
                f"{json.dumps(sorted(dependencies), ensure_ascii=False)}"
                for path, dependencies in sorted(item.sites.items())
            ]
        blocks.append("\n".join(lines) + "\n")
    return "\n".join(blocks)


def policy_conflicts(classes: Iterable[ContactClass], policy: str) -> list[str]:
    """Refuse a class that covers outright a kind the owner policy reviews site by site."""
    document = tomllib.loads(policy)
    protected = set(document.get("protected_kinds", []))
    prefixes = tuple(document.get("review_new_prefixes", []))
    return [
        f"{REVIEW_FILE}: {item.id} covers every {kind!r}, a kind {POLICY_FILE} "
        "reviews for an owner; list its reviewed sites instead."
        for item in classes
        if item.sites is None
        for kind in item.kinds
        if kind in protected
        or any(prefix.startswith(f"{kind} ") for prefix in prefixes)
    ]


@dataclass(frozen=True, slots=True)
class ContactReview:
    """How the observations without an owner divide: by class, unexplained, and listed but gone."""

    counts: Mapping[str, int]
    unexplained: tuple[Touch, ...]
    stale: tuple[tuple[str, str, str], ...]


def explaining_class(
    by_kind: Mapping[str, ContactClass], entry: Touch
) -> ContactClass | None:
    """Name the class that accounts for an observation without an owner, or none."""
    item = by_kind.get(entry.kind)
    if item is None or (
        item.sites is not None
        and f"{entry.kind} {entry.assumption}" not in item.sites.get(entry.path, ())
    ):
        return None
    return item


def classify(
    classes: Sequence[ContactClass],
    entries: Iterable[Touch],
    interactions: Mapping[str, OwnedInteraction],
    raw: Collection[Touch] = (),
) -> ContactReview:
    """Assign each observation without an owner to its class; `raw` is reported by its own check."""
    by_kind = {kind: item for item in classes for kind in item.kinds}
    owners = dict(interactions)
    counts = {item.id: 0 for item in classes}
    seen: set[tuple[str, str, str]] = set()
    unexplained: list[Touch] = []
    for entry in entries:
        if entry in raw or not requires_owner(entry, owners):
            continue
        item = explaining_class(by_kind, entry)
        if item is None:
            unexplained.append(entry)
            continue
        counts[item.id] += 1
        seen.add((item.id, entry.path, f"{entry.kind} {entry.assumption}"))
    listed = {
        (item.id, path, dependency)
        for item in classes
        if item.sites is not None
        for path, dependencies in item.sites.items()
        for dependency in dependencies
    }
    return ContactReview(counts, tuple(unexplained), tuple(sorted(listed - seen)))


def without_stale(
    classes: Sequence[ContactClass], stale: Iterable[tuple[str, str, str]]
) -> list[ContactClass]:
    """Drop the listed sites that are gone, which is the one edit a refresh may make."""
    gone = set(stale)
    kept: list[ContactClass] = []
    for item in classes:
        if item.sites is None:
            kept.append(item)
            continue
        sites = {
            path: remaining
            for path, dependencies in item.sites.items()
            if (
                remaining := frozenset(
                    dependency
                    for dependency in dependencies
                    if (item.id, path, dependency) not in gone
                )
            )
        }
        kept.append(replace(item, sites=sites))
    return kept


def _where(entry: Touch) -> str:
    location = f"{entry.line}:{entry.column}" if entry.column else str(entry.line)
    return f"{entry.path}:{location} {entry.kind} {entry.assumption}"


def contact_findings(
    review: ContactReview, classes: Sequence[ContactClass]
) -> list[str]:
    """Name every observation nothing accounts for and every listed site that is gone."""
    listed = {kind: item.id for item in classes for kind in item.kinds}
    sites = {
        (entry.path, entry.line, entry.column, entry.kind, entry.assumption): entry
        for entry in review.unexplained
    }
    findings = [
        f"{_where(entry)}: unexplained Comfy contact. Give it an owner in {POLICY_FILE}, "
        + (
            f"or list it under {listed[entry.kind]} in {REVIEW_FILE} once it is reviewed."
            if entry.kind in listed
            else f"or add the class that explains its kind to {REVIEW_FILE}."
        )
        for _, entry in sorted(sites.items())
    ]
    return findings + [
        f"{REVIEW_FILE}: {name} lists {path} {dependency}, which no longer occurs; "
        "delete it."
        for name, path, dependency in review.stale
    ]


def review_contact(
    support: Path,
    entries: Sequence[Touch],
    interactions: Mapping[str, OwnedInteraction],
    *,
    write: bool,
) -> list[str]:
    """Hold every observation without an owner to the register, and the register to the source."""
    register = support / REVIEW_FILE
    classes = load_classes(register.read_text(encoding="utf-8"))
    policy = (support / POLICY_FILE).read_text(encoding="utf-8")
    # Contact of a kind the owner policy reviews is reported once, by the owner check.
    raw = frozenset(pending_entries(policy, entries, dict(interactions)))
    review = classify(classes, entries, interactions, raw)
    if write and review.stale:
        classes = without_stale(classes, review.stale)
        register.write_text(render_classes(classes), encoding="utf-8", newline="\n")
        review = replace(review, stale=())
    return policy_conflicts(classes, policy) + contact_findings(review, classes)
