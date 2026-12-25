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
"""Prove every served route is accounted for by a fixed request or one reviewed classification.

A route that loses its last fixed request, an entry whose route gains one, and a cited file that
stops naming the address each fail on their own.
"""

from __future__ import annotations

from datetime import date
from pathlib import Path

import pytest

from tools.compatibility.exclusion import Exclusion, exclusion_findings
from tools.compatibility.observation import Touch
from tools.compatibility.route_consumers import (
    RouteConsumer,
    consumer_findings,
    declared_consumers,
    provider_exclusions,
    route_consumers,
)

RECORDED = [
    "GET /sugarcubes/status",
    "DELETE /sugarcubes",
    "GET /sugarcubes/saving/settings",
    "POST /sugarcubes/saving/settings",
    "GET /sugarcubes/v1/items/{item_id}/preview",
    "GET /sugarcubes/assets/icon",
]
STATUS = Touch("a.ts", 1, "extension request path", "GET /sugarcubes/status")
COMPOSED = Touch("saving.ts", 4, "product route reference", "/sugarcubes/saving/")
UNTYPED = Touch(
    "saving.ts", 9, "extension request path", "* /sugarcubes/saving/settings"
)
ICON = Touch("icon.ts", 2, "product route reference", "/sugarcubes/assets/icon")
ENTRIES = [STATUS, COMPOSED, UNTYPED, ICON]

REGISTER = [
    RouteConsumer("DELETE /sugarcubes", "provider", (), "No source requests it."),
    RouteConsumer(
        "GET /sugarcubes/saving/settings", "named", ("saving.ts",), "Composed."
    ),
    RouteConsumer(
        "POST /sugarcubes/saving/settings", "named", ("saving.ts",), "Composed."
    ),
    RouteConsumer(
        "GET /sugarcubes/v1/items/{item_id}/preview",
        "supplied",
        ("codec.ts",),
        "Validated.",
    ),
    RouteConsumer("GET /sugarcubes/assets/icon", "named", ("icon.ts",), "Image."),
]


def sources(root: Path) -> Path:
    (root / "saving.ts").write_text(
        "fetch('/sugarcubes/saving/' + action); load('settings');", encoding="utf-8"
    )
    (root / "codec.ts").write_text(
        r"/^\/sugarcubes\/v1\/items\/[a-f0-9]{32}\/preview$/.test(value)",
        encoding="utf-8",
    )
    (root / "icon.ts").write_text(
        "`/sugarcubes/assets/icon?cube_id=${id}`", encoding="utf-8"
    )
    return root


def findings(root: Path, register: list[RouteConsumer]) -> list[str]:
    return consumer_findings(root, register, RECORDED, ENTRIES)


def test_a_fixed_request_or_one_classification_accounts_for_every_route(
    tmp_path: Path,
) -> None:
    assert findings(sources(tmp_path), REGISTER) == []


def test_an_unresolved_method_is_a_possible_caller_and_not_a_fixed_request() -> None:
    exact, consumers = route_consumers(ENTRIES, RECORDED)
    assert exact == {STATUS}
    assert consumers["GET /sugarcubes/status"]["exact"] == [
        "a.ts:1:0 GET /sugarcubes/status"
    ]
    assert consumers["POST /sugarcubes/saving/settings"] == {
        "exact": [],
        "possible": ["saving.ts:9:0 * /sugarcubes/saving/settings"],
    }


def test_a_route_without_a_fixed_request_needs_its_own_classification(
    tmp_path: Path,
) -> None:
    without_root = [entry for entry in REGISTER if entry.route != "DELETE /sugarcubes"]
    assert findings(sources(tmp_path), without_root) == [
        "DELETE /sugarcubes has no first-party request at a fixed method and address and no "
        "entry in route-consumers.toml; classify what reaches it there."
    ]


def test_an_entry_goes_stale_when_its_route_is_requested_leaves_the_record_or_repeats(
    tmp_path: Path,
) -> None:
    stale = [
        *REGISTER,
        RouteConsumer("GET /sugarcubes/status", "provider", (), "Unrequested."),
        RouteConsumer("POST /sugarcubes/gone", "provider", (), "Unrequested."),
        RouteConsumer("DELETE /sugarcubes", "provider", (), "Again."),
    ]
    assert findings(sources(tmp_path), stale) == [
        "route-consumers.toml classifies DELETE /sugarcubes 2 times.",
        "route-consumers.toml classifies GET /sugarcubes/status, which a.ts:1:0 requests "
        "directly; delete the entry.",
        "route-consumers.toml classifies POST /sugarcubes/gone, which "
        "registered-route-handlers.json does not record.",
    ]


def test_a_cited_file_must_exist_and_still_name_the_address(tmp_path: Path) -> None:
    root = sources(tmp_path)
    (root / "saving.ts").write_text(
        "fetch('/sugarcubes/saving/' + action); load('policy');", encoding="utf-8"
    )
    (root / "codec.ts").write_text(
        r"/^\/sugarcubes\/v1\/items\/[a-f0-9]{32}$/", encoding="utf-8"
    )
    (root / "icon.ts").unlink()
    assert findings(root, REGISTER) == [
        "route-consumers.toml: GET /sugarcubes/saving/settings cites saving.ts, which does "
        "not name `settings`.",
        "route-consumers.toml: POST /sugarcubes/saving/settings cites saving.ts, which does "
        "not name `settings`.",
        "route-consumers.toml: GET /sugarcubes/v1/items/{item_id}/preview cites codec.ts, "
        "which does not name `preview`.",
        "route-consumers.toml: GET /sugarcubes/assets/icon cites icon.ts, which does not "
        "exist.",
    ]


def test_a_named_route_needs_an_address_the_inventory_reads_in_the_cited_file(
    tmp_path: Path,
) -> None:
    root = sources(tmp_path)
    (root / "words.ts").write_text(
        "// sugarcubes assets icon, in prose only", encoding="utf-8"
    )
    register = [
        (
            entry
            if entry.route != "GET /sugarcubes/assets/icon"
            else RouteConsumer(entry.route, "named", ("words.ts",), entry.reason)
        )
        for entry in REGISTER
    ]
    assert findings(root, register) == [
        "route-consumers.toml: GET /sugarcubes/assets/icon cites words.ts, where the "
        "inventory reads no address of that route."
    ]


def test_a_provider_cites_nothing_and_every_other_class_cites_its_source(
    tmp_path: Path,
) -> None:
    register = [
        RouteConsumer("DELETE /sugarcubes", "provider", ("icon.ts",), "Unrequested."),
        *(
            (
                entry
                if entry.route != "GET /sugarcubes/assets/icon"
                else RouteConsumer(entry.route, "named", (), entry.reason)
            )
            for entry in REGISTER[1:]
        ),
    ]
    assert findings(sources(tmp_path), register) == [
        "route-consumers.toml: DELETE /sugarcubes is a `provider` route and cites source; "
        "classify it `named` or `supplied`, or drop `by`.",
        "route-consumers.toml: GET /sugarcubes/assets/icon is `named` and must cite the "
        "source that names it in `by`.",
    ]


def test_the_register_is_read_with_its_cited_files() -> None:
    text = """
[[route]]
route = "DELETE /sugarcubes"
consumer = "provider"
reason = "No source requests it."
owner = "SugarCubes cube library"
review_by = 2027-06-30

[[route]]
route = "GET /sugarcubes/assets/icon"
consumer = "named"
by = ["icon.ts"]
reason = "Image."
"""
    review = Exclusion(
        "route-consumers.toml: DELETE /sugarcubes",
        "No source requests it.",
        "SugarCubes cube library",
        date(2027, 6, 30),
    )
    declared = declared_consumers(text)
    assert declared == [
        RouteConsumer(
            "DELETE /sugarcubes", "provider", (), "No source requests it.", review
        ),
        RouteConsumer("GET /sugarcubes/assets/icon", "named", ("icon.ts",), "Image."),
    ]
    assert provider_exclusions(declared) == [review]
    assert exclusion_findings(provider_exclusions(declared), date(2027, 6, 30)) == []
    assert exclusion_findings(provider_exclusions(declared), date(2027, 7, 1)) == [
        "route-consumers.toml: DELETE /sugarcubes: the review of this exclusion was due "
        "on 2027-06-30 (SugarCubes cube library). Prove it and remove the exclusion, or "
        "review it again and set the next date."
    ]


@pytest.mark.parametrize(
    ("entry", "message"),
    [
        ('consumer = "provider"\nreason = "x"', "every [[route]] names its `route`."),
        (
            'route = "GET /a"\nconsumer = "guess"\nreason = "x"',
            "`consumer` of GET /a must be `named`, `supplied` or `provider`.",
        ),
        (
            'route = "GET /a"\nconsumer = "provider"\nreason = " "',
            "GET /a must give its `reason`.",
        ),
        (
            'route = "GET /a"\nconsumer = "named"\nby = "a.ts"\nreason = "x"',
            "`by` of GET /a must list strings.",
        ),
        (
            'route = "GET /a"\nconsumer = "named"\nby = []\nreason = "x"\nowner = "y"',
            "GET /a has unknown fields owner.",
        ),
        (
            'route = "GET /a"\nconsumer = "provider"\nreason = "x"\nreview_by = 2027-06-30',
            "GET /a: an exclusion states its owner",
        ),
        (
            'route = "GET /a"\nconsumer = "provider"\nreason = "x"\nowner = "y"',
            "GET /a: review_by is a date, written YYYY-MM-DD",
        ),
    ],
)
def test_an_entry_that_cannot_be_reviewed_is_refused(entry: str, message: str) -> None:
    with pytest.raises(ValueError) as refusal:
        declared_consumers("[[route]]\n" + entry)
    assert str(refusal.value) == "route-consumers.toml: " + message
