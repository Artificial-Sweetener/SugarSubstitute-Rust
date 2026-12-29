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
"""Choose the reference images and dumps a host is compared with.

The pinned control owns the references. A newer ComfyUI frontend can legitimately draw a surface
differently, so a frontend the maintainers reviewed keeps the references that differ from the
control's. A host is compared with the newest reviewed frontend that is not newer than its own,
which makes a difference on an unreviewed frontend an alert against the last reviewed one.
"""

from __future__ import annotations

import filecmp
import json
import shutil
from pathlib import Path

SUPPORT = Path("tests/comfy_contract/support")
CONTROL_REFERENCES = SUPPORT / "reference-images"
REVIEWED_REFERENCES = SUPPORT / "reviewed-reference-images"
REVIEWED_HOSTS = SUPPORT / "reviewed-hosts.json"
CONTROL_HELD_PREFIXES = ("frame-", "card-look-")
# A reviewed second render of a reference, accepted beside it (see expectAppearance).
ALTERNATE_SUFFIX = "-alternate.png"


def version_key(version: str) -> tuple[int, ...]:
    """Order release versions numerically; a part that is not a number orders first."""
    return tuple(int(part) if part.isdigit() else -1 for part in version.split("."))


def reviewed_hosts(root: Path) -> list[dict[str, str]]:
    """Read the hosts whose frontend the maintainers reviewed, each pinned to one core commit."""
    document = json.loads((root / REVIEWED_HOSTS).read_text(encoding="utf-8"))
    hosts = document.get("hosts") if isinstance(document, dict) else None
    if not isinstance(hosts, list):
        raise ValueError(f"{REVIEWED_HOSTS} must hold a list of hosts")
    reviewed: list[dict[str, str]] = []
    for host in hosts:
        if (
            not isinstance(host, dict)
            or not isinstance(host.get("core"), str)
            or not isinstance(host.get("frontend"), str)
        ):
            raise ValueError(
                f"{REVIEWED_HOSTS} hosts need a core commit and a frontend"
            )
        reviewed.append({"core": host["core"], "frontend": host["frontend"]})
    return reviewed


def reviewed_frontend(
    frontend: str, control_frontend: str, hosts: list[dict[str, str]]
) -> str | None:
    """Name the newest reviewed frontend a host is compared with, or none for the control's own."""
    running = version_key(frontend)
    candidates = [
        host["frontend"]
        for host in hosts
        if version_key(control_frontend) < version_key(host["frontend"]) <= running
    ]
    return max(candidates, key=version_key) if candidates else None


def is_reviewed_host(identity: dict[str, str], hosts: list[dict[str, str]]) -> bool:
    """Tell whether a host is exactly one the maintainers reviewed."""
    return any(
        identity.get("core") == host["core"]
        and identity.get("frontend") == host["frontend"]
        for host in hosts
    )


def is_control_held(name: Path) -> bool:
    """Tell whether a reference defines a look every host must keep, whatever its frontend draws.

    The Substitute Frame's references (`frame-*`) and the measured cards, prompts and settings of
    SugarCubes' own styles (`card-look-*`) are the accepted look on every ComfyUI version, so a
    newer host is always compared with the control's and never stores its own.
    """
    return name.name.startswith(CONTROL_HELD_PREFIXES)


def merged_references(root: Path, frontend: str, target: Path) -> Path:
    """Lay the control's references under those reviewed for one frontend, per browser."""
    shutil.copytree(root / CONTROL_REFERENCES, target)
    reviewed = root / REVIEWED_REFERENCES / frontend
    if reviewed.is_dir():
        shutil.copytree(
            reviewed,
            target,
            dirs_exist_ok=True,
            ignore=lambda _, names: [
                name for name in names if is_control_held(Path(name))
            ],
        )
        _drop_replaced_alternates(reviewed, target)
    return target


def _drop_replaced_alternates(reviewed: Path, merged: Path) -> None:
    """Remove each control alternate whose primary reference the reviewed host replaced.

    An alternate is a second accepted render of the primary it stands beside. Once a host has its
    own reviewed primary, the control's alternate shows the control's look rather than this
    host's, so only an alternate reviewed for the host itself may accompany that primary.
    """
    for primary in reviewed.rglob("*.png"):
        name = primary.relative_to(reviewed)
        if name.name.endswith(ALTERNATE_SUFFIX) or is_control_held(name):
            continue
        alternate = name.with_name(name.stem + ALTERNATE_SUFFIX)
        if not (reviewed / alternate).is_file():
            (merged / alternate).unlink(missing_ok=True)


def keep_reviewed_changes(merged: Path, root: Path, frontend: str) -> list[str]:
    """Store what a reviewed host captured differently from the control, and nothing else.

    A capture equal to the control's reference is not stored, and a stored one that has become
    equal is removed, so the reviewed set stays exactly the differences.
    """
    control = root / CONTROL_REFERENCES
    reviewed = root / REVIEWED_REFERENCES / frontend
    changed: list[str] = []
    for captured in sorted(path for path in merged.rglob("*") if path.is_file()):
        name = captured.relative_to(merged)
        if is_control_held(name):
            continue
        baseline = control / name
        stored = reviewed / name
        if baseline.is_file() and filecmp.cmp(captured, baseline, shallow=False):
            if stored.is_file():
                stored.unlink()
                changed.append(name.as_posix())
            continue
        if stored.is_file() and filecmp.cmp(captured, stored, shallow=False):
            continue
        stored.parent.mkdir(parents=True, exist_ok=True)
        shutil.copyfile(captured, stored)
        changed.append(name.as_posix())
    return changed
