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
"""Prove the release matrix can narrow only when historical and downstream coverage is known."""

from __future__ import annotations

from tools.compatibility.impact import assess


def test_consumer_and_its_generated_output_use_area_fixtures_and_representative_hosts() -> (
    None
):
    """A changed dimension action exercises editor action fixtures and the real native menu."""
    change = "comfyui/ui/editor_actions/presentation/DimensionMenu"
    impact = assess((f"Sugar/frontend/{change}.ts", f"Sugar/web/{change}.js"))
    assert impact.representative
    assert "native-dimension-actions" in impact.contracts
    assert "editor_actions/integration" in impact.groups


def test_area_local_adapter_keeps_its_native_contract() -> None:
    """Retain both browser outcomes for the host card used to locate a dimension field."""
    impact = assess(
        (
            "Sugar/frontend/comfyui/ui/editor_actions/infrastructure/NativeEditorCardAdapter.ts",
        )
    )
    assert impact.representative
    assert "native-dimension-actions" in impact.contracts


def test_shared_graph_owner_and_unknown_changes_keep_full_release_qualification() -> (
    None
):
    """Cover direct external consumers even where test policy lacks a subscription."""
    graph = assess(("Sugar/frontend/comfyui/ui/graph/GraphQuery.ts",))
    assert not graph.representative
    assert "model_library" in graph.reason
    for path in (
        "Sugar/frontend/new/unassigned.ts",
        ".github/compatibility/report.py",
        "Sugar/TEST_POLICY.toml",
    ):
        assert not assess((path,)).representative


def test_adapter_change_selects_each_historical_fixture_from_the_ownership_record() -> (
    None
):
    """A media directory owner in comfy_contract runs the preview examples in runtime as well."""
    from tools.testing.policy import load_test_policy
    from tools.testing.selection import select_paths
    from tools.compatibility.impact import ROOT

    policy = load_test_policy(ROOT / "TEST_POLICY.toml")
    result = select_paths(policy, ("sugarcubes/comfy/media_directories.py",))
    fixtures = [
        reason
        for reason in result.reasons
        if reason.reason.startswith("historical host fixture ")
    ]
    assert any(
        reason.group.name == "runtime/unit"
        and "overlapping_view_roots" in reason.reason
        for reason in fixtures
    )
    assert any("only_the_selected_directory" in reason.reason for reason in fixtures)


def test_indirect_feature_consumers_and_activation_changes_get_all_hosts() -> None:
    """The model dialog's internal caller reaches prompt editing through another module."""
    shared = assess(("Sugar/frontend/comfyui/ui/model_library/CivitaiKeyDialog.ts",))
    assert not shared.representative
    assert "prompt_editor" in shared.reason
    for path in (
        "Sugar/frontend/comfyui/ui.ts",
        "Sugar/frontend/comfyui/ui/editor_actions/EditorActionsComposition.ts",
    ):
        assert not assess((path,)).representative


def test_downstream_inventory_reports_all_paths_once_through_a_cycle() -> None:
    """Separate direct consumers from every transitive caller without counting the origin."""
    from tools.compatibility.consumers import downstream_consumers

    graph = {
        "owner": {"helper.ts"},
        "helper": {"owner.ts", "feature.ts"},
        "feature": {"entry.ts"},
    }
    assert downstream_consumers("owner.ts", graph) == {
        "helper.ts",
        "feature.ts",
        "entry.ts",
    }
    assert downstream_consumers(
        "owner.ts", graph, activation_edges=frozenset({("feature", "entry.ts")})
    ) == {"helper.ts", "feature.ts"}


def test_native_probe_reaches_the_companion_and_uses_its_connection_contract() -> None:
    """Keep the native readiness owner connected to its production binary and endpoint type."""
    from tools.compatibility.consumers import (
        direct_consumers,
        downstream_consumers,
        module_key,
    )
    from tools.compatibility.impact import ROOT

    package = "integrations/gimp/companion/src"
    paths = [p.relative_to(ROOT).as_posix() for p in (ROOT / package).rglob("*.rs")]
    graph = direct_consumers(ROOT, paths)
    probe = f"{package}/infrastructure/probe.rs"
    assert f"{package}/infrastructure.rs" in graph[module_key(probe)]
    assert f"{package}/main.rs" in downstream_consumers(probe, graph)
    assert {probe, f"{package}/infrastructure/panel.rs"} <= graph[
        f"{package}/connection"
    ]
