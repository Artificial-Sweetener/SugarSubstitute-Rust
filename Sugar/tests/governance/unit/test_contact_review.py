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
"""Prove no observation is left unexplained: each has an owner, documented status or a class."""

from __future__ import annotations

from pathlib import Path

import pytest

from tools.compatibility.contact_review import (
    REVIEW_FILE,
    classify,
    contact_findings,
    load_classes,
    policy_conflicts,
    render_classes,
    review_contact,
)
from tools.compatibility.inventory import SUPPORT
from tools.compatibility.observation import Touch
from tools.compatibility.ownership import OwnedInteraction

POLICY = (
    'protected_kinds = ["host private member"]\n'
    'review_new_prefixes = ["host transport ", "host selector or token .comfy"]\n'
    '[[interaction]]\nname = "logs"\nowner = "queue.ts"\n'
    'dependencies = ["host transport addEventListener logs"]\n'
)
REGISTER = """\
schema = 1

[[class]]
id = "product-route"
kinds = ["extension request path"]
meaning = "A request to a route the pack registers."
held_by = "registered-route-handlers.json"

[[class]]
id = "surface-query"
kinds = ["DOM lookup", "host selector or token"]
meaning = "A selector that spells no Comfy element."
held_by = "The module's tests."

[class.sites]
"panel.ts" = ["DOM lookup 'input'"]
"""
OWNER = OwnedInteraction("logs", "queue.ts", "Follow the log feed.", ("t.py::t",))
OWNED = Touch("queue.ts", 1, "host transport", "addEventListener logs")
ROUTE = Touch("client.ts", 3, "extension request path", "/sugarcubes/cubes")
INPUT = Touch("panel.ts", 7, "DOM lookup", "'input'", column=9)


def support(tmp_path: Path, register: str = REGISTER) -> Path:
    (tmp_path / "host-ownership.toml").write_text(POLICY, encoding="utf-8")
    (tmp_path / REVIEW_FILE).write_text(register, encoding="utf-8")
    return tmp_path


def review(tmp_path: Path, *entries: Touch, write: bool = False) -> list[str]:
    owners = {"host transport addEventListener logs": OWNER}
    return review_contact(tmp_path, entries, owners, write=write)


def test_owned_and_classed_observations_pass(tmp_path: Path) -> None:
    assert review(support(tmp_path), OWNED, ROUTE, INPUT, INPUT) == []


def test_an_observation_no_class_accounts_for_fails_with_its_remedy(
    tmp_path: Path,
) -> None:
    new_site = Touch("dock.ts", 4, "DOM lookup", "'.batch-count'", column=3)
    new_kind = Touch("dock.ts", 9, "host layout probe", "offsetParent")
    assert review(support(tmp_path), INPUT, new_site, new_site, new_kind) == [
        "dock.ts:4:3 DOM lookup '.batch-count': unexplained Comfy contact. Give it an "
        "owner in host-ownership.toml, or list it under surface-query in "
        "reviewed-contact.toml once it is reviewed.",
        "dock.ts:9 host layout probe offsetParent: unexplained Comfy contact. Give it an "
        "owner in host-ownership.toml, or add the class that explains its kind to "
        "reviewed-contact.toml.",
    ]


def test_a_reviewed_site_does_not_cover_the_same_query_in_another_file(
    tmp_path: Path,
) -> None:
    elsewhere = Touch("card.ts", 2, INPUT.kind, INPUT.assumption)
    findings = review(support(tmp_path), INPUT, elsewhere)
    assert [finding.split(":")[0] for finding in findings] == ["card.ts"]


def test_a_listed_site_that_is_gone_fails_and_a_refresh_deletes_only_it(
    tmp_path: Path,
) -> None:
    listed = REGISTER + '"menu.ts" = ["DOM lookup \'li\'", "DOM lookup \'ul\'"]\n'
    folder = support(tmp_path, listed)
    kept = Touch("menu.ts", 1, "DOM lookup", "'ul'")
    unlisted = Touch("dock.ts", 4, "DOM lookup", "'.batch-count'")
    assert review(folder, INPUT, kept) == [
        "reviewed-contact.toml: surface-query lists menu.ts DOM lookup 'li', which no "
        "longer occurs; delete it."
    ]
    assert len(review(folder, INPUT, kept, unlisted, write=True)) == 1
    refreshed = load_classes((folder / REVIEW_FILE).read_text(encoding="utf-8"))
    assert refreshed[1].sites == {
        "panel.ts": frozenset({"DOM lookup 'input'"}),
        "menu.ts": frozenset({"DOM lookup 'ul'"}),
    }
    assert review(folder, INPUT, kept) == []


def test_contact_the_owner_policy_reviews_is_left_to_the_owner_check(
    tmp_path: Path,
) -> None:
    raw = Touch("dock.ts", 4, "host selector or token", ".comfy-menu")
    assert review(support(tmp_path), INPUT, raw) == []


@pytest.mark.parametrize("kind", ["host private member", "host selector or token"])
def test_a_class_cannot_cover_outright_a_kind_the_owner_policy_reviews(
    kind: str,
) -> None:
    classes = load_classes(
        f'schema = 1\n[[class]]\nid = "anything"\nkinds = ["{kind}"]\n'
        'meaning = "m"\nheld_by = "h"\n'
    )
    assert policy_conflicts(classes, POLICY) == [
        f"reviewed-contact.toml: anything covers every {kind!r}, a kind "
        "host-ownership.toml reviews for an owner; list its reviewed sites instead."
    ]


@pytest.mark.parametrize(
    ("register", "problem"),
    [
        ("", "must declare schema = 1"),
        (REGISTER.replace('held_by = "The module\'s tests."\n', ""), "needs held_by"),
        (
            REGISTER.replace('meaning = "A request', 'expires = "P12"\nmeaning = "A'),
            "unknown fields",
        ),
        (
            REGISTER.replace('"DOM lookup", "host', '"extension request path", "host'),
            "belongs to both",
        ),
        (
            REGISTER.replace("DOM lookup 'input'", "host transport send"),
            "none of its kinds",
        ),
        (
            REGISTER + '"menu.ts" = ["DOM lookup \'li\'", "DOM lookup \'li\'"]\n',
            "repeats",
        ),
        (
            REGISTER.replace('"panel.ts" = ["DOM lookup \'input\'"]\n', ""),
            "lists no site",
        ),
    ],
)
def test_a_register_that_cannot_be_read_as_reviewed_answers_is_refused(
    tmp_path: Path, register: str, problem: str
) -> None:
    with pytest.raises(ValueError, match=problem):
        review(support(tmp_path, register), INPUT)


def test_the_register_renders_to_the_form_it_is_read_from() -> None:
    text = (SUPPORT / REVIEW_FILE).read_text(encoding="utf-8")
    assert render_classes(load_classes(text)) == text


def test_the_reviewed_register_holds_every_way_past_it() -> None:
    """A new site of each listed kind, and a new kind, fail under the committed register."""
    classes = load_classes((SUPPORT / REVIEW_FILE).read_text(encoding="utf-8"))
    policy = (SUPPORT / "host-ownership.toml").read_text(encoding="utf-8")
    assert policy_conflicts(classes, policy) == []
    listed = [kind for item in classes if item.sites is not None for kind in item.kinds]
    assert {"DOM lookup", "DOM probe", "host member", "dynamic member"} <= set(listed)
    added = [Touch("frontend/new_feature.ts", 1, kind, "newContact") for kind in listed]
    added.append(Touch("frontend/new_feature.ts", 2, "unclassed kind", "newContact"))
    result = classify(classes, added, {})
    assert list(result.unexplained) == added
    findings = contact_findings(result, classes)
    assert sum("unexplained Comfy contact" in finding for finding in findings) == len(
        added
    )
