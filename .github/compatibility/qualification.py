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
"""Separate evidence acquisition, behavioral failures and advisory changes for one comparison."""

from __future__ import annotations

import json
from dataclasses import asdict, dataclass, field
from pathlib import Path
from typing import Any

from issue_alert import MARKER
from witness import CLAIMED_IN_FULL


@dataclass(frozen=True)
class Regression:
    """Keep expected behavior, observed evidence and repair guidance together."""

    host: str
    browser: str
    scenario: str
    observed: str
    source: str
    expected: str
    owners: list[str]
    repair: str
    replay: str

    def observation(self) -> str:
        """Bound host output in the issue while retaining the full value in JSON."""
        observed = " ".join(self.observed.split()).replace("`", "'")
        return f"`{observed[:650]}` (`{self.source}`)"

    def markdown(self, observations: list[str]) -> str:
        """Summarize the affected behavior without repeating its repair instructions."""
        lines = [
            f"- **{self.scenario}** — {self.host} ({self.browser}). "
            + " · ".join(dict.fromkeys(observations)),
            f"  {self.expected}",
            f"  {self.repair}",
        ]
        if self.owners:
            lines.append(
                "  SugarCubes owners include "
                + ", ".join(f"`Sugar/{o}`" for o in self.owners)
            )
        if self.replay:
            lines.extend(["", "```powershell", self.replay, "```"])
        return "\n".join(lines)


@dataclass
class Qualification:
    """Collect decisions directly from validated evidence, independent of report formatting."""

    regressions: list[Regression] = field(default_factory=list)
    gaps: list[str] = field(default_factory=list)
    unavailable: list[str] = field(default_factory=list)
    # What each host showed about a condition a contract names, kept apart from pass and fail.
    claims: list[dict[str, Any]] = field(default_factory=list)
    hosts: dict[str, dict[str, Any]] = field(default_factory=dict)

    def gap(self, host: str, reason: str) -> None:
        """Identify the missing proof without attributing it to an upstream change."""
        self.gaps.append(f"{host} — {reason}")

    def summary(self, url: str, *, complete: bool, scoped: bool) -> str:
        """Give a scoped verdict and only the evidence that determines it."""
        scope = "selected scenarios" if scoped else "scheduled behavioral contracts"
        verdict = self.verdict(complete)
        lines = [
            MARKER,
            f"## SugarCubes upstream compatibility · {verdict}",
            "",
            f"[Run and failure artifacts]({url})",
            "",
            f"Scope covers the {scope}. See behavior-coverage.md for individual assertions and upstream-review.json for changed dependencies.",
        ]
        if self.hosts:
            lines.extend(
                [
                    "",
                    "| Host and browser | Frontend | Assertions passed | Result |",
                    "| --- | --- | ---: | --- |",
                ]
            )
            for name, info in self.hosts.items():
                passed = info.get("passed")
                counts = (
                    "Incomplete"
                    if passed is None
                    else f"{passed}/{passed + info['failed']}"
                )
                lines.append(
                    f"| {name} | {info['frontend']} | {counts} | {info['status']} |"
                )
        if self.regressions:
            lines.extend(["", "### Checks that diverged from the control", ""])
            grouped: dict[tuple[str, str, str], list[Regression]] = {}
            for item in self.regressions:
                grouped.setdefault((item.host, item.browser, item.scenario), []).append(
                    item
                )
            for group in grouped.values():
                lines.append(
                    group[0].markdown([item.observation() for item in group]) + "\n"
                )
        if not complete or self.gaps:
            lines.extend(["", "### Incomplete qualification", ""])
            lines.extend(f"- {reason}" for reason in dict.fromkeys(self.gaps))
            lines.append(
                "Inspect the comparison artifact and job logs for missing evidence."
            )
        if self.unavailable:
            lines.extend(["", "### Host forms absent on this installation", ""])
            lines.extend(f"- {item}" for item in self.unavailable)
        if withheld := self.withheld():
            lines.extend(["", "### Conditions not exercised", ""])
            lines.extend(withheld)
        return "\n".join(lines)

    def withheld(self) -> list[str]:
        """Name once each condition a pass does not cover: why, or the hosts it holds for."""
        hosts: dict[tuple[str, str, str, str], list[str]] = {}
        for claim in self.claims:
            if claim["mode"] in CLAIMED_IN_FULL:
                continue
            key = (
                claim["contract"],
                claim["claim"],
                claim["mode"],
                claim.get("note", ""),
            )
            hosts.setdefault(key, []).append(f"{claim['host']} ({claim['browser']})")
        return [
            f"- {contract} · {name} · {mode} · "
            + (note or ", ".join(dict.fromkeys(lanes)))
            for (contract, name, mode, note), lanes in hosts.items()
        ]

    def verdict(self, complete: bool) -> str:
        """Preserve confirmed regressions even if another host could not be assessed."""
        if self.regressions:
            return "Incompatible"
        return "Compatible" if complete and not self.gaps else "Inconclusive"

    def write(self, path: Path, *, complete: bool, scoped: bool) -> None:
        """Persist the decision and its limits beside the replay evidence."""
        data = {
            **asdict(self),
            "verdict": self.verdict(complete),
            "complete": complete,
            "scoped": scoped,
        }
        path.write_text(json.dumps(data, indent=2) + "\n", encoding="utf-8")
