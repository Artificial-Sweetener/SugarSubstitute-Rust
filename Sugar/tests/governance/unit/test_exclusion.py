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
"""Prove an exclusion from proof names its owner and is reviewed by its date."""

from __future__ import annotations

import tomllib
from datetime import date, datetime, timedelta
from pathlib import Path

import pytest

from tools.compatibility.capabilities import CAPABILITY_FILE, capability_exclusions
from tools.compatibility.contract_manifest import condition_exclusions, load_contracts
from tools.compatibility.exclusion import (
    HORIZON,
    Exclusion,
    exclusion_findings,
    read_exclusion,
)
from tools.compatibility.route_consumers import CONSUMER_FILE, declared_consumers

SUPPORT = Path(__file__).parents[2] / "comfy_contract" / "support"
TODAY = date(2027, 1, 15)
TABLE = {
    "reason": "No scenario restarts the backend under an open page.",
    "owner": "SugarCubes updater",
    "review_by": date(2027, 3, 31),
}


def test_an_exclusion_names_its_reason_owner_and_review_date() -> None:
    assert read_exclusion("register: subject", TABLE) == Exclusion(
        "register: subject",
        "No scenario restarts the backend under an open page.",
        "SugarCubes updater",
        date(2027, 3, 31),
    )


@pytest.mark.parametrize(
    ("table", "message"),
    [
        ("No scenario yet.", "gives exactly its reason, owner and review_by"),
        (
            {key: TABLE[key] for key in ("reason", "owner")},
            "gives exactly its reason, owner and review_by",
        ),
        ({**TABLE, "phase": "P7"}, "gives exactly its reason, owner and review_by"),
        ({**TABLE, "reason": " "}, "an exclusion states its reason"),
        ({**TABLE, "owner": ""}, "an exclusion states its owner"),
        ({**TABLE, "review_by": "2027-03-31"}, "review_by is a date"),
        ({**TABLE, "review_by": datetime(2027, 3, 31)}, "review_by is a date"),
    ],
)
def test_an_exclusion_that_cannot_be_reviewed_is_refused(
    table: object, message: str
) -> None:
    with pytest.raises(ValueError, match=message):
        read_exclusion("register: subject", table)


def test_an_exclusion_fails_the_day_after_its_review_date() -> None:
    exclusion = read_exclusion("register: subject", TABLE)
    assert exclusion_findings([exclusion], date(2027, 3, 31)) == []
    assert exclusion_findings([exclusion], date(2027, 4, 1)) == [
        "register: subject: the review of this exclusion was due on 2027-03-31 "
        "(SugarCubes updater). Prove it and remove the exclusion, or review it again "
        "and set the next date."
    ]


def test_a_review_date_cannot_be_set_further_ahead_than_a_year() -> None:
    kept = read_exclusion("register: kept", {**TABLE, "review_by": TODAY + HORIZON})
    parked = read_exclusion(
        "register: parked",
        {**TABLE, "review_by": TODAY + HORIZON + timedelta(days=1)},
    )
    assert exclusion_findings([parked, kept], TODAY) == [
        "register: parked: review_by 2028-01-17 is more than a year ahead. "
        "Set a date within a year."
    ]


def test_every_committed_exclusion_is_read_from_its_register() -> None:
    """The three registers yield their exclusions to the one date check."""
    capabilities = capability_exclusions(
        tomllib.loads((SUPPORT / CAPABILITY_FILE).read_text(encoding="utf-8"))
    )
    conditions = condition_exclusions(load_contracts(SUPPORT))
    providers = [
        consumer.exclusion
        for consumer in declared_consumers(
            (SUPPORT / CONSUMER_FILE).read_text(encoding="utf-8")
        )
        if consumer.consumer == "provider"
    ]
    assert [item.subject for item in capabilities] == [
        f"{CAPABILITY_FILE}: inherit-photoshop-colors-on-the-outer-uxp",
        f"{CAPABILITY_FILE}: select-primeicons-glyph-on-sugarcubes-controls",
    ]
    assert [item.subject for item in conditions] == [
        "host-contracts.toml: wildcard-storage condition encoded-names",
        "host-contracts.toml: wildcard-storage condition stalled-response",
        "host-contracts.toml: substitute-toolbar condition other-locales",
        "host-contracts.toml: substitute-toolbar condition hidden-first-toolbar",
        "host-contracts.toml: public-route-resolution condition similar-namespace",
        "host-contracts.toml: updater-worker-websocket condition process-replacement",
        "host-contracts.toml: native-file-view condition path-prefix",
        "host-contracts.toml: prompt-spelling-preferences condition dictionary-parts",
        "host-contracts.toml: live-ui-registry-replacement condition store-replaced-during-change",
        "host-contracts.toml: toolbar-native-actions condition hosted-rollout",
    ]
    assert providers and all(providers)
