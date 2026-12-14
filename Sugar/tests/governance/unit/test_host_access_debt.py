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
"""Prove host-access debt is identified by site, contained by the register and the merge base."""

from __future__ import annotations

import subprocess
from datetime import date
from pathlib import Path

import pytest

from tools.compatibility.host_debt import (
    BaseDebt,
    DebtRecord,
    base_debt,
    debt_findings,
    load_debt,
    pruned,
    render_debt,
    review_host_access,
    write_debt,
)
from tools.compatibility.observation import Touch
from tools.compatibility.ownership import pending_entries
from tools.compatibility.review_base import (
    BASE_VARIABLE,
    REPOSITORY_VARIABLE,
    review_base,
)
from tools.compatibility.site_identity import SiteIdentity, site_identities

TODAY = date(2026, 12, 14)
DEPENDENCY = "typed host member ComfyCanvas.updateSelectedItems"


def touch(path: str, line: int, column: int, end: int, enclosing: str) -> Touch:
    """Describe a one-line access the way the compiler collector reports it."""
    return Touch(
        path,
        line,
        "typed host member",
        "ComfyCanvas.updateSelectedItems",
        column=column,
        end_line=line,
        end_column=end,
        enclosing=enclosing,
    )


def identities(source: str, *entries: Touch) -> list[SiteIdentity]:
    return site_identities(entries, lambda _: source)


def only(source: str, entry: Touch) -> SiteIdentity:
    [site] = identities(source, entry)
    return site


ORIGINAL = "class Adapter {\n  select() {\n    canvas.updateSelectedItems();\n  }\n}\n"


def test_line_moves_and_reformatting_keep_the_identity() -> None:
    before = only(ORIGINAL, touch("a.ts", 3, 5, 31, "Adapter.select"))
    moved = only("\n\n" + ORIGINAL, touch("a.ts", 5, 5, 31, "Adapter.select"))
    reflowed = only(
        ORIGINAL.replace(
            "canvas.updateSelectedItems", "canvas\n      .updateSelectedItems"
        ),
        Touch(
            "a.ts",
            3,
            "typed host member",
            "ComfyCanvas.updateSelectedItems",
            column=5,
            end_line=4,
            end_column=27,
            enclosing="Adapter.select",
        ),
    )
    assert before.fingerprint == moved.fingerprint == reflowed.fingerprint
    assert (moved.line, moved.column) == (5, 5)


def test_relocating_the_access_into_another_declaration_is_a_new_site() -> None:
    before = only(ORIGINAL, touch("a.ts", 3, 5, 31, "Adapter.select"))
    relocated = only(
        ORIGINAL.replace("select()", "reveal()"),
        touch("a.ts", 3, 5, 31, "Adapter.reveal"),
    )
    assert before.fingerprint != relocated.fingerprint


def test_substituting_the_receiver_at_the_same_count_is_a_new_site() -> None:
    before = only(ORIGINAL, touch("a.ts", 3, 5, 31, "Adapter.select"))
    substituted = only(
        ORIGINAL.replace("canvas.", "other."), touch("a.ts", 3, 5, 30, "Adapter.select")
    )
    assert before.dependency == substituted.dependency
    assert before.fingerprint != substituted.fingerprint


def test_identical_accesses_in_one_declaration_are_numbered_in_order() -> None:
    source = (
        "f() {\n  canvas.updateSelectedItems();\n  canvas.updateSelectedItems();\n}\n"
    )
    first, second = identities(
        source, touch("a.ts", 2, 3, 29, "f"), touch("a.ts", 3, 3, 29, "f")
    )
    assert first.fingerprint != second.fingerprint
    [kept] = identities(source, touch("a.ts", 2, 3, 29, "f"))
    assert kept.fingerprint == first.fingerprint


def test_python_css_and_rust_sites_take_their_language_scope() -> None:
    python = "class Routes:\n    def queue(self):\n        return server.prompt_queue\n"
    css = ".frame {\n  .p-panel-content { color: red; }\n}\n"
    rust = 'impl Probe {\n    pub fn ready(&self) {\n        get("/system_stats");\n    }\n}\n'
    scopes = {
        path: only(source, Touch(path, line, "kind", "value", column=column)).scope
        for path, source, line, column in (
            ("r.py", python, 3, 16),
            ("s.css", css, 2, 3),
            ("p.rs", rust, 3, 13),
        )
    }
    assert scopes == {
        "r.py": "Routes.queue",
        "s.css": ".frame",
        "p.rs": "impl Probe.fn ready",
    }


def record(site: SiteIdentity, **changes: object) -> DebtRecord:
    values: dict[str, object] = {
        "path": site.path,
        "dependency": site.dependency,
        "scope": site.scope,
        "expression": site.expression,
        "fingerprint": site.fingerprint,
        "phase": "P4",
        "reason": "graph root: workflow and root graph can diverge",
        "expires": date(2027, 6, 30),
    }
    values.update(changes)
    return DebtRecord(**values)  # type: ignore[arg-type]


SITE = only(ORIGINAL, touch("a.ts", 3, 5, 31, "Adapter.select"))
RECORDS = {SITE.fingerprint: record(SITE)}
ALLOWED = BaseDebt(frozenset(RECORDS), {})


def test_matching_register_within_the_base_has_no_findings() -> None:
    assert debt_findings(RECORDS, [SITE], ALLOWED, TODAY) == []


def test_unrecorded_site_names_its_location_and_what_to_do() -> None:
    relocated = only(
        ORIGINAL.replace("select()", "reveal()"),
        touch("a.ts", 3, 5, 31, "Adapter.reveal"),
    )
    findings = debt_findings(RECORDS, [relocated], ALLOWED, TODAY)
    assert findings[0].startswith(f"a.ts:3:5 {DEPENDENCY} in Adapter.reveal: new raw")
    assert "no longer occurs" in findings[1]
    assert len(findings) == 2


def test_expired_and_misdescribed_records_fail() -> None:
    expired = {SITE.fingerprint: record(SITE, expires=date(2026, 12, 1))}
    assert "expired on 2026-12-01" in debt_findings(expired, [SITE], ALLOWED, TODAY)[0]
    edited = {SITE.fingerprint: record(SITE, scope="Adapter.other")}
    assert "describes another site" in debt_findings(edited, [SITE], ALLOWED, TODAY)[0]


def test_debt_added_after_the_base_fails_even_when_it_matches_the_source() -> None:
    assert (
        "added after the merge base"
        in debt_findings(RECORDS, [SITE], BaseDebt(frozenset(), {}), TODAY)[0]
    )


def test_before_the_register_existed_the_base_counts_bound_the_debt() -> None:
    assert (
        debt_findings(RECORDS, [SITE], BaseDebt(None, {"a.ts": {DEPENDENCY: 1}}), TODAY)
        == []
    )
    assert (
        "the merge base had 0"
        in debt_findings(RECORDS, [SITE], BaseDebt(None, {}), TODAY)[0]
    )


def test_newly_seen_sites_may_be_recorded_only_in_files_the_change_left_alone() -> None:
    for fingerprints in (frozenset[str](), None):
        untouched = BaseDebt(fingerprints, {}, {"a.ts"}.__contains__)
        assert debt_findings(RECORDS, [SITE], untouched, TODAY) == []
        edited = BaseDebt(fingerprints, {}, lambda _: False)
        assert "debt only shrinks" in debt_findings(RECORDS, [SITE], edited, TODAY)[0]


def test_a_second_raw_access_on_one_line_is_new_and_a_documented_repeat_is_not() -> (
    None
):
    policy = 'review_new_prefixes = ["typed host member "]'

    def at(line: int, column: int, plain_read: str = "") -> Touch:
        return Touch(
            "consumer.ts",
            line,
            "typed host member",
            "ComfyNode.inputs",
            column=column,
            plain_read=plain_read,
        )

    def sites(source: str, *entries: Touch) -> list[SiteIdentity]:
        return site_identities(pending_entries(policy, entries, {}), lambda _: source)

    records = {
        s.fingerprint: record(s) for s in sites("\n" * 7 + "f(n.inputs);\n", at(8, 3))
    }
    allowed = BaseDebt(frozenset(records), {})
    repeated = "\n" * 7 + "f(n.inputs) + g(n.inputs);\nn.inputs;\n"
    documented = at(9, 1, plain_read="ComfyNode.inputs")
    [finding] = debt_findings(
        records,
        sites(repeated, at(8, 3), at(8, 3), at(8, 17), documented),
        allowed,
        TODAY,
    )
    assert finding.startswith(
        "consumer.ts:8:17 typed host member ComfyNode.inputs in module scope: new raw"
    )
    moved = "\n" * 18 + "     n.inputs;\n"
    assert debt_findings(records, sites(moved, at(19, 6)), allowed, TODAY) == []


def test_register_round_trips_and_refuses_unattributed_records() -> None:
    text = render_debt(RECORDS.values())
    assert load_debt(text) == RECORDS
    assert base_debt(text, None) == ALLOWED
    for broken, message in (
        (text.replace('phase = "P4"', 'phase = "P1"'), "later phase"),
        (
            text.replace(
                'reason = "graph root: workflow and root graph can diverge"',
                'reason = " "',
            ),
            "reason",
        ),
        (text + "\n" + text.split("\n\n", 1)[1], "twice"),
        (text.replace("schema = 1", "schema = 2"), "schema"),
    ):
        with pytest.raises(ValueError, match=message):
            load_debt(broken)


def test_a_refresh_only_deletes_records() -> None:
    assert pruned(RECORDS, []) == []
    assert pruned(RECORDS, [SITE]) == [RECORDS[SITE.fingerprint]]


def git(repository: Path, *arguments: str) -> str:
    return subprocess.run(
        ["git", "-C", str(repository), *arguments],
        capture_output=True,
        encoding="utf-8",
        check=True,
    ).stdout.strip()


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


def test_a_scanner_that_sees_more_admits_untouched_callers_and_refuses_an_edited_file(
    tmp_path: Path, monkeypatch: pytest.MonkeyPatch
) -> None:
    component = tmp_path / "Sugar"
    support = component / "support"
    support.mkdir(parents=True)
    listen = "api.addEventListener('logs', onLog);\n"
    policy = (
        'review_new_prefixes = ["host transport "]\n'
        '[[interaction]]\nowner = "queue.ts"\ndependencies = ["host transport x"]\n'
    )
    (support / "host-ownership.toml").write_text(policy, encoding="utf-8")
    (support / "host-access-debt.toml").write_text(render_debt([]), encoding="utf-8")
    for name in ("queue.ts", "console.ts"):
        (component / name).write_text(listen, encoding="utf-8")
    git(tmp_path, "init", "-q")
    git(tmp_path, "add", ".")
    git(tmp_path, "-c", "user.name=t", "-c", "user.email=t@t", "commit", "-qm", "base")
    monkeypatch.setenv(REPOSITORY_VARIABLE, str(component))
    monkeypatch.setenv(BASE_VARIABLE, git(tmp_path, "rev-parse", "HEAD"))
    # The same text checked out with CRLF endings is still the base's copy.
    (component / "queue.ts").write_bytes(listen.replace("\n", "\r\n").encode())
    (component / "console.ts").write_text("// edited\n" + listen, encoding="utf-8")
    event = Touch("queue.ts", 1, "host transport", "addEventListener logs")
    added = Touch("console.ts", 2, event.kind, event.assumption)
    pending = pending_entries(policy, [event, added], {})
    sites = site_identities(
        pending, lambda path: (component / path).read_text(encoding="utf-8")
    )
    write_debt(support / "host-access-debt.toml", [record(site) for site in sites])
    [finding] = review_host_access(
        component, support, pending, frozenset(), prune=False, today=TODAY
    )
    assert finding.startswith("console.ts host transport addEventListener logs: debt ")
