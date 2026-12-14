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
"""Contain unowned host access to the reviewed sites that existed before the boundary closed.

`host-access-debt.toml` lists every raw Comfy contact that still has no owning adapter, one
record per site identity, each attributed to the phase that migrates it. The gate requires the
register to match the source exactly and never to grow past the merge base: a new raw contact,
a moved one, or one substituted at the same count has an identity the base never recorded.
"""

from __future__ import annotations

import json
import re
import tomllib
from collections import Counter
from collections.abc import Callable, Iterable, Mapping, Sequence
from dataclasses import dataclass
from datetime import date
from pathlib import Path

from tools.compatibility.observation import Touch
from tools.compatibility.ownership import check_legacy_growth
from tools.compatibility.review_base import review_base
from tools.compatibility.site_identity import (
    SiteIdentity,
    normalized_expression,
    site_identities,
)

SCHEMA = 1
DEBT_FILE = "host-access-debt.toml"
COUNTS_FILE = "unowned-host-sites.json"
POLICY_FILE = "host-ownership.toml"
_PHASE = re.compile(r"P[2-9]")
_FINGERPRINT = re.compile(r"[0-9a-f]{16}")
_HEADER = """\
# Raw Comfy contacts that predate the host-access boundary, one record per site identity.
# The gate keeps this list equal to the source and never longer than at the merge base. Move a
# site behind its owning adapter, then let `inventory --write-index` delete its record.
"""


@dataclass(frozen=True, order=True, slots=True)
class DebtRecord:
    """One reviewed unowned site, the phase that removes it, and when the exemption lapses."""

    path: str
    dependency: str
    scope: str
    expression: str
    fingerprint: str
    phase: str
    reason: str
    expires: date


def _absent(_: str) -> str | None:
    return None


@dataclass(frozen=True, slots=True)
class BaseDebt:
    """What the merge base allowed.

    `fingerprints` is its register, or None before one existed, when `counts` bounds the debt
    per file and dependency instead. A rule added since the base reviews kinds the base never
    did; `newly_reviewed` names them and `source` reads the base copy of a file, so a record of
    such a kind is accepted only for text that was already there.
    """

    fingerprints: frozenset[str] | None
    counts: Mapping[str, Mapping[str, int]]
    newly_reviewed: tuple[str, ...] = ()
    source: Callable[[str], str | None] = _absent


def load_debt(text: str) -> dict[str, DebtRecord]:
    """Parse the register and refuse records that cannot be attributed or that repeat a site."""
    document = tomllib.loads(text)
    if document.get("schema") != SCHEMA:
        raise ValueError(f"{DEBT_FILE} must declare schema = {SCHEMA}.")
    records: dict[str, DebtRecord] = {}
    for raw in document.get("debt", []):
        record = DebtRecord(
            path=str(raw["path"]),
            dependency=str(raw["dependency"]),
            scope=str(raw["scope"]),
            expression=str(raw["expression"]),
            fingerprint=str(raw["fingerprint"]),
            phase=str(raw["phase"]),
            reason=str(raw["reason"]).strip(),
            expires=raw["expires"],
        )
        if not _FINGERPRINT.fullmatch(record.fingerprint):
            raise ValueError(
                f"{record.path}: malformed fingerprint {record.fingerprint!r}."
            )
        if not _PHASE.fullmatch(record.phase):
            raise ValueError(
                f"{record.path} {record.fingerprint}: debt must name the later phase that removes it."
            )
        if not record.reason:
            raise ValueError(
                f"{record.path} {record.fingerprint}: debt needs a reason."
            )
        if not isinstance(record.expires, date):
            raise ValueError(
                f"{record.path} {record.fingerprint}: expires must be a date."
            )
        if record.fingerprint in records:
            raise ValueError(f"{DEBT_FILE} lists {record.fingerprint} twice.")
        records[record.fingerprint] = record
    return records


def render_debt(records: Iterable[DebtRecord]) -> str:
    """Write the register in one canonical order so a review shows only real changes."""
    blocks = [_HEADER + f"schema = {SCHEMA}\n"]
    for record in sorted(records):
        blocks.append(
            "[[debt]]\n"
            + "".join(
                f"{name} = {json.dumps(value, ensure_ascii=False)}\n"
                for name, value in (
                    ("fingerprint", record.fingerprint),
                    ("path", record.path),
                    ("dependency", record.dependency),
                    ("scope", record.scope),
                    ("expression", record.expression),
                    ("phase", record.phase),
                    ("reason", record.reason),
                )
            )
            + f"expires = {record.expires.isoformat()}\n"
        )
    return "\n".join(blocks)


def _where(site: SiteIdentity) -> str:
    location = f"{site.line}:{site.column}" if site.column else str(site.line)
    return f"{site.path}:{location} {site.dependency} in {site.scope or 'module scope'}"


def debt_findings(
    records: Mapping[str, DebtRecord],
    sites: Iterable[SiteIdentity],
    base: BaseDebt,
    today: date,
) -> list[str]:
    """Explain every way the source, the register and the merge base disagree."""
    current = {site.fingerprint: site for site in sites}
    findings = [
        f"{_where(site)}: new raw Comfy contact `{site.expression}`. Call the owning "
        "adapter, or add one with its [[interaction]] in host-ownership.toml."
        for fingerprint, site in sorted(current.items(), key=lambda item: item[1])
        if fingerprint not in records
    ]
    for fingerprint, record in sorted(records.items(), key=lambda item: item[1]):
        site = current.get(fingerprint)
        if site is None:
            findings.append(
                f"{record.path} {record.dependency} in {record.scope or 'module scope'}: "
                f"recorded debt {fingerprint} no longer occurs; delete its record."
            )
        elif (record.path, record.dependency, record.scope, record.expression) != (
            site.path,
            site.dependency,
            site.scope,
            site.expression,
        ):
            findings.append(
                f"{_where(site)}: record {fingerprint} describes another site."
            )
        if record.expires < today:
            findings.append(
                f"{record.path} {fingerprint}: the exemption expired on "
                f"{record.expires.isoformat()}; migrate the site in {record.phase}."
            )
    return findings + _growth_findings(records, base)


def _attested(added: Sequence[DebtRecord], base: BaseDebt) -> bool:
    """Accept new records of a newly reviewed kind only for text the base already contained."""
    if not all(record.dependency.startswith(base.newly_reviewed) for record in added):
        return False
    needed = Counter((record.path, record.expression) for record in added)
    for (path, expression), count in needed.items():
        text = base.source(path)
        if text is None or normalized_expression(text).count(expression) < count:
            return False
    return True


def _growth_findings(records: Mapping[str, DebtRecord], base: BaseDebt) -> list[str]:
    """Refuse debt the merge base did not have, unless a new rule found it in base source."""
    findings: list[str] = []
    if base.fingerprints is not None:
        added: dict[tuple[str, str], list[DebtRecord]] = {}
        for fingerprint in sorted(records.keys() - base.fingerprints):
            record = records[fingerprint]
            added.setdefault((record.path, record.expression), []).append(record)
        findings.extend(
            f"{record.path} {record.dependency}: debt {record.fingerprint} was added "
            "after the merge base; debt only shrinks."
            for group in added.values()
            if not _attested(group, base)
            for record in group
        )
        return findings
    groups: dict[tuple[str, str], list[DebtRecord]] = {}
    for record in records.values():
        groups.setdefault((record.path, record.dependency), []).append(record)
    for (path, dependency), group in sorted(groups.items()):
        allowed = base.counts.get(path, {}).get(dependency, 0)
        if len(group) > allowed and not _attested(group, base):
            findings.append(
                f"{path} {dependency}: {len(group)} recorded debt sites, the merge "
                f"base had {allowed}; debt only shrinks."
            )
    return findings


def base_debt(
    register: str | None,
    counts: str | None,
    newly_reviewed: tuple[str, ...] = (),
    source: Callable[[str], str | None] = _absent,
) -> BaseDebt:
    """Read what the merge base recorded, falling back to its counts before the register existed."""
    if register is not None:
        return BaseDebt(frozenset(load_debt(register)), {}, newly_reviewed, source)
    if counts is None:
        raise ValueError(
            f"The merge base records neither {DEBT_FILE} nor {COUNTS_FILE}."
        )
    return BaseDebt(None, json.loads(counts), newly_reviewed, source)


def newly_reviewed_prefixes(current: str, base: str | None) -> tuple[str, ...]:
    """Name the review prefixes the current ownership policy adds to the base's."""
    before = set(tomllib.loads(base).get("review_new_prefixes", [])) if base else set()
    return tuple(sorted(set(tomllib.loads(current)["review_new_prefixes"]) - before))


def pruned(
    records: Mapping[str, DebtRecord], sites: Iterable[SiteIdentity]
) -> list[DebtRecord]:
    """Keep only records whose site still exists, which is the one edit a refresh may make."""
    present = {site.fingerprint for site in sites}
    return [record for fingerprint, record in records.items() if fingerprint in present]


def write_debt(path: Path, records: Iterable[DebtRecord]) -> None:
    """Store the register with LF endings on every platform."""
    path.write_text(render_debt(records), encoding="utf-8", newline="\n")


def review_host_access(
    root: Path,
    support: Path,
    pending: Sequence[Touch],
    observed: frozenset[str],
    *,
    prune: bool,
    today: date,
) -> list[str]:
    """Hold the source to its debt register, and the register and owner policy to the merge base.

    The owner policy may not drop a review prefix, a protected kind or the owner of a live
    dependency; the register may not gain a site. A refresh only deletes records whose site is
    gone.
    """
    register = support / DEBT_FILE
    records = load_debt(register.read_text(encoding="utf-8"))
    sites = site_identities(
        pending, lambda path: (root / path).read_text(encoding="utf-8-sig")
    )
    if prune:
        records = {record.fingerprint: record for record in pruned(records, sites)}
        write_debt(register, records.values())
    base = review_base(root)
    policy = (support / POLICY_FILE).read_text(encoding="utf-8")
    base_policy = base.read((support / POLICY_FILE).relative_to(root).as_posix())
    findings: list[str] = []
    if base_policy is not None:
        try:
            check_legacy_growth(policy, base_policy, observed)
        except ValueError as error:
            findings.append(str(error))
    allowed = base_debt(
        base.read(register.relative_to(root).as_posix()),
        base.read((support / COUNTS_FILE).relative_to(root).as_posix()),
        newly_reviewed_prefixes(policy, base_policy),
        base.read,
    )
    return findings + debt_findings(records, sites, allowed, today)
