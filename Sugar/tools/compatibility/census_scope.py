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
"""Enumerate the repository's Git-visible files and give each one its reviewed census role.

The census reads Git membership, file bytes and the reviewed declarations only. It never writes
into the checkout, so running it cannot change selection, snapshots or runtime behavior.
"""

from __future__ import annotations

import hashlib
import re
import subprocess
import tomllib
from collections.abc import Iterable, Mapping
from dataclasses import dataclass
from functools import cache
from pathlib import Path, PurePosixPath

# The checks a census declaration may name as its reviewer, with the command that runs each.
REVIEWS: Mapping[str, str] = {
    "census": "npm run census",
    "host-access": "npm run check:host-access",
    "quality": "npm run check",
    "release-tooling": "npm test in .github/release",
    "shipped-form": "python -m tools.compatibility.shipped_form --archive <zip>",
    "substitute-governance": "cargo xtask governance",
}


def known_review(review: object, subject: str) -> str:
    """Return a declared review, refusing one that names no check."""
    if review not in REVIEWS:
        raise ValueError(
            f"Census {subject} names unknown review {review!r}; "
            f"name one of {', '.join(sorted(REVIEWS))}"
        )
    return str(review)


@dataclass(frozen=True)
class Diagnostic:
    """One census discrepancy, actionable without reading the census code."""

    kind: str
    path: str
    detail: str
    review: str


@dataclass(frozen=True)
class Role:
    """A reviewed group of files sharing one review destination and allowed file kinds."""

    name: str
    kind: str
    review: str
    paths: tuple[str, ...]
    extensions: frozenset[str]


@dataclass(frozen=True)
class Membership:
    """The files Git would distribute from this checkout, with their content identities.

    ``blobs`` holds the worktree content as Git would store it, so a file that only differs from
    the committed bytes in line endings keeps the committed identity while ``files`` (SHA-256 of
    the raw bytes) shows the difference. ``staged`` holds the index blob of each tracked file.
    """

    files: Mapping[str, str]
    blobs: Mapping[str, str]
    staged: Mapping[str, str]
    gitlinks: Mapping[str, str]
    untracked: frozenset[str]


def file_kind(path: str) -> str:
    """Name a file's kind by its suffix, or by its whole name when it has none."""
    name = PurePosixPath(path).name
    suffix = PurePosixPath(path).suffix
    return suffix if suffix else name


@cache
def _glob(pattern: str) -> re.Pattern[str]:
    """Compile a repository-relative glob where ``**`` crosses folders and ``*`` does not."""
    expression = ""
    index = 0
    while index < len(pattern):
        if pattern.startswith("**/", index):
            expression, index = expression + "(?:[^/]+/)*", index + 3
        elif pattern.startswith("**", index):
            expression, index = expression + ".*", index + 2
        elif pattern[index] == "*":
            expression, index = expression + "[^/]*", index + 1
        else:
            expression, index = expression + re.escape(pattern[index]), index + 1
    return re.compile(expression + r"\Z")


def matches(path: str, pattern: str) -> bool:
    """Report whether a repository path is covered by one declared glob."""
    return _glob(pattern).match(path) is not None


def load_declarations(path: Path) -> dict[str, object]:
    """Read the reviewed census declarations."""
    return tomllib.loads(path.read_text(encoding="utf-8"))


def declared_roles(declarations: Mapping[str, object]) -> tuple[Role, ...]:
    """Validate and order the declared roles; a role names the check that reviews it."""
    raw = declarations.get("role")
    if not isinstance(raw, list) or not raw:
        raise ValueError("The census declarations name no [[role]]")
    roles: list[Role] = []
    for entry in raw:
        if not isinstance(entry, dict):
            raise ValueError("A census [[role]] must be a table")
        name = str(entry["name"])
        review = known_review(entry["review"], f"role {name}")
        roles.append(
            Role(
                name,
                str(entry["kind"]),
                review,
                tuple(str(pattern) for pattern in entry["paths"]),
                frozenset(str(kind) for kind in entry["extensions"]),
            )
        )
    if len({role.name for role in roles}) != len(roles):
        raise ValueError("Census role names must be unique")
    return tuple(roles)


def assign_roles(
    paths: Iterable[str], roles: tuple[Role, ...]
) -> tuple[dict[str, Role], list[Diagnostic]]:
    """Give each path the first matching role and report unmatched paths and undeclared kinds."""
    assigned: dict[str, Role] = {}
    problems: list[Diagnostic] = []
    for path in sorted(paths):
        role = next((r for r in roles if any(matches(path, p) for p in r.paths)), None)
        if role is None:
            problems.append(
                Diagnostic(
                    "unassigned path",
                    path,
                    "No census role covers this file. Declare its role and the check that reviews it.",
                    "census",
                )
            )
            continue
        assigned[path] = role
        if file_kind(path) not in role.extensions:
            problems.append(
                Diagnostic(
                    "unexpected file kind",
                    path,
                    f"Role {role.name} does not hold {file_kind(path)!r} files. Review the "
                    "new kind's producer and consumer before declaring it.",
                    role.review,
                )
            )
    return assigned, problems


def _git(root: Path, *arguments: str, stdin: str | None = None) -> str:
    """Read Git's view of the checkout without changing the index or worktree."""
    return subprocess.check_output(
        ["git", "-C", str(root), *arguments],
        input=stdin,
        encoding="utf-8",
    )


def repository_membership(root: Path) -> Membership:
    """Enumerate tracked and untracked-unignored files of the whole repository."""
    gitlinks: dict[str, str] = {}
    staged: dict[str, str] = {}
    for row in _git(root, "ls-files", "--cached", "-s", "-z").split("\0"):
        if not row:
            continue
        meta, path = row.split("\t", 1)
        mode, blob = meta.split()[:2]
        if mode == "160000":
            gitlinks[path] = blob
        elif (root / path).is_file():
            staged[path] = blob
    untracked = frozenset(
        path
        for path in _git(
            root, "ls-files", "--others", "--exclude-standard", "-z"
        ).split("\0")
        if path and (root / path).is_file()
    )
    ordered = sorted(set(staged) | untracked)
    hashed = _git(root, "hash-object", "--stdin-paths", stdin="\n".join(ordered))
    blobs = dict(zip(ordered, hashed.split(), strict=True))
    files = {
        path: hashlib.sha256((root / path).read_bytes()).hexdigest() for path in ordered
    }
    return Membership(files, blobs, staged, gitlinks, untracked)


def gitlink_records(
    membership: Membership, declarations: Mapping[str, object]
) -> tuple[dict[str, str], list[Diagnostic]]:
    """Give each pinned submodule its declared review and report undeclared or missing ones."""
    raw = declarations.get("gitlink", [])
    declared = (
        {
            str(entry["path"]): known_review(
                entry["review"], f"gitlink {entry['path']}"
            )
            for entry in raw
            if isinstance(entry, dict)
        }
        if isinstance(raw, list)
        else {}
    )
    problems = [
        Diagnostic(
            "undeclared gitlink",
            path,
            "A pinned submodule entry has no census declaration.",
            "census",
        )
        for path in sorted(set(membership.gitlinks) - set(declared))
    ] + [
        Diagnostic(
            "missing gitlink",
            path,
            "A declared submodule entry is no longer in the index.",
            review,
        )
        for path, review in sorted(declared.items())
        if path not in membership.gitlinks
    ]
    return {p: r for p, r in declared.items() if p in membership.gitlinks}, problems
