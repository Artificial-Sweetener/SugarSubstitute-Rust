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
"""Deliver actionable compatibility changes through one repository issue."""

from __future__ import annotations

import hashlib
import json
import re
import subprocess
import tempfile
from collections.abc import Iterator
from pathlib import Path

from contract_cases import contract_for_case, load_contracts

MARKER = "<!-- sugarcubes-upstream-compatibility -->"


def gh(*arguments: str) -> str:
    """Run the issue API in the reporting job only."""
    return subprocess.check_output(
        ["gh", *arguments], text=True, encoding="utf-8", timeout=60
    )


def report_lines(report: str) -> Iterator[str]:
    """Read report structure outside the fenced output supplied by hosts and assertions."""
    for _, line in structure(report):
        yield line


def notification_findings(report: str) -> list[str]:
    """Return the report's concise behavioral differences in reader priority order."""
    sections = (
        "### HTTP route resolution failures",
        "### Checks that diverged from the control",
        "### Measured changes in checks that failed on both hosts",
        "### Changed assertions in checks that already failed on the control",
        "### New SugarCubes browser errors",
        "### Server exceptions involving SugarCubes",
        "### Upstream changes requiring source review",
    )
    grouped: dict[str, list[str]] = {title: [] for title in sections}
    section = ""
    for line in report_lines(report):
        if line.startswith("#"):
            section = line
        elif section in grouped and line.startswith("- **"):
            grouped[section].append(line)
    return list(dict.fromkeys(line for rows in grouped.values() for line in rows))


def source_details(report: str) -> list[str]:
    """Recover a changed capability beyond the source examples selected for the issue overview."""
    rows = []
    browser = ""
    lane = ""
    for line in report_lines(report):
        if line in {"## Chromium", "## Firefox"}:
            browser = line.removeprefix("## ")
            lane = ""
        elif line.startswith("### "):
            lane = line[4:].partition(" · ComfyUI ")[0] if " · ComfyUI " in line else ""
        elif lane and line.startswith(("- Frontend source ", "- Core `")):
            scope = " ".join(filter(None, (browser, lane)))
            rows.append(f"- **{scope}** — {line[2:]}")
    return list(dict.fromkeys(rows))


def notify_issue_change(
    repo: str, number: int, signature: str, body: str, previous_body: str
) -> None:
    """Deliver a changed result once even if a previous run stopped before updating the issue."""
    marker = f"<!-- sugarcubes-upstream-change:{signature} -->"
    previous = gh(
        "api",
        "--paginate",
        f"repos/{repo}/issues/{number}/comments?per_page=100",
        "--jq",
        r'.[] | select(.user.login == "github-actions[bot]") | .body | split("\n")[0] | select(startswith("<!-- sugarcubes-upstream-change:"))',
    ).splitlines()
    if previous[-1:] == [marker]:
        return
    run = next(
        (
            line
            for line in body.splitlines()
            if line.startswith("[Run and failure artifacts](")
        ),
        "",
    )
    message = f"{marker}\nThe upstream comparison changed. The run contains the latest failures and replay evidence."
    earlier = set(notification_findings(previous_body))
    findings = [line for line in notification_findings(body) if line not in earlier]
    if not findings:
        earlier_details = set(source_details(previous_body))
        findings = [row for row in source_details(body) if row not in earlier_details]
    if findings:
        message += "\n\n" + "\n".join(
            row if len(row) <= 1500 else row[:1499] + "…" for row in findings[:4]
        )
        contracts = load_contracts()
        described: set[str] = set()
        for finding in findings[:4]:
            title = finding.removeprefix("- **").partition("** — ")[0]
            rule = contract_for_case(contracts, title)
            if rule is None or rule["id"] in described:
                continue
            described.add(rule["id"])
            owners = ", ".join(f"`Sugar/{owner}`" for owner in rule["owners"])
            message += f"\n\n**{rule['id']}**\n\n{rule['assumption']}\n\n{rule['repair']}\n\n{owners}"
        if len(findings) > 4:
            message += f"\n\n{len(findings) - 4} further changes are in the comparison."
    if run:
        message += f"\n\n{run}"
    with tempfile.TemporaryDirectory() as temporary:
        file = Path(temporary) / "comment.md"
        file.write_text(message, encoding="utf-8")
        gh("issue", "comment", str(number), "--repo", repo, "--body-file", str(file))


def structure(body: str) -> Iterator[tuple[int, str]]:
    """Yield offsets of report lines outside host output and replay examples."""
    fence = ""
    offset = 0
    for raw in body.splitlines(keepends=True):
        line = raw.rstrip("\r\n")
        if fence:
            if line == fence:
                fence = ""
        elif line.startswith("\x60\x60\x60"):
            fence = line[: len(line) - len(line.lstrip("\x60"))]
        else:
            yield offset, line
        offset += len(raw)


def complete_entries(body: str, limit: int) -> str:
    """Stop before the first finding or fenced example that would overflow."""
    boundaries = [
        i for i, line in structure(body) if i and line.startswith(("#", "- "))
    ]
    start = 0
    for end in [*boundaries, len(body)]:
        entry = body[start:end]
        size = len(entry.encode())
        if size > limit:
            if (
                start == 0
                and not entry.startswith(("-", "#", "["))
                and "\x60\x60\x60" not in entry
            ):
                return entry.encode()[:limit].decode(errors="ignore")
            return body[:start]
        limit -= size
        start = end
    return body


def report_excerpt(body: str, limit: int) -> str:
    """Preserve the incident identity, full evidence link and complete replay blocks."""
    if len(body.encode()) <= limit:
        return body
    header = MARKER + "\n" if body.startswith(MARKER + "\n") else ""
    body = body[len(header) :]
    for offset, line in structure(body):
        if line.startswith("[Run and failure artifacts]("):
            body = body[:offset] + body[offset + len(line) :]
            header += line + "\n\n"
            break
    limit -= len(header.encode())
    if limit < 0:
        return ""
    sections = {
        line: i for i, line in structure(body) if line in ("## Chromium", "## Firefox")
    }
    first = sections.get("## Chromium")
    second = sections.get("## Firefox")
    if first is None or second is None or second <= first:
        return header + complete_entries(body, limit)
    prefix = body[:first]
    chromium = "## Chromium\n"
    firefox = "\n## Firefox\n"
    remaining = limit - len((prefix + chromium + firefox).encode())
    if remaining < 0:
        return header + complete_entries(body, limit)
    left = body[first + len(chromium) : second]
    right = body[second + len(firefox) - 1 :]
    left_budget = max(remaining // 2, remaining - len(right.encode()))
    kept = complete_entries(left, left_budget)
    return (
        header
        + prefix
        + chromium
        + kept
        + firefox
        + complete_entries(right, remaining - len(kept.encode()))
    )


ISSUE_TITLE = "SugarCubes upstream compatibility needs attention"


def active_issue(repo: str) -> dict | None:
    """Locate the bot-owned incident shared by the first and final reports."""
    # Read the issue connection directly so the final job can find a just-created incident.
    query = (
        '.[] | select(.pull_request == null and .user.login == "github-actions[bot]"'
        f' and .title == {json.dumps(ISSUE_TITLE)} and ((.body // "") | startswith({json.dumps(MARKER)})))'
        " | {number, body} | @json"
    )
    result = gh(
        "api",
        "--paginate",
        f"repos/{repo}/issues?state=open&per_page=100",
        "--jq",
        query,
    )
    return next(
        (json.loads(line) for line in result.splitlines() if line.strip()), None
    )


def publish_first(body: str, signature: str, repo: str) -> bool:
    """Notify once per confirmed difference while preserving the current full incident."""
    marker = f"<!-- sugarcubes-first:{signature} -->"
    current = active_issue(repo)
    if current:
        if marker in current["body"]:
            return False
        previous = gh(
            "api",
            "--paginate",
            f"repos/{repo}/issues/{current['number']}/comments?per_page=100",
            "--jq",
            '.[] | select(.user.login == "github-actions[bot]") | .body | split("\\n")[0]',
        ).splitlines()
        if marker in previous:
            return False
    with tempfile.TemporaryDirectory() as temporary:
        file = Path(temporary) / "early.md"
        if current:
            file.write_text(marker + "\n" + body, encoding="utf-8")
            gh(
                "issue",
                "comment",
                str(current["number"]),
                "--repo",
                repo,
                "--body-file",
                str(file),
            )
        else:
            file.write_text(MARKER + "\n" + marker + "\n" + body, encoding="utf-8")
            gh(
                "issue",
                "create",
                "--repo",
                repo,
                "--title",
                ISSUE_TITLE,
                "--body-file",
                str(file),
            )
    return True


def publish(body: str, failed: bool, repo: str) -> None:
    """Update the one active incident, or resolve it after a fully green comparison."""
    current = active_issue(repo)
    if not current and not failed:
        return
    comparable = "\n".join(
        line.partition(" · ComfyUI ")[0] if line.startswith("### ") else line
        for line in body.splitlines()
        if line.startswith(
            (
                "### ",
                "**",
                "- **",
                "- Native member ",
                "- Frontend source",
                "- Core",
                "Expected:",
                "Received:",
                "<!-- observations:",
                "Upstream release discovery failed",
            )
        )
    )
    signature = hashlib.sha256(comparable.encode()).hexdigest()
    marker = f"<!-- report:{signature} -->"
    unchanged = bool(current and marker in current["body"])
    clipped = report_excerpt(body, 61000)
    if clipped != body:
        clipped += "\n\nFull comparison and every replay artifact are available from the run linked above."
    issue_body = clipped + "\n" + marker
    if current:
        for line in current["body"].splitlines():
            if re.fullmatch(r"<!-- sugarcubes-first:[0-9a-f]{64} -->", line):
                issue_body += "\n" + line
    if current and current["body"] == issue_body and failed:
        return
    with tempfile.TemporaryDirectory() as temporary:
        file = Path(temporary) / "issue.md"
        file.write_text(issue_body, encoding="utf-8")
        if current:
            if failed and not unchanged:
                notify_issue_change(
                    repo, current["number"], signature, body, current["body"]
                )
            gh(
                "api",
                "--method",
                "PATCH",
                f"repos/{repo}/issues/{current['number']}",
                "-F",
                f"body=@{file}",
            )
            if not failed:
                gh("issue", "close", str(current["number"]), "--repo", repo)
        else:
            gh(
                "issue",
                "create",
                "--repo",
                repo,
                "--title",
                ISSUE_TITLE,
                "--body-file",
                str(file),
            )
