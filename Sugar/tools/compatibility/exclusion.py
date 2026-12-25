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
"""Hold everything a register excludes from proof to a named owner and a review date.

A register excludes something when it records a required proof that no check supplies: a
capability no contract proves, a condition no scenario exercises, a served route nothing in the
repository requests. Each exclusion says why, who reviews it and by when. The host-access check
fails once that date has passed, and refuses a date further ahead than one year, so an exclusion
is reviewed again or proven and never simply kept.
"""

from __future__ import annotations

from collections.abc import Iterable, Mapping
from dataclasses import dataclass
from datetime import date, timedelta

FIELDS = frozenset({"reason", "owner", "review_by"})
HORIZON = timedelta(days=366)


@dataclass(frozen=True, slots=True)
class Exclusion:
    """Why one subject is excluded from proof, who reviews it and by when."""

    subject: str
    reason: str
    owner: str
    review_by: date


def read_exclusion(subject: str, table: object) -> Exclusion:
    """Read one exclusion, refusing a shape that names no reason, owner or review date."""
    if not isinstance(table, Mapping) or set(table) != FIELDS:
        raise ValueError(
            f"{subject}: an exclusion gives exactly its reason, owner and review_by"
        )
    reason, owner, review_by = table["reason"], table["owner"], table["review_by"]
    for field, value in (("reason", reason), ("owner", owner)):
        if not isinstance(value, str) or not value.strip():
            raise ValueError(f"{subject}: an exclusion states its {field}")
    # TOML reads a bare date as `date` and a date with a time as its `datetime` subclass.
    if type(review_by) is not date:
        raise ValueError(f"{subject}: review_by is a date, written YYYY-MM-DD")
    return Exclusion(subject, reason, owner, review_by)


def exclusion_findings(exclusions: Iterable[Exclusion], today: date) -> list[str]:
    """Name every exclusion whose review is due or is set further ahead than the horizon."""
    findings: list[str] = []
    for exclusion in sorted(exclusions, key=lambda item: item.subject):
        due = exclusion.review_by.isoformat()
        if exclusion.review_by < today:
            findings.append(
                f"{exclusion.subject}: the review of this exclusion was due on {due} "
                f"({exclusion.owner}). Prove it and remove the exclusion, or review it "
                "again and set the next date."
            )
        elif exclusion.review_by > today + HORIZON:
            findings.append(
                f"{exclusion.subject}: review_by {due} is more than a year ahead. "
                "Set a date within a year."
            )
    return findings
