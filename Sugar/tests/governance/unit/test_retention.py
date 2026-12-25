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
"""Verify a change cannot lower the proof or the review its base commit had."""

from __future__ import annotations

import subprocess
from pathlib import Path

import pytest

from tools.compatibility.api_reference import (
    DOCUMENTED_FILE,
    documented_api,
    load_documented,
)
from tools.compatibility.inventory import SUPPORT
from tools.compatibility.observation import Touch
from tools.compatibility.ownership import OwnedInteraction
from tools.compatibility.retention import (
    dropped_outcomes,
    existing_tests,
    fixture_findings,
    review_retention,
    self_documented,
    uncited_fixtures,
    widened_classes,
)
from tools.compatibility.review_base import BASE_VARIABLE, REPOSITORY_VARIABLE

LOGS = "host transport addEventListener logs"
STATUS = "host transport addEventListener status"
FOLLOWS = "tests/test_queue.py::test_follows_the_log_feed"
RECOVERS = "tests/test_queue.py::test_recovers_after_a_dropped_feed"
TESTS = "def test_follows_the_log_feed(): ...\ndef test_recovers_after_a_dropped_feed(): ...\n"


def interaction(name: str, dependencies: list[str], fixtures: list[str]) -> str:
    return (
        f'[[interaction]]\nname = "{name}"\nowner = "queue.ts"\n'
        f"dependencies = {dependencies!r}\nfixtures = {fixtures!r}\n"
    ).replace("'", '"')


OWNERSHIP = interaction("logs", [LOGS, STATUS], [FOLLOWS, RECOVERS])


def capability(required: list[str], name: str = "follow-logs") -> str:
    return (
        f'[[capability]]\nid = "{name}"\ninteraction = "logs"\n'
        f"outcomes.required = {required!r}\n"
    ).replace("'", '"')


CLASSES = """\
schema = 1

[[class]]
id = "surface-query"
kinds = ["DOM lookup"]
meaning = "A selector that spells no Comfy element."
held_by = "The module's tests."
"""
LISTED = CLASSES + '\n[class.sites]\n"panel.ts" = ["DOM lookup \'input\'"]\n'
DOCUMENTED = """\
schema = 1

[[members]]
receiver = "ComfyNode"
source = "https://docs.comfy.org/custom-nodes/js/javascript_objects_and_hijacking"
data = ["id"]
"""
READS_ID = Touch(
    "card.ts", 3, "typed host member", "ComfyNode.id", plain_read="ComfyNode.id"
)
READS_TITLE = Touch(
    "card.ts",
    4,
    "typed host member",
    "ComfyNode.title",
    plain_read="ComfyNode.title",
    column=7,
)


def test_a_test_that_still_exists_stays_cited_by_the_owner_of_what_it_proved(
    tmp_path: Path,
) -> None:
    (tmp_path / "tests").mkdir()
    (tmp_path / "tests/test_queue.py").write_text(TESTS, encoding="utf-8")
    uncited = uncited_fixtures(
        OWNERSHIP, interaction("logs", [LOGS, STATUS], [FOLLOWS])
    )
    assert uncited == {("logs", RECOVERS): LOGS}
    assert fixture_findings(uncited, existing_tests(tmp_path, {RECOVERS})) == [
        f"host-ownership.toml: 'logs' no longer cites {RECOVERS}, which still exists and "
        f"proved '{LOGS}' at the base. Cite it again; a test that proves the dependency "
        "no longer is deleted, not left uncited."
    ]


def test_a_deleted_or_renamed_test_and_a_dependency_moved_with_its_proof_pass(
    tmp_path: Path,
) -> None:
    (tmp_path / "tests").mkdir()
    (tmp_path / "tests/test_queue.py").write_text(
        "def test_follows_the_log_feed(): ...\n", encoding="utf-8"
    )
    renamed = uncited_fixtures(
        OWNERSHIP, interaction("logs", [LOGS, STATUS], [FOLLOWS])
    )
    assert fixture_findings(renamed, existing_tests(tmp_path, {RECOVERS})) == []
    assert existing_tests(tmp_path, {"tests/test_gone.py::test_anything"}) == set()
    moved = interaction("logs", [LOGS], [FOLLOWS, RECOVERS]) + interaction(
        "status", [STATUS], [RECOVERS, FOLLOWS]
    )
    assert uncited_fixtures(OWNERSHIP, moved) == {}
    assert (
        uncited_fixtures(OWNERSHIP, interaction("logs", [LOGS], [FOLLOWS, RECOVERS]))
        == {}
    )


def test_a_contract_that_still_exists_stays_required_by_its_capability() -> None:
    before = capability(["native-queue", "queue-order"])
    renamed = capability(["native-queue"], "follow-log-feed")
    alias = '[[alias]]\nid = "follow-logs"\ncanonical = "follow-log-feed"\n'
    finding = (
        "host-capabilities.toml: {} no longer requires queue-order, a contract that still "
        "exists and proved it at the base. Require it again; an outcome is retired with "
        "its contract."
    )
    contracts = {"native-queue", "queue-order"}
    assert dropped_outcomes(before, capability(["native-queue"]), contracts) == [
        finding.format("follow-logs")
    ]
    assert dropped_outcomes(before, renamed + alias, contracts) == [
        finding.format("follow-log-feed")
    ]
    assert dropped_outcomes(before, renamed, contracts) == [
        finding.format("follow-log-feed")
    ]
    unproven = capability([]) + 'unproven.reason = "No host runs it."\n'
    assert len(dropped_outcomes(before, unproven, contracts)) == 2


def test_a_retired_contract_and_an_added_outcome_pass() -> None:
    before = capability(["native-queue", "queue-order"])
    assert (
        dropped_outcomes(before, capability(["native-queue"]), {"native-queue"}) == []
    )
    more = capability(["native-queue", "queue-order", "queue-progress"])
    assert dropped_outcomes(before, more, {"native-queue", "queue-order"}) == []


def test_a_kind_reviewed_site_by_site_cannot_become_covered_outright() -> None:
    assert widened_classes(LISTED, CLASSES) == [
        "reviewed-contact.toml: surface-query covers every 'DOM lookup', which the base "
        "reviewed site by site. List its reviewed sites."
    ]
    assert widened_classes(LISTED, LISTED) == []
    assert widened_classes(CLASSES, CLASSES) == []


def test_a_documented_entry_cannot_excuse_a_use_in_the_change_that_adds_it() -> None:
    before = load_documented(DOCUMENTED)
    after = load_documented(DOCUMENTED.replace('["id"]', '["id", "title"]'))
    assert self_documented(before, after, [READS_ID, READS_TITLE, READS_TITLE], {}) == [
        "card.ts:4:7 typed host member ComfyNode.title: documented-api.toml gained data "
        "ComfyNode.title in the change that relies on it. Land the entry, reviewed "
        "against its source, in a change of its own first."
    ]
    assert self_documented(after, after, [READS_ID, READS_TITLE], {}) == []
    owner = OwnedInteraction("title", "card.ts", "Read the title.", ("t.py::t",))
    owners = {"typed host member ComfyNode.title": owner}
    assert self_documented(before, after, [READS_TITLE], owners) == []


def test_the_documented_register_states_a_published_source_for_every_record() -> None:
    with pytest.raises(ValueError, match="https source"):
        load_documented(DOCUMENTED.replace("https://", "notes://"))
    with pytest.raises(ValueError, match="https source"):
        load_documented(DOCUMENTED + 'reviewed = "yes"\n')
    with pytest.raises(ValueError, match="unsupported schema or table"):
        load_documented(DOCUMENTED + '[[selector]]\nname = ".pi"\n')
    api = documented_api()
    assert api == load_documented(
        (SUPPORT / DOCUMENTED_FILE).read_text(encoding="utf-8")
    )
    assert api.excuses(READS_ID) == "data ComfyNode.id"
    assert api.member_source("ComfyNode", "addWidget") == api.sources["ComfyNode"]
    assert api.member_source("ComfyNode", "undocumentedMember") is None


def git(repository: Path, *arguments: str) -> str:
    return subprocess.run(
        ["git", "-C", str(repository), *arguments],
        capture_output=True,
        encoding="utf-8",
        check=True,
    ).stdout.strip()


def test_the_review_compares_each_register_the_base_holds_and_skips_one_it_lacks(
    tmp_path: Path, monkeypatch: pytest.MonkeyPatch
) -> None:
    component = tmp_path / "Sugar"
    support = component / "support"
    support.mkdir(parents=True)
    (component / "tests").mkdir()
    (component / "tests/test_queue.py").write_text(TESTS, encoding="utf-8")
    (support / "host-ownership.toml").write_text(OWNERSHIP, encoding="utf-8")
    (support / "reviewed-contact.toml").write_text(LISTED, encoding="utf-8")
    (support / DOCUMENTED_FILE).write_text(DOCUMENTED, encoding="utf-8")
    git(tmp_path, "init", "-q")
    git(tmp_path, "add", ".")
    git(tmp_path, "-c", "user.name=t", "-c", "user.email=t@t", "commit", "-qm", "base")
    monkeypatch.setenv(REPOSITORY_VARIABLE, str(component))
    monkeypatch.setenv(BASE_VARIABLE, git(tmp_path, "rev-parse", "HEAD"))
    (support / "host-capabilities.toml").write_text(capability([]), encoding="utf-8")
    assert review_retention(component, support, [READS_ID], {}) == []

    (support / "host-ownership.toml").write_text(
        interaction("logs", [LOGS, STATUS], [FOLLOWS]), encoding="utf-8"
    )
    (support / "reviewed-contact.toml").write_text(CLASSES, encoding="utf-8")
    findings = review_retention(component, support, [READS_ID], {})
    assert [finding.split(":")[0] for finding in findings] == [
        "host-ownership.toml",
        "reviewed-contact.toml",
    ]
