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
from collections.abc import Iterable, Mapping, Sequence
from dataclasses import dataclass
from datetime import date
from pathlib import Path

from tools.compatibility.observation import Touch
from tools.compatibility.review_base import review_base
from tools.compatibility.site_identity import SiteIdentity, site_identities

SCHEMA = 1
DEBT_FILE = "host-access-debt.toml"
COUNTS_FILE = "unowned-host-sites.json"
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


@dataclass(frozen=True, slots=True)
class BaseDebt:
    """What the merge base allowed: its register, or before one existed, its per-file counts."""

    fingerprints: frozenset[str] | None
    counts: Mapping[str, Mapping[str, int]]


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
    if base.fingerprints is not None:
        findings.extend(
            f"{records[fingerprint].path} {records[fingerprint].dependency}: debt "
            f"{fingerprint} was added after the merge base; debt only shrinks."
            for fingerprint in sorted(records.keys() - base.fingerprints)
        )
    else:
        counted = Counter(
            (record.path, record.dependency) for record in records.values()
        )
        findings.extend(
            f"{path} {dependency}: {count} recorded debt sites, the merge base had "
            f"{base.counts.get(path, {}).get(dependency, 0)}; debt only shrinks."
            for (path, dependency), count in sorted(counted.items())
            if count > base.counts.get(path, {}).get(dependency, 0)
        )
    return findings


def base_debt(register: str | None, counts: str | None) -> BaseDebt:
    """Read what the merge base recorded, falling back to its counts before the register existed."""
    if register is not None:
        return BaseDebt(frozenset(load_debt(register)), {})
    if counts is None:
        raise ValueError(
            f"The merge base records neither {DEBT_FILE} nor {COUNTS_FILE}."
        )
    return BaseDebt(None, json.loads(counts))


def pruned(
    records: Mapping[str, DebtRecord], sites: Iterable[SiteIdentity]
) -> list[DebtRecord]:
    """Keep only records whose site still exists, which is the one edit a refresh may make."""
    present = {site.fingerprint for site in sites}
    return [record for fingerprint, record in records.items() if fingerprint in present]


def write_debt(path: Path, records: Iterable[DebtRecord]) -> None:
    """Store the register with LF endings on every platform."""
    path.write_text(render_debt(records), encoding="utf-8", newline="\n")


def review_host_debt(
    root: Path, support: Path, pending: Sequence[Touch], *, prune: bool, today: date
) -> list[str]:
    """Compare the pending sites with the register and the register with the merge base."""
    register = support / DEBT_FILE
    records = load_debt(register.read_text(encoding="utf-8"))
    sites = site_identities(
        pending, lambda path: (root / path).read_text(encoding="utf-8-sig")
    )
    if prune:
        records = {record.fingerprint: record for record in pruned(records, sites)}
        write_debt(register, records.values())
    base = review_base(root)
    allowed = base_debt(
        base.read(register.relative_to(root).as_posix()),
        base.read((support / COUNTS_FILE).relative_to(root).as_posix()),
    )
    return debt_findings(records, sites, allowed, today)
