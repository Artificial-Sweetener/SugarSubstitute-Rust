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
"""Prove raw Comfy contact has no allowance: every unowned site fails, in every file."""

from __future__ import annotations

import re
import subprocess
from pathlib import Path

import pytest

from tools.compatibility.inventory import SUPPORT
from tools.compatibility.observation import Touch
from tools.compatibility.ownership import OwnedInteraction, pending_entries
from tools.compatibility.raw_contact import raw_contact_findings, review_raw_contact
from tools.compatibility.review_base import (
    BASE_VARIABLE,
    REPOSITORY_VARIABLE,
    review_base,
)

POLICY = (
    'review_new_prefixes = ["host transport ", "typed host member "]\n'
    '[[interaction]]\nname = "logs"\nowner = "queue.ts"\n'
    'dependencies = ["host transport addEventListener logs"]\n'
)
LOGS = Touch("queue.ts", 1, "host transport", "addEventListener logs")
OWNER = OwnedInteraction("logs", "queue.ts", "Follow the log feed.", ("t.py::t",))
STATUS = Touch(
    "console.ts",
    2,
    "host transport",
    "addEventListener status",
    column=5,
    enclosing="Console.listen",
)


def git(repository: Path, *arguments: str) -> str:
    return subprocess.run(
        ["git", "-C", str(repository), *arguments],
        capture_output=True,
        encoding="utf-8",
        check=True,
    ).stdout.strip()


def committed(tmp_path: Path, monkeypatch: pytest.MonkeyPatch) -> tuple[Path, Path]:
    """Commit a component whose base already holds the policy and a raw contact."""
    component = tmp_path / "Sugar"
    support = component / "support"
    support.mkdir(parents=True)
    (support / "host-ownership.toml").write_text(POLICY, encoding="utf-8")
    for name in ("queue.ts", "console.ts"):
        (component / name).write_text("api.addEventListener(name, on);\n")
    git(tmp_path, "init", "-q")
    git(tmp_path, "add", ".")
    git(tmp_path, "-c", "user.name=t", "-c", "user.email=t@t", "commit", "-qm", "base")
    monkeypatch.setenv(REPOSITORY_VARIABLE, str(component))
    monkeypatch.setenv(BASE_VARIABLE, git(tmp_path, "rev-parse", "HEAD"))
    return component, support


def test_each_unowned_site_is_named_once_with_its_remedy() -> None:
    repeated = Touch("console.ts", 2, STATUS.kind, STATUS.assumption, column=5)
    elsewhere = Touch("panel.ts", 9, STATUS.kind, STATUS.assumption)
    assert raw_contact_findings([STATUS, repeated, elsewhere]) == [
        "console.ts:2:5 host transport addEventListener status in Console.listen: "
        "raw Comfy contact. Call the owning adapter, or add one with its "
        "[[interaction]] in host-ownership.toml.",
        "panel.ts:9 host transport addEventListener status: raw Comfy contact. "
        "Call the owning adapter, or add one with its [[interaction]] in "
        "host-ownership.toml.",
    ]
    assert raw_contact_findings([]) == []


def test_a_contact_the_base_already_had_in_an_untouched_file_still_fails(
    tmp_path: Path, monkeypatch: pytest.MonkeyPatch
) -> None:
    """No file is exempt for having held the contact before the change."""
    component, support = committed(tmp_path, monkeypatch)
    assert review_raw_contact(component, support, [LOGS], {}) == [
        "queue.ts:1 host transport addEventListener logs: raw Comfy contact. Call the "
        "owning adapter, or add one with its [[interaction]] in host-ownership.toml."
    ]
    [finding] = review_raw_contact(component, support, [STATUS], {})
    assert finding.startswith("console.ts:2:5 host transport addEventListener status")


def test_owned_and_documented_contact_passes(
    tmp_path: Path, monkeypatch: pytest.MonkeyPatch
) -> None:
    component, support = committed(tmp_path, monkeypatch)
    documented = Touch(
        "panel.ts",
        4,
        "typed host member",
        "ComfyNode.inputs",
        plain_read="ComfyNode.inputs",
    )
    local = Touch("panel.ts", 5, "DOM lookup", '".sc-panel"')
    owners = {f"{LOGS.kind} {LOGS.assumption}": OWNER}
    assert (
        review_raw_contact(component, support, [LOGS, documented, local], owners) == []
    )


@pytest.mark.parametrize(
    ("weakened", "message"),
    [
        (
            POLICY.replace('"host transport ", ', ""),
            r"Removed Comfy ownership checks for \['host transport '\]",
        ),
        (
            POLICY.replace("addEventListener logs", "addEventListener other"),
            "Removed owner of active Comfy dependencies",
        ),
    ],
)
def test_a_change_cannot_pass_by_weakening_the_policy_it_is_reviewed_under(
    tmp_path: Path, monkeypatch: pytest.MonkeyPatch, weakened: str, message: str
) -> None:
    component, support = committed(tmp_path, monkeypatch)
    (support / "host-ownership.toml").write_text(weakened, encoding="utf-8")
    owners = {f"{LOGS.kind} {LOGS.assumption}": OWNER}
    [finding] = review_raw_contact(component, support, [LOGS], owners)
    assert re.search(message, finding)


@pytest.mark.parametrize(
    ("kind", "assumption"),
    [
        ("computed host member", "ComfyNode[key]"),
        ("computed host event", "ComfyApi[name]"),
        ("host type erasure", "ComfyGraph as unknown"),
        ("dynamic host import", "import(path)"),
        ("typed host member", "ComfyCanvas.unreviewedMember"),
        ("host selector or token", ".comfy-unreviewed-landmark"),
        ("module, endpoint or setting", "/scripts/unreviewed.js"),
        ("native request path", "/unreviewed"),
    ],
)
def test_the_reviewed_policy_refuses_each_way_past_an_owner(
    kind: str, assumption: str
) -> None:
    """Drive the repository's own policy, so removing a signature fails here."""
    policy = (SUPPORT / "host-ownership.toml").read_text(encoding="utf-8")
    contact = Touch("frontend/comfyui/ui/feature/New.ts", 12, kind, assumption)
    assert pending_entries(policy, [contact], {}) == [contact]


def test_review_base_reads_component_files_at_the_named_commit(
    tmp_path: Path, monkeypatch: pytest.MonkeyPatch
) -> None:
    component = tmp_path / "Sugar"
    component.mkdir()
    git(tmp_path, "init", "-q")
    (component / "register.toml").write_text("schema = 1\n", encoding="utf-8")
    git(tmp_path, "add", ".")
    git(tmp_path, "-c", "user.name=t", "-c", "user.email=t@t", "commit", "-qm", "base")
    commit = git(tmp_path, "rev-parse", "HEAD")
    (component / "register.toml").write_text("schema = 2\n", encoding="utf-8")
    snapshot = tmp_path / "snapshot"
    snapshot.mkdir()
    monkeypatch.setenv(REPOSITORY_VARIABLE, str(component))
    monkeypatch.setenv(BASE_VARIABLE, commit)
    base = review_base(snapshot)
    assert (base.commit, base.prefix) == (commit, "Sugar/")
    assert base.read("register.toml") == "schema = 1\n"
    assert base.read("missing.toml") is None
    monkeypatch.delenv(BASE_VARIABLE)
    with pytest.raises(ValueError, match="origin/main"):
        review_base(snapshot)
