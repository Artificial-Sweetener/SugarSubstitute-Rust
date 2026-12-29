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
"""Prove a host is compared with the references reviewed for its frontend, over the control's."""

import json
from pathlib import Path

import pytest

from tools.compatibility.references import (
    CONTROL_REFERENCES,
    REVIEWED_HOSTS,
    REVIEWED_REFERENCES,
    is_reviewed_host,
    keep_reviewed_changes,
    merged_references,
    reviewed_frontend,
    reviewed_hosts,
)

HOSTS = [
    {"core": "aaa", "frontend": "1.57.6"},
    {"core": "bbb", "frontend": "1.59.6"},
]


def test_a_host_uses_the_newest_reviewed_frontend_that_is_not_newer_than_its_own() -> (
    None
):
    assert reviewed_frontend("1.47.11", "1.47.11", HOSTS) is None
    assert reviewed_frontend("1.50.0", "1.47.11", HOSTS) is None
    assert reviewed_frontend("1.57.6", "1.47.11", HOSTS) == "1.57.6"
    assert reviewed_frontend("1.58.5", "1.47.11", HOSTS) == "1.57.6"
    assert reviewed_frontend("1.59.15", "1.47.11", HOSTS) == "1.59.6"
    assert reviewed_frontend("1.100.0", "1.47.11", HOSTS) == "1.59.6"
    assert reviewed_frontend("1.59.6", "1.59.6", HOSTS) is None


def test_only_an_exactly_listed_host_is_a_reviewed_host() -> None:
    assert is_reviewed_host({"core": "bbb", "frontend": "1.59.6"}, HOSTS)
    assert not is_reviewed_host({"core": "bbb", "frontend": "1.59.15"}, HOSTS)
    assert not is_reviewed_host({"core": "ccc", "frontend": "1.59.6"}, HOSTS)


def test_the_registry_is_read_strictly(tmp_path: Path) -> None:
    registry = tmp_path / REVIEWED_HOSTS
    registry.parent.mkdir(parents=True)
    registry.write_text(json.dumps({"hosts": HOSTS}), encoding="utf-8")
    assert reviewed_hosts(tmp_path) == HOSTS
    registry.write_text(
        json.dumps({"hosts": [{"frontend": "1.59.6"}]}), encoding="utf-8"
    )
    with pytest.raises(ValueError):
        reviewed_hosts(tmp_path)
    registry.write_text(json.dumps([]), encoding="utf-8")
    with pytest.raises(ValueError):
        reviewed_hosts(tmp_path)


def test_reviewed_references_lie_over_the_controls_and_only_differences_are_kept(
    tmp_path: Path,
) -> None:
    control = tmp_path / CONTROL_REFERENCES / "chromium"
    control.mkdir(parents=True)
    (control / "card.png").write_bytes(b"control card")
    (control / "menu.png").write_bytes(b"control menu")
    reviewed = tmp_path / REVIEWED_REFERENCES / "1.59.6" / "chromium"
    reviewed.mkdir(parents=True)
    (reviewed / "card.png").write_bytes(b"reviewed card")
    (reviewed / "stale.png").write_bytes(b"control menu")

    merged = merged_references(tmp_path, "1.59.6", tmp_path / "merged")
    assert (merged / "chromium" / "card.png").read_bytes() == b"reviewed card"
    assert (merged / "chromium" / "menu.png").read_bytes() == b"control menu"
    unreviewed = merged_references(tmp_path, "1.58.5", tmp_path / "plain")
    assert (unreviewed / "chromium" / "card.png").read_bytes() == b"control card"

    # A capture run rewrites the merged set: one new difference, one that equals the control again.
    (merged / "chromium" / "menu.png").write_bytes(b"reviewed menu")
    (merged / "chromium" / "card.png").write_bytes(b"control card")
    changed = keep_reviewed_changes(merged, tmp_path, "1.59.6")
    assert sorted(changed) == ["chromium/card.png", "chromium/menu.png"]
    assert not (reviewed / "card.png").exists()
    assert (reviewed / "menu.png").read_bytes() == b"reviewed menu"
    assert (control / "menu.png").read_bytes() == b"control menu"
    assert keep_reviewed_changes(merged, tmp_path, "1.59.6") == []


def test_an_alternate_accompanies_only_the_primary_it_was_reviewed_beside(
    tmp_path: Path,
) -> None:
    control = tmp_path / CONTROL_REFERENCES / "firefox"
    control.mkdir(parents=True)
    for name in ("card", "picker", "menu"):
        (control / f"{name}.png").write_bytes(b"control " + name.encode())
        (control / f"{name}-alternate.png").write_bytes(b"control alt " + name.encode())
    reviewed = tmp_path / REVIEWED_REFERENCES / "1.59.6" / "firefox"
    reviewed.mkdir(parents=True)
    (reviewed / "card.png").write_bytes(b"reviewed card")
    (reviewed / "picker.png").write_bytes(b"reviewed picker")
    (reviewed / "picker-alternate.png").write_bytes(b"reviewed alt picker")

    merged = merged_references(tmp_path, "1.59.6", tmp_path / "merged") / "firefox"
    # The control's alternate shows the control's card, which this host no longer draws.
    assert not (merged / "card-alternate.png").exists()
    assert (merged / "picker-alternate.png").read_bytes() == b"reviewed alt picker"
    # A reference the host did not replace keeps the control's alternate beside it.
    assert (merged / "menu-alternate.png").read_bytes() == b"control alt menu"
    assert (control / "card-alternate.png").is_file()


@pytest.mark.parametrize("held", ["frame-top.png", "card-look-fluent.json"])
def test_the_frame_and_our_cards_are_always_compared_with_the_controls_look(
    tmp_path: Path, held: str
) -> None:
    control = tmp_path / CONTROL_REFERENCES / "chromium"
    control.mkdir(parents=True)
    (control / held).write_bytes(b"control look")
    reviewed = tmp_path / REVIEWED_REFERENCES / "1.59.6" / "chromium"
    reviewed.mkdir(parents=True)
    (reviewed / held).write_bytes(b"newer host look")

    merged = merged_references(tmp_path, "1.59.6", tmp_path / "merged")
    assert (merged / "chromium" / held).read_bytes() == b"control look"

    # A capture run on a newer host never turns that host's drawing into an accepted look.
    (reviewed / held).unlink()
    (merged / "chromium" / held).write_bytes(b"drifted look")
    (merged / "chromium" / "frame-look.json").write_bytes(b"{}")
    assert keep_reviewed_changes(merged, tmp_path, "1.59.6") == []
    assert not (reviewed / "frame-top.png").exists()
    assert not (reviewed / "frame-look.json").exists()
    assert (control / held).read_bytes() == b"control look"
