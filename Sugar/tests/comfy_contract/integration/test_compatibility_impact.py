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

import json
import subprocess
from pathlib import Path
import pytest

from tools.compatibility.impact import (
    assess,
    describe,
    selected_contracts,
)
from tools.compatibility.browser_plan import CaseSource
from tools.compatibility.changed_inputs import changed_inputs
from tools.compatibility.contract_manifest import LiveContract, load_contracts
from tools.compatibility.scenario_index import load_scenario_files, scenario_files


def test_recorded_editor_changes_select_the_profile_readers_and_real_comfy_startup() -> (
    None
):
    path = "Sugar/integrations/shared/conformance/profiles/substitute/0.1.0.json"
    impact = assess((path,))
    assert impact.area_local
    assert impact.contracts == ("recorded-editor-presentation",)
    assert {
        "comfy_contract/integration",
        "editor_integrations/contract",
        "settings/integration",
    } <= set(impact.groups)
    assert "execution/unit" not in impact.groups
    assert not assess((path, "Sugar/unknown-runtime.ts")).area_local


def test_old_editor_releases_keep_their_transcripts_across_pr_changes(
    tmp_path: Path,
) -> None:
    def git(*args: str) -> str:
        return subprocess.check_output(
            [
                "git",
                "-c",
                "user.email=fixture@example.test",
                "-c",
                "user.name=Fixture",
                "-c",
                "commit.gpgSign=false",
                *args,
            ],
            cwd=tmp_path,
            text=True,
        ).strip()

    def commit() -> str:
        git("add", "--all", ".")
        git("commit", "-qm", "record")
        return git("rev-parse", "HEAD")

    git("init", "-q")
    folder = tmp_path / "Sugar/integrations/shared/conformance/profiles/editor"
    folder.mkdir(parents=True)
    old = folder / "1.json"
    old.write_text('{"schema":1,"transcript":[true]}')
    first = commit()
    old.write_text('{ "transcript": [true], "schema": 1 }')
    (folder / "2.json").write_text('{"schema":1,"transcript":[false]}')
    next_release = commit()
    assert set(changed_inputs(first, next_release, tmp_path)) == {
        p.relative_to(tmp_path).as_posix() for p in folder.glob("*.json")
    }
    old.write_text('{"schema":1,"transcript":[1]}')
    with pytest.raises(ValueError, match="Historical editor release profile changed"):
        changed_inputs(first, commit(), tmp_path)
    old.unlink()
    with pytest.raises(ValueError, match="Historical editor release profile changed"):
        changed_inputs(first, commit(), tmp_path)
    old.write_text('{"schema":1,"transcript":[true]}')
    living = tmp_path / "Sugar/integrations/shared/conformance/profiles/substitute"
    living.mkdir()
    (living / "0.1.0.json").write_text('{"schema":1,"transcript":[true]}')
    recorded = commit()
    # SugarSubstitute re-records its one living profile whenever the host changes.
    (living / "0.1.0.json").write_text('{"schema":1,"transcript":[false]}')
    assert changed_inputs(recorded, commit(), tmp_path) == (
        "Sugar/integrations/shared/conformance/profiles/substitute/0.1.0.json",
    )


def test_consumer_and_its_generated_output_use_area_fixtures_and_area_local_hosts() -> (
    None
):
    """A changed dimension action exercises editor action fixtures and the real native menu."""
    change = "comfyui/ui/editor_actions/presentation/DimensionMenu"
    impact = assess((f"Sugar/frontend/{change}.ts", f"Sugar/web/{change}.js"))
    assert impact.area_local
    assert "native-dimension-actions" in impact.contracts
    assert "editor_actions/integration" in impact.groups
    # The changed module and what it imports are compared on every host the contracts run on.
    source = f"frontend/{change}.ts"
    assert source in impact.touched
    assert len(impact.touched) > 1


def test_browser_selection_includes_historical_cases_outside_the_changed_area() -> None:
    """Dimension policy also inherits the installed contribution registration contract."""
    path = "Sugar/frontend/comfyui/ui/editor_actions/domain/DimensionPolicy.ts"
    selected = selected_contracts(assess((path,)))
    assert {"native-dimension-actions", "contributions"} <= set(selected)
    assert (
        selected["native-dimension-actions"]
        == "projected dimension menu swaps both native field values"
    )
    assert selected_contracts(assess(("Sugar/frontend/unmapped.ts",))) == {}


def test_shared_native_styles_select_the_renderer_matrix_and_fallback_fixtures() -> (
    None
):
    impact = assess(("Sugar/frontend/comfyui/ui/core/ComfyStyleProperties.ts",))
    assert not impact.area_local
    assert {"stylesheet-bindings", "contributions"} <= set(impact.contracts)
    assert any(
        "cube_model_pill_appearance.test.ts" in case
        for case in impact.historical_fixtures
    )
    assert any(
        "accent_theme_styles.test.ts" in case for case in impact.historical_fixtures
    )


def test_area_local_adapter_keeps_its_native_contract() -> None:
    """Retain both browser outcomes for the host card used to locate a dimension field."""
    impact = assess(
        (
            "Sugar/frontend/comfyui/ui/editor_actions/infrastructure/NativeEditorCardAdapter.ts",
        )
    )
    assert impact.area_local
    assert "native-dimension-actions" in impact.contracts


def test_shared_graph_owner_and_unknown_changes_keep_full_release_qualification() -> (
    None
):
    """Cover direct external consumers even where test policy lacks a subscription."""
    graph = assess(("Sugar/frontend/comfyui/ui/graph/GraphQuery.ts",))
    assert not graph.area_local
    assert "model_library" in graph.reason
    for path in (
        "Sugar/frontend/new/unassigned.ts",
        ".github/compatibility/report.py",
        "Sugar/TEST_POLICY.toml",
    ):
        assert not assess((path,)).area_local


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


def test_consumer_and_internal_provider_run_historical_fixtures_for_the_owned_interface() -> (
    None
):
    """Run the historical examples when callers or shared implementation dependencies change."""
    from tools.compatibility.impact import ROOT
    from tools.testing.policy import load_test_policy
    from tools.testing.selection import select_paths

    policy = load_test_policy(ROOT / "TEST_POLICY.toml")
    for source, assertion in (
        (
            "frontend/comfyui/ui/surface/NodeCardIconHost.ts",
            "adopts a header accessory",
        ),
        (
            "frontend/comfyui/ui/types/common.ts",
            "reads the live graph again after validating",
        ),
    ):
        selected = select_paths(policy, (source,))
        assert any(
            assertion in reason.reason
            and reason.reason.startswith("historical host fixture ")
            for reason in selected.reasons
        ), source
        generated = source.replace("frontend/", "web/").removesuffix(".ts") + ".js"
        assert select_paths(policy, (generated,)).groups == selected.groups


def test_matrix_summary_names_the_historical_cases_and_full_qualification_obligations() -> (
    None
):
    """Expose the local repair cases on a consumer and the release scenarios required for unknown changes."""
    from tools.compatibility.contract_manifest import load_contracts

    impact = assess(("Sugar/frontend/comfyui/ui/surface/NodeCardIconHost.ts",))
    assert any(
        "adopts a header accessory" in case for case in impact.historical_fixtures
    )
    contracts = load_contracts()
    unknown = assess((".github/compatibility/report.py",))
    assert not unknown.area_local
    assert set(unknown.contracts) == {contract["id"] for contract in contracts}
    reviewed = assess((".github/compatibility/reviewed-findings.json",))
    assert not reviewed.contracts


def test_indirect_feature_consumers_and_activation_changes_get_all_hosts() -> None:
    """The model dialog's internal caller reaches prompt editing through another module."""
    shared = assess(("Sugar/frontend/comfyui/ui/model_library/CivitaiKeyDialog.ts",))
    assert not shared.area_local
    assert "prompt_editor" in shared.reason
    for path in (
        "Sugar/frontend/comfyui/ui.ts",
        "Sugar/frontend/comfyui/ui/editor_actions/EditorActionsComposition.ts",
    ):
        assert not assess((path,)).area_local


def test_downstream_inventory_reports_all_paths_once_through_a_cycle() -> None:
    """Separate direct consumers from every transitive caller without counting the origin."""
    from tools.compatibility.consumers import reachable_modules

    graph = {
        "owner.ts": {"helper.ts"},
        "helper.ts": {"owner.ts", "feature.ts"},
        "feature.ts": {"entry.ts"},
    }
    assert reachable_modules("owner.ts", graph) == {
        "helper.ts",
        "feature.ts",
        "entry.ts",
    }
    assert reachable_modules(
        "owner.ts", graph, excluded_edges=frozenset({("feature.ts", "entry.ts")})
    ) == {"helper.ts", "feature.ts"}


def test_native_probe_reaches_the_companion_and_uses_its_connection_contract() -> None:
    """Keep the native readiness owner connected to its production binary and endpoint type."""
    from tools.compatibility.consumers import (
        direct_consumers,
        reachable_modules,
    )
    from tools.compatibility.impact import ROOT

    package = "integrations/gimp/companion/src"
    paths = [p.relative_to(ROOT).as_posix() for p in (ROOT / package).rglob("*.rs")]
    graph = direct_consumers(ROOT, paths)
    probe = f"{package}/infrastructure/probe.rs"
    assert f"{package}/infrastructure.rs" in graph[probe]
    assert f"{package}/main.rs" in reachable_modules(probe, graph)
    assert {probe, f"{package}/infrastructure/panel.rs"} <= graph[
        f"{package}/connection.rs"
    ]


def test_file_loaded_startup_dependencies_select_the_cached_api_and_folder_fixtures() -> (
    None
):
    """A change to a prestartup provider exercises the installed pack and its versioned root API."""
    from tools.compatibility.impact import ROOT
    from tools.testing.policy import load_test_policy
    from tools.testing.selection import select_paths

    policy = load_test_policy(ROOT / "TEST_POLICY.toml")
    for source in (
        "load_model_roots.py",
        "sugarcubes/backend/pack_install/__init__.py",
        "sugarcubes_model_roots/__init__.py",
        "sugarcubes_model_roots/host_registry.py",
    ):
        result = select_paths(policy, (source,))
        assert any(
            reason.fixture
            and "test_prestartup_uses_the_cached_v1_api" in reason.fixture.reference
            for reason in result.reasons
        ), source
    installed = select_paths(policy, ("prestartup_script.py",))
    assert any(
        reason.fixture
        and "redirects_only_comfy_default_entries" in reason.fixture.reference
        for reason in installed.reasons
    )


def test_reexports_select_the_historical_owner_without_treating_sibling_features_as_callers(
    tmp_path: Path,
) -> None:
    """A shared helper affects an adapter, while another feature importing that helper stays independent."""
    from tools.compatibility.consumers import HostDependencies

    sources = {
        "helper.ts": "export const lookup = 1;",
        "owner.ts": "export { lookup } from './helper.js';",
        "facade.ts": "export * from './owner.js';",
        "feature.ts": "import { lookup } from './facade.js';",
        "other-feature.ts": "import { lookup } from './helper.js';",
        "helper.rs": "pub const LOOKUP: u8 = 1;",
    }
    for name, contents in sources.items():
        (tmp_path / name).write_text(contents, encoding="utf-8")
    graph = HostDependencies(tmp_path, frozenset(sources), frozenset({"owner.ts"}))
    assert graph.fixture_owners == {
        path: {"owner.ts"}
        for path in ("helper.ts", "owner.ts", "facade.ts", "feature.ts")
    }


def test_unindexed_or_unconnected_runtime_changes_require_full_host_qualification(
    tmp_path: Path,
) -> None:
    """Area membership alone cannot establish the live impact of a new or bypassed adapter."""
    from tools.compatibility.impact import ROOT

    support = Path("tests/comfy_contract/support")
    (tmp_path / support).mkdir(parents=True)
    (tmp_path / "TEST_POLICY.toml").write_bytes(
        (ROOT / "TEST_POLICY.toml").read_bytes()
    )
    ownership = support / "host-ownership.toml"
    (tmp_path / ownership).write_bytes((ROOT / ownership).read_bytes())
    reader = Path("tests/editor_integrations/support/RecordedProfiles.ts")
    (tmp_path / reader).parent.mkdir(parents=True)
    (tmp_path / reader).write_bytes((ROOT / reader).read_bytes())
    area = Path("frontend/comfyui/ui/editor_actions/presentation")
    (tmp_path / area).mkdir(parents=True)
    entry = (area / "Entry.ts").as_posix()
    helper = (area / "Helper.ts").as_posix()
    (tmp_path / entry).write_text("import './Helper.js';", encoding="utf-8")
    (tmp_path / helper).write_text("export const active = true;", encoding="utf-8")
    (tmp_path / support / "host-contracts.toml").write_text(
        '[[contract]]\nid = "editor"\nevidence = { kind = "assertion" }\nowners = ["'
        + entry
        + '"]\n',
        encoding="utf-8",
    )
    scope = tmp_path / support / "source-scope.json"
    scope.write_text(json.dumps([entry]), encoding="utf-8")
    missing = assess((f"Sugar/{helper}",), tmp_path)
    assert (
        not missing.area_local
        and "Outside the reviewed host source scope" in missing.reason
    )
    scope.write_text(json.dumps([entry, helper]), encoding="utf-8")
    assert assess((f"Sugar/{helper}",), tmp_path).area_local
    (tmp_path / entry).write_text("export {};", encoding="utf-8")
    unreachable = assess((f"Sugar/{helper}",), tmp_path)
    assert (
        not unreachable.area_local
        and "No caller path to a reviewed installed-host contract" in unreachable.reason
    )

    orphan = (area / "Orphan.ts").as_posix()
    (tmp_path / orphan).write_text("import './Helper.js';", encoding="utf-8")
    (tmp_path / helper).write_text("import './Orphan.js';", encoding="utf-8")
    scope.write_text(json.dumps([entry, helper, orphan]), encoding="utf-8")
    assert not assess((f"Sugar/{helper}",), tmp_path).area_local


def test_interface_report_connects_settings_to_the_native_dialog_through_its_consumers(
    tmp_path: Path,
) -> None:
    """A workspace incident can reach its registry owner across intermediate feature modules."""
    from tools.compatibility.contract_manifest import load_contracts
    from tools.compatibility.impact import ROOT
    from tools.compatibility.ownership import OwnedInteraction
    from tools.compatibility.ownership_report import write_interface_report
    from tools.testing.policy import load_test_policy

    policy = load_test_policy(ROOT / "TEST_POLICY.toml")
    contracts = load_contracts()
    owner = "frontend/comfyui/ui/core/ComfyUiSettings.ts"
    workspace = "frontend/comfyui/ui/settings/SettingsWorkspaceHost.ts"
    report = tmp_path / "host-interfaces.json"
    write_interface_report(
        report,
        policy,
        {
            "host UI registry settings": OwnedInteraction(
                "Settings", owner, "Resolve the registry", ()
            )
        },
        contracts,
        [],
    )
    [interface] = json.loads(report.read_bytes())
    assert workspace not in interface["direct_module_consumers"]
    assert workspace in interface["downstream_module_consumers"]
    assert "native-settings-dialog" in interface["live_contracts"]
    assert workspace in interface["live_contract_sources"]["native-settings-dialog"]


def test_shared_component_names_select_both_runtime_and_field_outcomes() -> None:
    impact = assess(("Sugar/frontend/comfyui/ui/core/ComfyVueComponents.ts",))
    assert not impact.area_local
    assert {"installed-widget-components", "native-components"} <= set(impact.contracts)
    assert any(
        "native_editor_fields.test.ts" in case for case in impact.historical_fixtures
    )
    assert any(
        "native_fluent_card_adapter.test.ts" in case
        for case in impact.historical_fixtures
    )


def test_shared_widget_storage_and_change_hooks_keep_their_distinct_replays() -> None:
    for owner, fixture in [
        ("ComfyWidgetValue", "workflow_widget_snapshot_capture.test.ts"),
        ("ComfyWidgetChange", "prompt_widget_binding.test.ts"),
    ]:
        impact = assess((f"Sugar/frontend/comfyui/ui/graph/{owner}.ts",))
        assert not impact.area_local
        assert "native-widget-dimension-edit" in impact.contracts
        assert any(fixture in case for case in impact.historical_fixtures)


def test_shared_bundle_name_assumptions_select_historical_frontend_layouts_and_installed_projection() -> (
    None
):
    impact = assess(("Sugar/frontend/comfyui/ui/surface/ComfyFrontendModuleGraph.ts",))
    assert not impact.area_local
    assert "native-components" in impact.contracts
    assert any("legacy direct-entry" in case for case in impact.historical_fixtures)
    assert any(
        "prioritizes vendor hints" in case for case in impact.historical_fixtures
    )


def test_shared_menu_reference_selects_local_and_installed_consumers() -> None:
    """A change to shared historical expectations reaches each importing proof area."""
    impact = assess(("Sugar/tests/comfy_contract/support/NativeMenuRoles.ts",))
    assert {"frontend_core/unit", "comfy_contract/integration"} <= set(impact.groups)
    assert "native-menu-properties" in impact.contracts
    assert not impact.area_local


def test_a_changed_spec_runs_exactly_its_own_scenarios_on_every_host() -> None:
    """A new or edited assertion must be seen on each host version, but nothing else needs to run."""
    impact = assess(("Sugar/tests/comfy_contract/integration/workspace.live.ts",))
    assert set(impact.contracts) == set(load_scenario_files()["workspace.live.ts"])
    assert not impact.complete and not impact.area_local


def test_a_changed_support_module_runs_the_specs_that_import_it() -> None:
    """Shared menu expectations reach their importing specs and no unrelated spec."""
    index = load_scenario_files()
    impact = assess(("Sugar/tests/comfy_contract/support/NativeMenuRoles.ts",))
    assert "native-menu-properties" in impact.contracts
    assert set(index["workspace.live.ts"]).isdisjoint(impact.contracts)
    assert not impact.complete and not impact.area_local


def test_support_used_by_every_spec_runs_the_whole_suite() -> None:
    impact = assess(("Sugar/tests/comfy_contract/support/LiveComfy.ts",))
    assert impact.complete and not impact.area_local
    assert "every spec" in impact.reason


def test_a_changed_reference_image_runs_the_spec_that_compares_it() -> None:
    impact = assess(
        (
            "Sugar/tests/comfy_contract/support/reference-images/firefox/masonry-finder-match.png",
        )
    )
    assert set(impact.contracts) == set(load_scenario_files()["workspace.live.ts"])
    assert not impact.complete


def test_generated_snapshots_local_tests_and_other_components_need_no_host_proof() -> (
    None
):
    """Their behavior is proven by the local gate; the sources they describe drive selection."""
    for path in (
        "Sugar/tests/comfy_contract/support/host-dependencies.json",
        "Sugar/tests/comfy_contract/support/host-capability-index.json",
        "Sugar/tests/surface/unit/frame_feedback_2026_11_24.test.ts",
        "Substitute/README.md",
    ):
        impact = assess((path,))
        assert impact.contracts == () and not impact.complete, path
    with_product = assess(
        (
            "Sugar/tests/surface/unit/frame_feedback_2026_11_24.test.ts",
            "Sugar/frontend/comfyui/ui/editor_actions/domain/DimensionPolicy.ts",
        )
    )
    assert (
        with_product.area_local and "native-dimension-actions" in with_product.contracts
    )


def test_shared_product_code_runs_only_the_contracts_on_its_import_chain_on_every_host() -> (
    None
):
    """A graph helper reaches most features, yet not the editors that never import it."""
    impact = assess(("Sugar/frontend/comfyui/ui/graph/GraphQuery.ts",))
    every = {contract["id"] for contract in load_contracts()}
    assert not impact.complete and not impact.area_local
    assert 0 < len(impact.contracts) < len(every)
    assert "editor-readiness" not in impact.contracts


def test_harness_and_selection_changes_run_the_whole_suite() -> None:
    for path in (
        "Sugar/tools/compatibility/impact.py",
        "Sugar/scripts/compatibility/playwright.config.ts",
        ".github/compatibility/report.py",
        ".github/workflows/sugar-upstream-compatibility.yml",
    ):
        impact = assess((path,))
        assert impact.complete, path


def test_the_explanation_names_each_path_and_its_reason() -> None:
    text = describe(
        assess(
            (
                "Sugar/tests/comfy_contract/integration/workspace.live.ts",
                "Sugar/tests/surface/unit/frame_feedback_2026_11_24.test.ts",
            )
        )
    )
    assert text.splitlines()[0] == (
        "9 installed-host contracts on the pinned control and each host whose adapters take a"
        " path the others do not."
    )
    assert "workspace.live.ts: changed spec (9 contracts)" in text
    assert "frame_feedback_2026_11_24.test.ts: local proof" in text


def test_firefox_runs_only_when_a_selected_scenario_is_browser_dependent() -> None:
    spec = "Sugar/tests/comfy_contract/integration/{}.live.ts"
    independent = assess((spec.format("backend-shapes"),))
    assert independent.contracts
    assert independent.browsers == ("chromium",)
    assert "Browsers: Chromium; no selected scenario" in describe(independent)
    dependent = assess((spec.format("workspace"),))
    assert dependent.browsers == ("chromium", "firefox")
    assert "Firefox runs only the selected scenarios tagged @browser" in describe(
        dependent
    )
    assert assess(("Sugar/tools/compatibility/impact.py",)).browsers == (
        "chromium",
        "firefox",
    )
    assert assess(("Substitute/Cargo.toml",)).browsers == ()


def test_the_scenario_index_refuses_unregistered_and_split_scenarios() -> None:
    contracts = [
        LiveContract(
            evidence={"kind": "assertion"},
            id=key,
            test=title,
            owners=[],
            assumption="",
            repair="",
        )
        for key, title in (("a", "alpha"), ("b", "beta"))
    ]
    listed = {
        "alpha one": CaseSource(file="one.live.ts", line=1, tags=[]),
        "beta": CaseSource(file="two.live.ts", line=1, tags=[]),
    }
    assert scenario_files(contracts, listed) == {
        "one.live.ts": ["a"],
        "two.live.ts": ["b"],
    }
    with pytest.raises(ValueError, match="matches 0"):
        scenario_files(
            contracts,
            {**listed, "gamma": CaseSource(file="one.live.ts", line=2, tags=[])},
        )
    with pytest.raises(ValueError, match="split across"):
        scenario_files(
            contracts,
            {**listed, "alpha two": CaseSource(file="two.live.ts", line=2, tags=[])},
        )
    with pytest.raises(ValueError, match="without a scenario"):
        scenario_files(
            contracts, {"alpha": CaseSource(file="one.live.ts", line=1, tags=[])}
        )


def test_working_tree_changes_include_untracked_files(tmp_path: Path) -> None:
    def git(*args: str) -> str:
        return subprocess.check_output(
            [
                "git",
                "-c",
                "user.email=f@example.test",
                "-c",
                "user.name=F",
                "-c",
                "commit.gpgSign=false",
                *args,
            ],
            cwd=tmp_path,
            text=True,
        ).strip()

    git("init", "-q")
    (tmp_path / "tracked.ts").write_text("one", encoding="utf-8")
    git("add", ".")
    git("commit", "-qm", "base")
    base = git("rev-parse", "HEAD")
    (tmp_path / "tracked.ts").write_text("two", encoding="utf-8")
    (tmp_path / "new.ts").write_text("three", encoding="utf-8")
    assert set(changed_inputs(base, None, tmp_path)) == {"tracked.ts", "new.ts"}
