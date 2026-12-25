"""Keep the record of compatibility findings a maintainer reviewed, so a run fails only on new ones.

A finding is identified by its kind and what changed, never by the scenario or host that happened
to show it: one reviewed selector change covers every scene and host where it appears. The record
in ``reviewed-findings.json`` holds groups of fingerprints, each with the reason it was reviewed.

Record the unreviewed findings of a downloaded report, one reviewed group at a time::

    python reviewed_findings.py record --evidence <report>/evidence --kind presentation \\
        --match "p-button" --reason "PrimeVue 4 renames the button classes; SugarCubes styles by role"

A finding whose values differ from run to run (element kinds a broad selector reaches at the moment
it is sampled, sub-pixel measurements) is recorded with ``--values-vary``: the group then holds what
changed without its values, the selector or check and its browser, and says so with
``"values": "vary"``.

A backend exception is never recorded in bulk: name it with ``--exception`` and say why it is
ComfyUI's own. It excuses a server error, so its group also names who reviews it and by when
(``--owner``, ``--review-by``), and the record refuses to load once that review is due.
"""

from __future__ import annotations

import argparse
import hashlib
import json
import re
import sys
from dataclasses import dataclass
from datetime import date
from pathlib import Path
from typing import Any

sys.path.insert(0, str(Path(__file__).resolve().parents[2] / "Sugar"))
from tools.compatibility.exclusion import (  # noqa: E402
    Exclusion,
    exclusion_findings,
    read_exclusion,
)

RECORD = Path(__file__).with_name("reviewed-findings.json")
FINDINGS_FILE = "review-findings.json"

THEME_ROLE = "theme-role"
PRESENTATION = "presentation"
COVERAGE_LOSS = "coverage-loss"
UPSTREAM_SOURCE = "upstream-source"
CORE_SIGNATURE = "core-signature"
MEASURED_DRIFT = "measured-drift"
BACKEND_EXCEPTION = "backend-exception"
VALUES_VARY = "vary"
KINDS = frozenset(
    {
        THEME_ROLE,
        PRESENTATION,
        COVERAGE_LOSS,
        UPSTREAM_SOURCE,
        CORE_SIGNATURE,
        MEASURED_DRIFT,
        BACKEND_EXCEPTION,
    }
)


# Identifiers a scenario creates afresh on every run: node UUIDs and Cube definition ids.
RUN_IDENTIFIERS = re.compile(
    r"\b[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}\b|\bsugar-[0-9a-f]{12}-\d+\b"
)


def digest(value: Any) -> str:
    """Identify a value the same way on every run, whatever identifiers the run generated."""
    encoded = json.dumps(value, sort_keys=True, separators=(",", ":"), default=str)
    stable = RUN_IDENTIFIERS.sub("<id>", encoded)
    return hashlib.sha256(stable.encode("utf-8")).hexdigest()[:24]


def fingerprint(kind: str, identity: Any) -> str:
    """Identify one finding by its kind and what changed."""
    return digest([kind, identity])


def steady_fingerprint(kind: str, steady: Any) -> str:
    """Identify one finding by its kind and what changed, whatever values it showed."""
    return digest([kind, VALUES_VARY, steady])


def _exception_review(group: dict[str, Any]) -> Exclusion:
    """Read who reviews an excused backend exception and by when."""
    subject = f"{RECORD.name}: backend exception {group['exception']}"
    try:
        review_by: object = date.fromisoformat(str(group.get("review_by")))
    except ValueError:
        review_by = None
    return read_exclusion(
        subject,
        {"reason": group["reason"], "owner": group.get("owner"), "review_by": review_by},
    )


def load_record(path: Path = RECORD, today: date | None = None) -> dict[str, str]:
    """Return each reviewed fingerprint with the reason it was reviewed.

    Raises:
        ValueError: A group cannot be reviewed as written, or the review of an excused backend
            exception is due.
    """
    if not path.is_file():
        return {}
    data = json.loads(path.read_text(encoding="utf-8"))
    reviewed: dict[str, str] = {}
    excused: list[Exclusion] = []
    for group in data.get("groups", []):
        kind, reason = group.get("kind"), group.get("reason")
        if kind not in KINDS:
            raise ValueError(f"Unknown reviewed finding kind {kind!r}")
        if not isinstance(reason, str) or not reason.strip():
            raise ValueError(f"A reviewed {kind} group has no reason")
        fingerprints = group.get("fingerprints")
        if not isinstance(fingerprints, list) or not fingerprints:
            raise ValueError(f"A reviewed {kind} group lists no findings")
        if kind == BACKEND_EXCEPTION:
            if not group.get("exception"):
                raise ValueError("A reviewed backend exception must be named")
            excused.append(_exception_review(group))
        elif {"owner", "review_by"} & set(group):
            raise ValueError(f"A reviewed {kind} group is bound to its findings, not a date")
        if group.get("values", VALUES_VARY) != VALUES_VARY or (
            kind == BACKEND_EXCEPTION and "values" in group
        ):
            raise ValueError(f"A reviewed {kind} group has invalid values {group['values']!r}")
        for value in fingerprints:
            if not isinstance(value, str) or not re.fullmatch(r"[0-9a-f]{24}", value):
                raise ValueError(f"Invalid reviewed fingerprint {value!r}")
            reviewed[value] = reason
    if overdue := exclusion_findings(excused, today or date.today()):
        raise ValueError("\n".join(overdue))
    return reviewed


@dataclass(frozen=True)
class Finding:
    kind: str
    identity: Any
    summary: str
    steady: Any = None

    @property
    def fingerprint(self) -> str:
        return fingerprint(self.kind, self.identity)

    @property
    def steady_fingerprint(self) -> str | None:
        return None if self.steady is None else steady_fingerprint(self.kind, self.steady)


class ReviewLedger:
    """Collect one host's review findings and say which are not yet reviewed."""

    def __init__(self, reviewed: dict[str, str]):
        self.reviewed = reviewed
        self.findings: dict[str, Finding] = {}

    def observe(self, kind: str, identity: Any, summary: str, steady: Any = None) -> bool:
        """Record a finding; true when it still needs review.

        ``steady`` is what changed without its values, for findings whose values can differ
        between runs; a group recorded with varying values matches it.
        """
        if kind not in KINDS:
            raise ValueError(f"Unknown finding kind {kind!r}")
        finding = Finding(kind, identity, summary, steady)
        self.findings.setdefault(finding.fingerprint, finding)
        return self.reason(finding) is None

    def reason(self, finding: Finding) -> str | None:
        """Return why a finding was reviewed, or None when it was not."""
        exact = self.reviewed.get(finding.fingerprint)
        if exact is not None or finding.steady_fingerprint is None:
            return exact
        return self.reviewed.get(finding.steady_fingerprint)

    def unreviewed(self, kind: str | None = None) -> list[Finding]:
        return [
            finding
            for finding in self.findings.values()
            if self.reason(finding) is None and (kind is None or finding.kind == kind)
        ]

    def write(self, location: Path) -> None:
        """Write every finding of this host with whether it was reviewed."""
        path = location / FINDINGS_FILE
        if not self.findings:
            path.unlink(missing_ok=True)
            return
        rows = [
            {
                "kind": finding.kind,
                "fingerprint": key,
                "summary": finding.summary,
                "identity": finding.identity,
                "steady": finding.steady_fingerprint,
                "reviewed": self.reason(finding),
            }
            for key, finding in sorted(
                self.findings.items(), key=lambda item: (item[1].kind, item[1].summary)
            )
        ]
        path.write_text(json.dumps(rows, indent=2), encoding="utf-8")


def unreviewed_in(
    evidence: Path,
    kind: str,
    match: str | None,
    reviewed: dict[str, str],
    values_vary: bool = False,
) -> dict[str, str]:
    """Collect the findings of one kind across every host of a report that the record lacks.

    With ``values_vary`` each finding is keyed by what changed without its values, and findings
    that have no such identity are left out.
    """
    pattern = re.compile(match) if match else None
    found: dict[str, str] = {}
    for path in sorted(evidence.glob(f"*/{FINDINGS_FILE}")):
        for row in json.loads(path.read_text(encoding="utf-8")):
            steady = row.get("steady")
            if row["kind"] != kind or row["fingerprint"] in reviewed or steady in reviewed:
                continue
            if pattern and not pattern.search(row["summary"]):
                continue
            key = steady if values_vary else row["fingerprint"]
            if key:
                found.setdefault(key, row["summary"])
    return found


def record(
    evidence: Path,
    kind: str,
    reason: str,
    match: str | None = None,
    exception: str | None = None,
    path: Path = RECORD,
    values_vary: bool = False,
    owner: str | None = None,
    review_by: str | None = None,
) -> int:
    """Add one reviewed group of the report's matching unreviewed findings to the record."""
    if kind not in KINDS:
        raise ValueError(f"Unknown finding kind {kind!r}")
    if not reason.strip():
        raise ValueError("A reviewed group needs its reason")
    if kind == BACKEND_EXCEPTION:
        if not exception:
            raise ValueError("Name the backend exception ComfyUI owns with --exception")
        if values_vary:
            raise ValueError("A backend exception is recorded by name, never by varying values")
        match = re.escape(exception)
    found = unreviewed_in(evidence, kind, match, load_record(path), values_vary)
    if not found:
        return 0
    data = (
        json.loads(path.read_text(encoding="utf-8"))
        if path.is_file()
        else {"groups": []}
    )
    group: dict[str, Any] = {"kind": kind, "reason": reason.strip()}
    if exception:
        group["exception"] = exception
    if kind == BACKEND_EXCEPTION:
        group["owner"] = owner
        group["review_by"] = review_by
        _exception_review(group)
    if values_vary:
        group["values"] = VALUES_VARY
    group["fingerprints"] = sorted(found)
    data["groups"].append(group)
    path.write_text(json.dumps(data, indent=2) + "\n", encoding="utf-8", newline="\n")
    load_record(path)
    return len(found)


def main() -> None:
    parser = argparse.ArgumentParser(description=__doc__)
    commands = parser.add_subparsers(dest="command", required=True)
    add = commands.add_parser("record", help="record one reviewed group")
    add.add_argument("--evidence", required=True, type=Path)
    add.add_argument("--kind", required=True, choices=sorted(KINDS))
    add.add_argument("--reason", required=True)
    add.add_argument("--match", help="regular expression the finding summary must contain")
    add.add_argument("--exception", help="the backend exception ComfyUI owns")
    add.add_argument("--owner", help="who reviews the excused backend exception")
    add.add_argument("--review-by", help="the date that review is due, YYYY-MM-DD")
    add.add_argument(
        "--values-vary",
        action="store_true",
        help="record what changed without its values, which differ from run to run",
    )
    listing = commands.add_parser("list", help="count unreviewed findings by kind")
    listing.add_argument("--evidence", required=True, type=Path)
    listing.add_argument("--kind", choices=sorted(KINDS))
    arguments = parser.parse_args()
    if arguments.command == "record":
        count = record(
            arguments.evidence,
            arguments.kind,
            arguments.reason,
            arguments.match,
            arguments.exception,
            values_vary=arguments.values_vary,
            owner=arguments.owner,
            review_by=arguments.review_by,
        )
        print(f"Recorded {count} reviewed {arguments.kind} findings.")
    else:
        reviewed = load_record()
        for kind in [arguments.kind] if arguments.kind else sorted(KINDS):
            found = unreviewed_in(arguments.evidence, kind, None, reviewed)
            if found:
                print(f"{kind}: {len(found)} unreviewed")
            if arguments.kind:
                for summary in sorted(found.values()):
                    print(f"  {summary}")


if __name__ == "__main__":
    main()
