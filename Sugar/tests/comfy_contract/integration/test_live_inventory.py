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
"""Verify that the real-host test inventory and its repair pointers survive source changes."""

from __future__ import annotations

import json
import os
import sys
import subprocess
import tomllib
import pytest
from pathlib import Path
from typing import Any, Iterator

from tools.compatibility import inventory
from tools.compatibility.api_reference import api_status, documented_read
from tools.compatibility.inventory import ROOT, SUPPORT
from tools.compatibility.observation import Touch
from tools.compatibility.python_inventory import python_observations
from tools.compatibility.ownership_report import write_scope_review
from tools.compatibility.ownership import (
    OwnedInteraction,
    check_contact_growth,
    contact_counts,
    pending_contact_sites,
    check_legacy_growth,
    interaction_for_touch,
    new_unowned_contacts,
    verify_ownership,
)

_FIXTURE = 'behavior="Resolve using the registered owner."\nfixtures=["tests/runtime/unit/test_nodes.py::test_cube_output_uses_comfy_execution_context"]\n'


def _tests(suites: list[dict[str, Any]]) -> Iterator[str]:
    """Read the actual collected titles including parameterized state combinations."""
    for suite in suites:
        yield from (spec["title"] for spec in suite.get("specs", []))
        yield from _tests(suite.get("suites", []))


def test_live_outcomes_have_repair_pointers(tmp_path: Path) -> None:
    """Fail when a real-host scenario or a recorded contract loses its counterpart."""
    output = subprocess.check_output(
        [
            "node",
            "node_modules/@playwright/test/cli.js",
            "test",
            "--config",
            "scripts/compatibility/playwright.config.ts",
            "--list",
            "--reporter=json",
        ],
        cwd=ROOT,
        text=True,
        encoding="utf-8",
        env={
            **os.environ,
            "SUGAR_COMFY_URL": "http://127.0.0.1:1",
            "SUGAR_COMPAT_OUTPUT": str(tmp_path),
        },
    )
    report = json.loads(output)
    assert not report["errors"]
    titles = set(_tests(report["suites"]))
    assert titles
    contracts = tomllib.loads(
        (SUPPORT / "host-contracts.toml").read_text(encoding="utf-8")
    )["contract"]
    expected_images = set()
    for title in titles:
        matches = [c for c in contracts if c["test"] in title]
        assert len(matches) == 1, (title, matches)
        contract = matches[0]
        for state in contract.get("appearance_states", []):
            prefix = (
                title.partition(contract["test"])[0].strip()
                if contract["id"] == "renderer-styles"
                else ""
            )
            reference = contract.get("appearance_reference", state)
            expected_images.add(
                f"{prefix}-{reference}.png" if prefix else f"{reference}.png"
            )
    for browser in ("chromium", "firefox"):
        references = SUPPORT / "reference-images" / browser
        styles = next(
            c["case_prefixes"] for c in contracts if c["id"] == "renderer-styles"
        )
        assert {style + "-native-theme.json" for style in styles} == {
            file.name for file in references.glob("*-native-theme.json")
        }, browser
        assert expected_images == {
            image.name for image in references.glob("*.png")
        }, browser
    for contract in contracts:
        assert any(contract["test"] in title for title in titles), contract["id"]
        assert all((ROOT / owner).is_file() for owner in contract["owners"])
        assert contract["assumption"] and contract["repair"]


def test_every_reviewed_native_member_stays_in_the_installed_probe_plan() -> None:
    """Moving a read into a typed boundary must preserve each established browser measurement."""
    script = """
        import { readFileSync } from 'node:fs';
        import { nativeMemberRequests } from './tests/comfy_contract/support/NativeMemberRequests.ts';
        const inventory = JSON.parse(readFileSync('tests/comfy_contract/support/host-dependencies.json', 'utf8'));
        console.log(JSON.stringify(nativeMemberRequests(inventory).map(({owner,key}) => owner + '.' + key)));
    """
    actual = set(
        json.loads(
            subprocess.check_output(
                ["node", "--import", "tsx", "--input-type=module", "-e", script],
                cwd=ROOT,
                text=True,
            )
        )
    )
    for reference in (SUPPORT / "reference-images").glob("*/native-members.json"):
        members = json.loads(reference.read_bytes())
        missing = {
            f"{owner}.{key}" for owner, fields in members.items() for key in fields
        } - actual
        assert (
            not missing
        ), f"{reference.parent.name}: restore the native receiver classifications for {sorted(missing)}"


def test_live_member_samples_cover_typed_receivers_and_reject_an_unknown_receiver() -> (
    None
):
    """Preserve socket, group and API checks as source expressions and historical forms change."""
    script = """
        import { nativeMemberRequests } from './tests/comfy_contract/support/NativeMemberRequests.ts';
        console.log(JSON.stringify(nativeMemberRequests({
          'graph.ts': ['typed host member ComfyInput.link', 'host member input?.link',
                       'typed host member ComfyOutput.links', 'typed host member ComfyGroup.title',
                       'typed host member ComfyHostApi.fetchApi', 'host widget change hook onWidgetChanged',
                       'host socket link field link', 'host socket link field links',
                       'host member nodeData.widgets']
        })));
        try { nativeMemberRequests({'feature.ts': ['typed host member NewComfyType.value']}); }
        catch (error) { console.log(error.message); }
    """
    output = subprocess.check_output(
        ["node", str(ROOT / "node_modules/tsx/dist/cli.mjs"), "--eval", script],
        cwd=ROOT,
        encoding="utf-8",
    ).splitlines()
    assert {(item["owner"], item["key"]) for item in json.loads(output[0])} == {
        ("input", "link"),
        ("input", "links"),
        ("output", "link"),
        ("output", "links"),
        ("group", "title"),
        ("api", "fetchApi"),
        ("node", "onWidgetChanged"),
    }
    assert (
        output[1]
        == "feature.ts: add a representative installed object for typed host member NewComfyType.value"
    )


def test_host_source_inventory_matches_checkout(tmp_path: Path) -> None:
    """Require updates to the source ledger when an adapter's observable dependency changes."""
    report = tmp_path / "artifacts" / "touch-points.json"
    subprocess.run(
        [
            sys.executable,
            "-m",
            "tools.compatibility.inventory",
            "--output",
            str(report),
        ],
        cwd=ROOT,
        check=True,
    )
    assert report.is_file()
    assert report.with_name("ownership-review.json").is_file()


def test_ownership_rejects_a_second_implementation_and_a_missing_owner(
    tmp_path: Path,
) -> None:
    """A refreshed dependency snapshot cannot authorize bypassing a declared interface."""
    policy = tmp_path / "owners.toml"
    owner = "sugarcubes/model_library/infrastructure/comfy_architecture_detector.py"
    policy.write_text(
        f'[[interaction]]\nname="detect models"\nowner="{owner}"\n'
        'dependencies=["host import target comfy.model_detection"]\n' + _FIXTURE,
        encoding="utf-8",
    )
    uses = [Touch(owner, 3, "host import target", "comfy.model_detection")]
    assert (
        verify_ownership(policy, uses)["host import target comfy.model_detection"].owner
        == owner
    )
    for snippet in (
        "from comfy import model_detection as impl",
        "from comfy.model_detection import detect_unet_config",
        "import comfy as cm\ncm.model_detection",
        'import importlib\nimportlib.import_module("comfy.model_detection")',
        'from importlib import import_module as resolve\nresolve("comfy.model_detection")',
        'import importlib as loader\nloader.import_module("comfy.model_detection")',
        'from sys import modules as loaded\nloaded.get("comfy.model_detection")',
        'import sys as runtime\nruntime.modules["comfy.model_detection"]',
    ):
        other = tmp_path / "consumer.py"
        other.write_text(snippet, encoding="utf-8")
        with pytest.raises(ValueError, match="consumer.py:") as failure:
            verify_ownership(
                policy,
                [
                    *uses,
                    *python_observations(str(other), other.read_text(encoding="utf-8")),
                ],
            )
        assert f"use {owner}" in str(failure.value)
    with pytest.raises(ValueError, match="no longer implements"):
        verify_ownership(policy, [])
    original = policy.read_text(encoding="utf-8")
    policy.write_text(
        original.replace(
            "test_cube_output_uses_comfy_execution_context", "test_deleted_fixture"
        ),
        encoding="utf-8",
    )
    with pytest.raises(ValueError, match="Missing executable compatibility fixtures"):
        verify_ownership(policy, uses)
    policy.write_text(original * 2, encoding="utf-8")
    with pytest.raises(ValueError, match="repeated host interaction"):
        verify_ownership(policy, uses)


def test_private_host_members_cannot_gain_a_new_or_grandfathered_caller(
    tmp_path: Path,
) -> None:
    """Allow historical callers to shrink while enforcing ownership on every new direct contact."""
    policy = tmp_path / "policy.toml"
    base = (
        'protected_kinds=["host private member"]\n'
        '[[interaction]]\nname="links"\nowner="links.ts"\n'
        'dependencies=["host private member _links"]\n'
        + _FIXTURE
        + '[legacy]\n"host private member _nodes"=["cards.ts"]\n'
    )
    policy.write_text(base, encoding="utf-8")
    owner = Touch("links.ts", 2, "host private member", "_links")
    old = Touch("cards.ts", 3, "host private member", "_nodes")
    verify_ownership(policy, [owner, old])
    with pytest.raises(ValueError, match="new.ts:5"):
        verify_ownership(
            policy, [owner, old, Touch("new.ts", 5, old.kind, old.assumption)]
        )
    with pytest.raises(ValueError, match="retired legacy"):
        verify_ownership(policy, [owner])
    observed = frozenset({"host private member _links", "host private member _nodes"})
    with pytest.raises(ValueError, match="New legacy"):
        check_legacy_growth(
            base.replace('["cards.ts"]', '["cards.ts","new.ts"]'), base, observed
        )
    check_legacy_growth(base.partition("[legacy]")[0], base, observed)
    with pytest.raises(ValueError, match="Removed Comfy ownership"):
        check_legacy_growth(
            base.replace('protected_kinds=["host private member"]', ""), base, observed
        )


def test_native_private_keys_resolve_through_reflection_and_key_aliases(
    tmp_path: Path,
) -> None:
    """Identify native access at the caller even when TypeScript aliases a reflection API."""
    frontend = tmp_path / "frontend"
    types = frontend / "comfyui/ui/types"
    types.mkdir(parents=True)
    (types / "graph.ts").write_text(
        "export interface ComfyGraph { _nodes?: unknown[]; _links?: object }",
        encoding="utf-8",
    )
    (tmp_path / "tsconfig.json").write_text(
        '{"compilerOptions":{"target":"ES2022","strict":true},"include":["frontend"]}',
        encoding="utf-8",
    )
    (frontend / "consumer.ts").write_text(
        "declare const root: Record<string, unknown>;\n"
        "declare const key: '_nodes' | '_links';\n"
        "const read = Reflect.get;\n"
        "read(root, '_nodes');\n"
        "Object.hasOwn(root, '_links');\n"
        "key in root;\n"
        "root[key];\n"
        "const { [key]: value } = root;\n"
        "const unrelated = { get(_: object, label: string) { return label; } };\n"
        "unrelated.get(root, '_nodes');\n"
        "read(root, '_vnode');\n"
        "const { $pinia: store } = root;\n"
        "Object.hasOwn(root, 'subTree');\n"
        "root.getLink;\n"
        "read(root, 'getLink');\n"
        "root['getLink'];\n"
        "interface SugarConnection { getLink(id: number): unknown }\n"
        "declare const connection: SugarConnection;\n"
        "connection.getLink(0);\n"
        "read(root, 'imgs');\n"
        "const { getLink: graphLookup } = root;\n"
        "const { getLink: sugarLookup } = connection;\n"
        "interface ComfyNode { id?: string | number; subgraph?: unknown }\n"
        "interface Wrapper extends ComfyNode { title: string }\n"
        "declare const wrapper: Wrapper;\n"
        "read(wrapper, 'subgraph');\n"
        "const { subgraph } = wrapper;\n"
        "declare const internal: {subgraph: string};\n"
        "internal.subgraph;\n"
        "interface ComfyEditorCanvas { subgraph?: object; graph?: object }\n"
        "declare const canvas: ComfyEditorCanvas;\n"
        "canvas['subgraph'] ?? canvas.graph;\n"
        "read(wrapper, 'id');\n"
        "const { id: nodeId } = wrapper;\n"
        "declare const note: {id: string};\n"
        "note.id;\n"
        "const header = `node-header-${wrapper.id}`;\n"
        "const title = \"[data-testid = 'node-title']\";\n"
        "const nativeId = 'node-title';\n"
        "const editInput = 'node-title-input';\n"
        "interface ComfyLink { origin_id?: number; target?: string }\n"
        "declare const liveLink: ComfyLink;\n"
        "read(liveLink, 'target');\n"
        "const { origin_id: sourceId } = liveLink;\n"
        "read(root, 'target_id');\n"
        "interface WorkflowEndpoint { origin_id: string; target: string }\n"
        "declare const normalized: WorkflowEndpoint;\n"
        "normalized.origin_id; normalized.target;\n"
        "declare const app: { ui: Record<string, unknown> };\n"
        "const { ui: nativeUi } = app;\n"
        "const alias = nativeUi;\n"
        "read(alias, 'settings');\n"
        "const { settings: registry } = app.ui;\n"
        "const other = { ui: { settings: {} } };\n"
        "other.ui.settings;\n"
        "read(root, 'getSettingValue');\n"
        "const { setSettingValue: save } = root;\n"
        "app.ui.settings['addSetting'];\n"
        "root.settingsValues;\n"
        "const local = { addSetting() {} }; local.addSetting();\n"
        "interface ComfyNode { widgets?: object[] }\n"
        "read(wrapper, 'widgets');\n"
        "const { widgets: controls } = wrapper;\n"
        "Object.getOwnPropertyDescriptor(wrapper, 'widgets');\n"
        "const view = { widgets: [] }; view.widgets;\n"
        "interface ComfyWidget { name: string }; declare const field: ComfyWidget;\n"
        "read(field, 'name'); const { name: label } = field;\n"
        "const same = {name: 'domain label'}; read(same, 'name');\n"
        "interface ComfyNode {type?: string; class_type?: string}\n"
        "const { type: graphType } = wrapper; read(wrapper, 'class_type');\n"
        "const port = {type: 'IMAGE'}; read(port, 'type');\n"
        "read(field, 'advanced'); const {hidden: notShown} = field;\n"
        "Object.getOwnPropertyDescriptor(field, 'disabled');\n"
        "const button = {hidden: false, disabled: false}; read(button, 'hidden');\n"
        "interface ComfyNode { _collapsed_width?: number; pos?: number[]; size?: number[]; setSize?(v: number[]): void }\n"
        "read(wrapper, 'pos'); const {size: nativeSize, _collapsed_width: cached} = wrapper;\n"
        "Object.getOwnPropertyDescriptor(wrapper, 'setSize'); read(wrapper, '_collapsed_width');\n"
        "const documentNode = {pos: [1, 2], size: [3, 4], _collapsed_width: 12}; read(documentNode, 'pos'); documentNode._collapsed_width;\n"
        "interface PanelNode extends Wrapper {pos: number[]; size: number[]}\n"
        "declare const panelNode: PanelNode; read(panelNode, 'pos'); panelNode.size;\n"
        "interface ComfyWidget {last_value?: unknown}\n"
        "read(field, 'last_value'); const {last_value: oldField} = field;\n"
        "interface ComfyNode {onWidgetChanged?: unknown}\n"
        "read(panelNode, 'onWidgetChanged'); Object.getOwnPropertyDescriptor(wrapper,'onWidgetChanged');\n"
        "const documentFields = {last_value:'last',onWidgetChanged:false}; documentFields.last_value; documentFields.onWidgetChanged;\n"
        "declare const graph: {name: string}; field.name; graph.name;\n"
        "declare const dynamicField: 'name' | 'last_value'; field[dynamicField];\n"
        "const fieldLabel = 'name' as const; field[fieldLabel];\n"
        "read(wrapper, 'getSlotPosition'); Object.hasOwn(wrapper, 'getConnectionPos');\n"
        "const localLayout = {getSlotPosition() {}, getConnectionPos() {}}; localLayout.getSlotPosition();\n"
        "declare const nativeBus: Record<string, unknown>; const {dispatchCustomEvent: publish} = nativeBus; Reflect.get(nativeBus, 'dispatchCustomEvent');\n"
        "const localBus = {dispatchCustomEvent() {}}; localBus.dispatchCustomEvent();\n"
        "declare const redrawGraph: import('./comfyui/ui/types/graph').ComfyGraph; redrawGraph.setDirtyCanvas; Reflect.get(nativeBus,'setDirtyCanvas');\n"
        "const historyPort = {setDirtyCanvas() {}}; historyPort.setDirtyCanvas();\n"
        "field.value ?? field.last_value ?? field.options?.value;\n"
        "declare const different: ComfyWidget; field.value ?? different.last_value ?? field.options?.value;\n"
        "redrawGraph.onConfigure; read(redrawGraph,'onSerialize');\n"
        "const localDocument = {onSerialize() {}}; localDocument.onSerialize();\n",
        encoding="utf-8",
    )
    result = subprocess.check_output(
        [
            "node",
            str(ROOT / "node_modules/tsx/dist/cli.mjs"),
            str(ROOT / "scripts/compatibility/frontend-inventory.ts"),
        ],
        input=json.dumps(
            ["frontend/consumer.ts", "frontend/comfyui/ui/types/graph.ts"]
        ),
        cwd=tmp_path,
        encoding="utf-8",
    )
    assert {
        (row["line"], row["assumption"])
        for row in json.loads(result)
        if row["kind"] == "host slot position"
    } == {(89, "getSlotPosition"), (89, "getConnectionPos")}
    assert {
        (row["line"], row["assumption"])
        for row in json.loads(result)
        if row["kind"] == "host API event dispatcher"
    } == {(91, "dispatchCustomEvent")}
    assert {
        (row["line"], row["assumption"])
        for row in json.loads(result)
        if row["kind"] == "host graph redraw"
    } == {(93, "setDirtyCanvas")}
    assert {
        (row["line"], row["assumption"])
        for row in json.loads(result)
        if row["kind"] == "host workflow persistence hook"
    } == {(97, "onConfigure"), (97, "onSerialize")}
    entries = [Touch(**row) for row in json.loads(result)]
    assert {
        (entry.line, entry.assumption)
        for entry in entries
        if entry.kind == "typed host member"
        and entry.line >= 95
        and entry.native_dependency == "host previous widget value last_value"
    } == {
        (95, "ComfyWidget.value"),
        (95, "ComfyWidget.last_value"),
        (95, "ComfyWidget.options"),
        (96, "ComfyWidget.last_value"),
    }
    source = "frontend/consumer.ts"
    name_dependency = "host widget identity name"
    owner = OwnedInteraction("native widget name", source, "Read the native name.", ())
    claims = {name_dependency: owner}
    assert {
        entry.assumption: interaction_for_touch(entry, claims)
        for entry in entries
        if entry.kind == "host member" and 86 <= entry.line <= 88
    } == {
        "field.name": owner,
        "graph.name": None,
        "field[dynamicField]": None,
        "field[fieldLabel]": owner,
    }
    assert (
        interaction_for_touch(
            Touch(
                "other.ts",
                1,
                "host member",
                "field.name",
                native_dependency=name_dependency,
            ),
            claims,
        )
        is None
    )
    assert {
        (item["line"], item["kind"], item["assumption"])
        for item in json.loads(result)
        if item["kind"] in {"host previous widget value", "host widget change hook"}
    } == {
        (82, "host previous widget value", "last_value"),
        (84, "host widget change hook", "onWidgetChanged"),
        (87, "host previous widget value", "last_value"),
        (95, "host previous widget value", "last_value"),
        (96, "host previous widget value", "last_value"),
    }
    assert {
        (item["line"], item["assumption"])
        for item in json.loads(result)
        if item["kind"] == "host private member"
    } == {
        (4, "_nodes"),
        (5, "_links"),
        (11, "_vnode"),
        (12, "$pinia"),
        (13, "subTree"),
        (20, "imgs"),
        *((line, key) for line in (6, 7, 8) for key in ("_nodes", "_links")),
    }
    assert {
        item["line"] for item in json.loads(result) if item["kind"] == "host graph hook"
    } == {14, 15, 16, 21}
    assert {
        item["line"]
        for item in json.loads(result)
        if item["kind"] == "host node attachment"
    } == {26, 27}
    assert {
        (item["line"], item["assumption"])
        for item in json.loads(result)
        if item["kind"] == "host editor canvas"
    } == {(32, "subgraph"), (32, "graph")}
    assert {
        item["line"]
        for item in json.loads(result)
        if item["kind"] == "host node identity"
    } == {33, 34, 37}
    assert {
        (item["line"], item["assumption"])
        for item in json.loads(result)
        if item["kind"] == "host node landmark"
    } == {(37, "node-header-"), (38, "node-title"), (39, "node-title")}
    assert {
        (item["line"], item["assumption"])
        for item in json.loads(result)
        if item["kind"] == "host link endpoint"
    } == {(43, "target"), (44, "origin_id"), (45, "target_id")}
    assert {
        item["line"]
        for item in json.loads(result)
        if item["kind"] == "host UI registry"
    } == {52, 53, 58}
    assert {
        item["line"]
        for item in json.loads(result)
        if item["kind"] == "host node widget list"
    } == {62, 63, 64}
    assert {
        item["line"]
        for item in json.loads(result)
        if item["kind"] == "host widget identity"
    } == {67, 86, 87, 88}
    assert {
        (item["line"], item["assumption"])
        for item in json.loads(result)
        if item["kind"] == "host node class"
    } == {(70, "type"), (70, "class_type")}
    assert {
        (item["line"], item["assumption"])
        for item in json.loads(result)
        if item["kind"] == "host widget flag"
    } == {(72, "advanced"), (72, "hidden"), (73, "disabled")}
    assert {
        (item["line"], item["kind"], item["assumption"])
        for item in json.loads(result)
        if item["kind"]
        in {"host node position", "host node size", "host collapsed layout width"}
    } == {
        (76, "host node position", "pos"),
        (76, "host collapsed layout width", "_collapsed_width"),
        (77, "host collapsed layout width", "_collapsed_width"),
        (76, "host node size", "size"),
        (77, "host node size", "setSize"),
        (80, "host node position", "pos"),
        (80, "host node size", "size"),
    }
    assert {
        (item["line"], item["assumption"])
        for item in json.loads(result)
        if item["kind"] == "host settings operation"
    } == {
        (56, "getSettingValue"),
        (57, "setSettingValue"),
        (58, "addSetting"),
        (59, "settingsValues"),
    }


def test_inventory_visits_runtime_scripts_outside_the_frontend_tsconfig(
    tmp_path: Path,
) -> None:
    """A host dependency in a separate component must survive a successful inventory refresh."""
    (tmp_path / "tsconfig.json").write_text('{"files":[]}', encoding="utf-8")
    pack = tmp_path / "embedded"
    pack.mkdir()
    (pack / "panel.mts").write_text(
        "export const mode = 'Comfy.NewMode'; export const fill = 'var(--fg-color, #fff)';",
        encoding="utf-8",
    )
    (pack / "adapter.cjs").write_text(
        "module.exports = '/object_info';", encoding="utf-8"
    )
    command = [
        "node",
        str(ROOT / "node_modules/tsx/dist/cli.mjs"),
        str(ROOT / "scripts/compatibility/frontend-inventory.ts"),
    ]
    paths = ["embedded/panel.mts", "embedded/adapter.cjs"]
    result = subprocess.run(
        command,
        input=json.dumps(paths),
        cwd=tmp_path,
        text=True,
        capture_output=True,
        check=True,
    )
    assert {(row["path"], row["assumption"]) for row in json.loads(result.stdout)} == {
        (paths[0], "Comfy.NewMode"),
        (paths[0], "--fg-color"),
        (paths[1], "/object_info"),
    }
    missing = "embedded/missing.ts"
    failed = subprocess.run(
        command,
        input=json.dumps([missing]),
        cwd=tmp_path,
        text=True,
        capture_output=True,
        check=False,
    )
    assert failed.returncode != 0 and missing in failed.stderr


def test_vendor_chunk_prefixes_are_protected_outside_the_original_loader(
    tmp_path: Path,
) -> None:
    """A new source cannot bypass the vendor URL owner by inlining or recombining its regex."""
    (tmp_path / "tsconfig.json").write_text('{"files":[]}')
    (tmp_path / "feature.ts").write_text(
        "const copied = /Vendor-Vue-Core-|vendor-primevue-/i;\n"
        "const assembled = new RegExp('vendor-vue-core-' + '[^/]+');\n"
        "const local = 'vendor-sugarcubes-';\n"
        "const lookup = /function\\s+useNodeLayout/;\n"
        "const release = `${owner}.cleanupNodeRef(${id})`;\n"
        "const shared = '.getNodeLayoutRef(';\n"
        "const product = 'sugar_getNodeLayoutRef';\n"
    )
    entries = json.loads(
        subprocess.check_output(
            [
                "node",
                str(ROOT / "node_modules/tsx/dist/cli.mjs"),
                str(ROOT / "scripts/compatibility/frontend-inventory.ts"),
            ],
            cwd=tmp_path,
            input='["feature.ts"]',
            encoding="utf-8",
        )
    )
    assert {
        (entry["line"], entry["assumption"])
        for entry in entries
        if entry["kind"] == "host vendor chunk prefix"
    } == {(1, "vendor-vue-core-"), (1, "vendor-primevue-"), (2, "vendor-vue-core-")}
    assert {
        (entry["line"], entry["assumption"])
        for entry in entries
        if entry["kind"] == "host layout source symbol"
    } == {(4, "useNodeLayout"), (5, "cleanupNodeRef"), (6, "getNodeLayoutRef")}


def test_named_public_imports_are_direct_and_private_operations_still_require_ownership(
    tmp_path: Path,
) -> None:
    """Exercise real compiler contacts, growth policy and per-occurrence ownership decisions."""
    from tools.compatibility.ownership import unverified_contact_lines

    (tmp_path / "tsconfig.json").write_text('{"files":[]}')
    (tmp_path / "public.ts").write_text(
        "import { app as host } from '/scripts/app.js';\n"
        "import {\n api as events\n} from '/scripts/api.js';\n"
        "import type { ComfyApp } from '/scripts/app.js';\n"
        "export type { Erased } from '/scripts/internal.js';\n"
    )
    (tmp_path / "private.ts").write_text(
        "import { app, internals } from '/scripts/app.js';\n"
        "import * as everything from '/scripts/api.js';\n"
        "void import('/scripts/app.js');\n"
        "import '/scripts/app.js';\n"
        "app.__vue_app__;\n"
    )
    paths = ["public.ts", "private.ts"]
    contacts = [
        Touch(**row)
        for row in json.loads(
            subprocess.check_output(
                [
                    "node",
                    str(ROOT / "node_modules/tsx/dist/cli.mjs"),
                    str(ROOT / "scripts/compatibility/frontend-inventory.ts"),
                ],
                cwd=tmp_path,
                input=json.dumps(paths),
                text=True,
            )
        )
    ]
    policy = (ROOT / "tests/comfy_contract/support/host-ownership.toml").read_text()
    index = {
        path: [
            entry.kind + " " + entry.assumption
            for entry in contacts
            if entry.path == path
        ]
        for path in paths
    }
    required = new_unowned_contacts(policy, {}, index)
    unverified = unverified_contact_lines(required, contacts, {})
    assert not any(path == "public.ts" for path, _ in unverified)
    assert ("private.ts", "host module export /scripts/app.js#internals") in unverified
    assert ("private.ts", "host module export /scripts/app.js#*") in unverified
    assert ("private.ts", "host module export /scripts/api.js#*") in unverified
    assert ("private.ts", "host module activation /scripts/app.js") in unverified
    assert ("private.ts", "module, endpoint or setting /scripts/app.js") in unverified
    assert any(
        entry.kind == "host private member" and entry.assumption == "__vue_app__"
        for entry in contacts
    )
    write_scope_review(tmp_path / "review.json", paths, contacts, {})
    review = json.loads((tmp_path / "review.json").read_text())
    assert review["documented_import_sites"]["/scripts/api.js#api"]["public.ts"] == [
        2,
        4,
    ]
    assert review["direct_documented_import_observations"] == 5
    assert review["erased_type_import_observations"] == 2
    assert review["remaining_observations_for_review"] == len(contacts) - 7


def test_public_transport_provenance_keeps_host_routes_and_events_reviewable(
    tmp_path: Path,
) -> None:
    """Calling the public transport is supported, while the selected native route or event has its own contract."""
    from tools.compatibility.api_reference import documented_call

    (tmp_path / "tsconfig.json").write_text('{"files":[]}')
    (tmp_path / "transport.ts").write_text(
        "import {api as upstream} from '/scripts/api.js';\n"
        "const api=upstream; api.fetchApi('/sugarcubes/self-update/page-load');\n"
        "const nativeRoute='/internal'; api['fetchApi'](nativeRoute);\n"
        "api.addEventListener('logs',handler);\n"
        "function shadow(api:any) { api.fetchApi('/sugarcubes/own'); }\n"
        "const borrowed=api.fetchApi; borrowed('/sugarcubes/own');\n"
        "api.fetchApi=replacement;\n"
        "api.getRawLogs(); const {subscribeLogs:sub}=api; Reflect.get(api,'getRawLogs');\n"
        "const local={getRawLogs(){}}; local.getRawLogs();\n"
    )
    contacts = [
        Touch(**row)
        for row in json.loads(
            subprocess.check_output(
                [
                    "node",
                    str(ROOT / "node_modules/tsx/dist/cli.mjs"),
                    str(ROOT / "scripts/compatibility/frontend-inventory.ts"),
                ],
                cwd=tmp_path,
                input=json.dumps(["transport.ts"]),
                text=True,
            )
        )
    ]
    assert {
        (r.line, r.assumption)
        for r in contacts
        if r.kind == "documented frontend call" and documented_call(r)
    } == {(2, "api.fetchApi"), (3, "api.fetchApi"), (4, "api.addEventListener")}
    assert {
        (r.line, r.assumption, bool(documented_call(r)))
        for r in contacts
        if r.kind == "host transport"
    } == {
        (2, "fetchApi /sugarcubes/self-update/page-load", True),
        (3, "fetchApi /internal", False),
        (4, "addEventListener logs", False),
        (5, "fetchApi /sugarcubes/own", False),
    }
    assert not any(documented_call(r) for r in contacts if r.line >= 5)
    assert {
        (r.line, r.assumption)
        for r in contacts
        if r.kind == "host terminal feed method"
    } == {(8, "getRawLogs"), (8, "subscribeLogs")}


def test_native_request_paths_keep_forwarded_producers_verbs_and_opaque_branches(
    tmp_path: Path,
) -> None:
    """Report the actual route origin even when a public client is hidden behind local helpers."""
    (tmp_path / "tsconfig.json").write_text('{"files":[]}')
    host = "frontend/comfyui/ui/surface/frame/queue/ComfyQueueJobSource.ts"
    (tmp_path / host).parent.mkdir(parents=True)
    (tmp_path / host).write_text(
        "export interface ComfyQueueApi { fetchApi(path:string,init?:any):unknown }"
    )
    (tmp_path / "client.ts").write_text(
        "import type {ComfyQueueApi} from './frontend/comfyui/ui/surface/frame/queue/ComfyQueueJobSource';\n"
        "declare const client:ComfyQueueApi, extra:any, flag:boolean, id:string;\n"
        "function read(target:string){client.fetchApi(target, {headers:{}})}\n"
        "function relay(path:string){read(path)}\n"
        "relay(flag ? '/fresh' : externalAddress());\n"
        "client.fetchApi(`/api/items/${id}`, {...extra, method:'post'});\n"
        "client.fetchApi('/dynamic', {method:'post', ...extra});\n"
        "const fake={fetchApi(p:string){}}; fake.fetchApi('/local');\n"
        "client.fetchApi('/safe-spread',{method:'post', ...(flag ? {} : {body:id})});\n"
        "function endpoint(prefix:string){return prefix + '/detail'}\n"
        "endpoint('/unused'); client.fetchApi(endpoint('/selected'));\n"
        "class Area {readonly #send:(s:string)=>void; constructor(f:(s:string)=>void){this.#send=f} run(){this.#send('/injected')}}\n"
        "new Area(route => client.fetchApi(route));\n"
        "class Local {constructor(private send:(s:string)=>void){} run(){this.send('/owned-local')}}\n"
        "new Local(() => {});\n"
        "function dispatch(p:string, init?:any){client.fetchApi(p,init)}\n"
        "dispatch('/left',{method:'PUT'}); dispatch('/right');\n"
    )
    rows = [
        Touch(**row)
        for row in json.loads(
            subprocess.check_output(
                [
                    "node",
                    str(ROOT / "node_modules/tsx/dist/cli.mjs"),
                    str(ROOT / "scripts/compatibility/frontend-inventory.ts"),
                ],
                cwd=tmp_path,
                input=json.dumps([host, "client.ts"]),
                text=True,
            )
        )
    ]
    assert {
        (r.line, r.assumption) for r in rows if r.kind == "native request path"
    } == {
        (5, "GET /fresh"),
        (6, "POST /api/items/{}"),
        (7, "* /dynamic"),
        (9, "POST /safe-spread"),
        (10, "GET /selected/detail"),
        (12, "GET /injected"),
        (17, "PUT /left"),
        (17, "GET /right"),
    }
    assert [
        (r.line, r.assumption)
        for r in rows
        if r.kind == "unresolved native request path"
    ] == [(5, "GET externalAddress()")]


def test_plain_documented_reads_keep_private_uses_of_the_same_field_reviewable(
    tmp_path: Path,
) -> None:
    """Check exact receiver declarations and every use of a field within the same file."""
    from tools.compatibility.ownership import unverified_contact_lines

    graph = tmp_path / "frontend/comfyui/ui/types/graph.ts"
    graph.parent.mkdir(parents=True)
    graph.write_text(
        "export interface ComfyWidget { value:unknown; options:object; callback():void; last_value:unknown }\n"
        "export interface ComfyCanvas { selected_nodes:object; node_over:unknown; selectedItems:Set<unknown> }\n"
    )
    (tmp_path / "tsconfig.json").write_text('{"compilerOptions":{"strict":true}}')
    (tmp_path / "fixture.ts").write_text(
        "import type {ComfyWidget} from './frontend/comfyui/ui/types/graph.js';\n"
        "declare const widget:ComfyWidget;\n"
        "const input=widget.value;\n"
        "function options(){ return widget['options'] }\n"
        "widget.value=42;\n"
        "const cb=widget.callback;\n"
        "const previous=widget.last_value;\n"
        "const compared=widget.value===42;\n"
        "namespace feature { interface ComfyWidget {value:unknown}; declare const widget:ComfyWidget; const data=widget.value; }\n"
        "declare const canvas:import('./frontend/comfyui/ui/types/graph.js').ComfyCanvas;\n"
        "const legacy=canvas.selected_nodes; const hovered=canvas.node_over; const mutable=canvas.selectedItems;\n"
        "const read=() => widget.value; const compare=() => widget.value===42;\n"
    )
    contacts = [
        Touch(**row)
        for row in json.loads(
            subprocess.check_output(
                [
                    "node",
                    str(ROOT / "node_modules/tsx/dist/cli.mjs"),
                    str(ROOT / "scripts/compatibility/frontend-inventory.ts"),
                ],
                cwd=tmp_path,
                input=json.dumps(["fixture.ts"]),
                text=True,
            )
        )
    ]
    typed = [entry for entry in contacts if entry.kind == "typed host member"]
    assert {(e.line, e.assumption) for e in typed if documented_read(e)} == {
        (3, "ComfyWidget.value"),
        (4, "ComfyWidget.options"),
        (11, "ComfyCanvas.selected_nodes"),
        (11, "ComfyCanvas.node_over"),
        (12, "ComfyWidget.value"),
    }
    assert all(not documented_read(e) for e in typed if e.line in {5, 6, 7, 8, 9})
    policy = (ROOT / "tests/comfy_contract/support/host-ownership.toml").read_text()
    index = {"fixture.ts": [e.kind + " " + e.assumption for e in contacts]}
    missing = unverified_contact_lines(
        new_unowned_contacts(policy, {}, index), contacts, {}
    )
    assert ("fixture.ts", "typed host member ComfyWidget.options") not in missing
    assert missing[("fixture.ts", "typed host member ComfyWidget.value")] == 5
    assert ("fixture.ts", "typed host member ComfyWidget.last_value") in missing
    assert not documented_read(
        Touch(
            "fixture.ts",
            3,
            "typed host member",
            "ComfyWidget.value",
            native_dependency="host previous widget value last_value",
            plain_read="ComfyWidget.value",
        )
    )
    write_scope_review(tmp_path / "review.json", ["fixture.ts"], contacts, {})
    review = json.loads((tmp_path / "review.json").read_text())
    assert review["direct_documented_read_observations"] == sum(
        map(documented_read, contacts)
    )
    assert (
        review["remaining_observations_for_review"]
        == len(contacts) - review["direct_documented_read_observations"]
    )


def test_styles_in_multiline_templates_identify_each_authored_declaration_line(
    tmp_path: Path,
) -> None:
    """Localization of an appearance regression must survive multiline embedded styles."""
    file = tmp_path / "theme.ts"
    theme = tmp_path / "appearance/ThemeTokens.ts"
    theme.parent.mkdir()
    theme.write_text("export interface ThemeTokens { text:string; border?:string }")
    file.write_text(
        "const styles = `.card {\n"
        " --sc-surface: var(--spectrum-gray-900);\n color: var(--sc-surface);\n}`;\n"
        "import type {ThemeTokens} from './appearance/ThemeTokens.js';\n"
        "const light = {border:'gray'};\n"
        "const dark = {border:'black'};\n"
        "const official:ThemeTokens={text:'blue', ...(Math.random() ? light : dark)};\n"
        "namespace local { interface ThemeTokens { text:string }; const own:ThemeTokens={text:'red'}; }\n"
        "const css = `p {--sp-region-color:red; color:var(--sugarprompt-error-foreground)}`\n"
        "function paint(key:number, slot:number, arbitrary:string) {\n"
        "const chip = '--sp-reorder-native-' + String(key) + '-' + slot + '-outline:red';\n"
        "const target = `var(--sp-reorder-native-${key}-visibility,none)`;\n"
        "const dynamic = '--sp-unqualified-' + arbitrary + '-x'; }\n"
        "function gap(id: number | null) { return '--sp-cursor-' + String(id) + '-fill'; }"
    )
    (tmp_path / "tsconfig.json").write_text(
        '{"files":["theme.ts"],"compilerOptions":{"strictNullChecks":true}}'
    )
    rows = json.loads(
        subprocess.check_output(
            [
                "node",
                str(ROOT / "node_modules/tsx/dist/cli.mjs"),
                str(ROOT / "scripts/compatibility/frontend-inventory.ts"),
            ],
            cwd=tmp_path,
            input='["theme.ts"]',
            text=True,
        )
    )
    assert {
        (r["line"], r["kind"], r["assumption"])
        for r in rows
        if "CSS custom property" in r["kind"] or r["kind"] == "product theme role"
    } == {
        (2, "product CSS custom property", "--sc-surface"),
        (2, "CSS custom property", "--spectrum-gray-900"),
        (3, "product CSS custom property", "--sc-surface"),
        (6, "product theme role", "--sc-border"),
        (7, "product theme role", "--sc-border"),
        (8, "product theme role", "--sc-text"),
        (10, "product CSS custom property", "--sp-region-color"),
        (10, "product CSS custom property", "--sugarprompt-error-foreground"),
        (14, "product CSS custom property", "--sp-unqualified-"),
    }

    assert {
        (r["line"], r["assumption"])
        for r in rows
        if r["kind"] == "product CSS property pattern"
    } == {
        (12, "--sp-reorder-native-{number}-{number}-outline"),
        (13, "--sp-reorder-native-{number}-visibility"),
        (15, "--sp-cursor-{number|null}-fill"),
    }


def test_native_module_exports_follow_runtime_names_and_omit_erased_types(
    tmp_path: Path,
) -> None:
    """Cover renamed bindings, re-exports, defaults and namespaces through the production scanner."""
    (tmp_path / "tsconfig.json").write_text('{"files":[]}')
    (tmp_path / "feature.ts").write_text(
        "import api, { app as local, type Ignored } from '/scripts/facade.js';\n"
        "export { $el as element, type Erased } from '/scripts/ui.js';\n"
        "export type { OnlyType } from '/scripts/types.js';\n"
        "import * as legacy from '/scripts/legacy.js';\n"
        "export * from '/scripts/hooks.js';\n"
        "export * as owned from './our.js';\n"
    )
    entries = json.loads(
        subprocess.check_output(
            [
                "node",
                str(ROOT / "node_modules/tsx/dist/cli.mjs"),
                str(ROOT / "scripts/compatibility/frontend-inventory.ts"),
            ],
            cwd=tmp_path,
            input='["feature.ts"]',
            encoding="utf-8",
        )
    )
    assert {
        (e["line"], e["assumption"])
        for e in entries
        if e["kind"] == "host module export"
    } == {
        (1, "/scripts/facade.js#default"),
        (1, "/scripts/facade.js#app"),
        (2, "/scripts/ui.js#$el"),
        (4, "/scripts/legacy.js#*"),
        (5, "/scripts/hooks.js#*"),
    }


def test_dom_lookup_ownership_requires_the_claimed_selector_declaration(
    tmp_path: Path,
) -> None:
    """An equal string in another module has its own provenance, including after an alias import."""
    (tmp_path / "tsconfig.json").write_text('{"files":[]}')
    for module in ("native", "copy"):
        (tmp_path / (module + ".ts")).write_text("export const card = '.lg-node';")
    (tmp_path / "caller.ts").write_text(
        "import {card as imported} from './native';\n"
        "import {card as copy} from './copy';\n"
        "const alias = imported; document.querySelector(alias);\n"
        "document.querySelector(copy); document.querySelector('.lg-node');\n"
        "document.getElementById('sugarcubes-local-style');\n"
        "const exact = '[data-testid=\"a.b\"]'; document.querySelector(exact);\n"
        "document.getElementById('a.b'); document.querySelector('button');\n"
        "declare const which: 'button' | 'article'; document.querySelector(which);\n"
        "document.querySelector('.sc-panel > .plugin-slot');\n"
        "document.querySelector('[data-sc-row], [aria-label=Toolbar]');\n"
        "document.querySelector('.sc-panel'); document.querySelector('[data-sc-row]');\n"
        "declare const target: '.sc-alone' | '.outside'; document.querySelector(target);\n"
    )
    data = json.loads(
        subprocess.check_output(
            [
                "node",
                str(ROOT / "node_modules/tsx/dist/cli.mjs"),
                str(ROOT / "scripts/compatibility/frontend-inventory.ts"),
            ],
            cwd=tmp_path,
            input=json.dumps(["native.ts", "copy.ts", "caller.ts"]),
            text=True,
        )
    )
    entries = [Touch(**row) for row in data]
    assert {
        (entry.line, entry.assumption) for entry in entries if entry.kind == "DOM probe"
    } == {
        (3, ".lg-node"),
        (4, ".lg-node"),
        (6, '[data-testid="a.b"]'),
        (7, "ID=a.b"),
        (7, "button"),
        (8, "article"),
        (8, "button"),
        (9, ".sc-panel > .plugin-slot"),
        (10, "[data-sc-row], [aria-label=Toolbar]"),
        (12, ".outside"),
    }
    lookups = [
        entry for entry in entries if entry.kind == "DOM lookup" and entry.line <= 5
    ]
    assert [(entry.path, entry.line, entry.declaration_owner) for entry in lookups] == [
        ("caller.ts", 3, "native.ts"),
        ("caller.ts", 4, "copy.ts"),
        ("caller.ts", 4, ""),
    ]
    rule = OwnedInteraction(
        "native cards", "native.ts", "find cards", ("fixture.ts::native card",)
    )
    out = tmp_path / "ownership.json"
    write_scope_review(
        out, ["caller.ts"], lookups, {"DOM selector declaration .lg-node": rule}
    )
    report = json.loads(out.read_bytes())
    assert (
        report["observations_with_owner"],
        report["delegated_observations"],
        report["observations_without_owner"],
    ) == (1, 1, 2)


def test_workflow_registry_ownership_follows_aliases_and_preserves_workflow_data_fields(
    tmp_path: Path,
) -> None:
    (tmp_path / "tsconfig.json").write_text(
        '{"files":[],"compilerOptions":{"target":"ES2022"}}'
    )
    (tmp_path / "host.ts").write_text(
        "declare const app: {extensionManager:{workflow:{activeWorkflow:object}}};\n"
        "const {extensionManager: services} = app;\n"
        "const registry = services['workflow'];\n"
        "const {activeWorkflow: document} = registry;\n"
        "const {workflow: otherRegistry} = app.extensionManager;\n"
        "Reflect.get(otherRegistry, 'activeWorkflow');\n"
        "const saved = {workflow:{activeWorkflow:'snapshot'}};\n"
        "const copy = saved.workflow.activeWorkflow;\n"
        "class Adapter { #current; constructor() { this.#current = registry } read() { return this.#current.activeWorkflow } }\n"
        "class Draft { #current = saved.workflow; read() { return this.#current.activeWorkflow } }\n"
    )
    rows = json.loads(
        subprocess.check_output(
            [
                "node",
                str(ROOT / "node_modules/tsx/dist/cli.mjs"),
                str(ROOT / "scripts/compatibility/frontend-inventory.ts"),
            ],
            cwd=tmp_path,
            input=json.dumps(["host.ts"]),
            text=True,
        )
    )
    contacts = {
        (row["line"], row["kind"], row["assumption"])
        for row in rows
        if row["kind"]
        in {
            "host extension registry",
            "host workflow registry",
            "host selected workflow",
        }
    }
    assert contacts == {
        (2, "host extension registry", "extensionManager"),
        (3, "host workflow registry", "workflow"),
        (4, "host selected workflow", "activeWorkflow"),
        (5, "host extension registry", "extensionManager"),
        (5, "host workflow registry", "workflow"),
        (6, "host selected workflow", "activeWorkflow"),
        (9, "host selected workflow", "activeWorkflow"),
    }


def test_registered_extension_fields_follow_the_actual_comfy_call(
    tmp_path: Path,
) -> None:
    """Collect new hooks and spread commands from aliased registrations and exclude other objects."""
    declaration = tmp_path / "types/comfyui/app.d.ts"
    declaration.parent.mkdir(parents=True)
    declaration.write_text(
        "interface ComfyApp { registerExtension(value: object): void }\nexport const app: ComfyApp;"
    )
    local = tmp_path / "frontend/comfyui/ui/types/extension.ts"
    local.parent.mkdir(parents=True)
    local.write_text(
        "export interface SugarCubesHostApp { registerExtension?(value: object): void }"
    )
    (tmp_path / "tsconfig.json").write_text(
        json.dumps(
            {
                "compilerOptions": {
                    "paths": {"/scripts/app.js": ["./types/comfyui/app.d.ts"]}
                }
            }
        )
    )
    (tmp_path / "fields.ts").write_text(
        "export const commands = { menuCommands: ['Open'] };\n"
        "export const native = { name: 'Sugar.Test', ...commands, newComfyHook() {} };"
    )
    (tmp_path / "entry.ts").write_text(
        "import { app as host } from '/scripts/app.js';\n"
        "import type { SugarCubesHostApp } from './frontend/comfyui/ui/types/extension';\n"
        "function local(host: SugarCubesHostApp) { host.registerExtension?.({name:'Sugar.Local', future() {}}) }\n"
        "import { native as extension } from './fields';\n"
        "const register = host.registerExtension; register(extension);\n"
        "host.registerExtension({ name: 'Sugar.Other', newComfyHook() {} });\n"
        "const unrelated = {registerExtension(a: object) {}}; unrelated.registerExtension({name: 'fake', setup() {}});\n"
        "function unknown(value: object) { host.registerExtension(value) }"
    )
    result = subprocess.run(
        [
            "node",
            str(ROOT / "node_modules/tsx/dist/cli.mjs"),
            str(ROOT / "scripts/compatibility/frontend-inventory.ts"),
        ],
        cwd=tmp_path,
        input=json.dumps(["entry.ts", "fields.ts"]),
        check=True,
        capture_output=True,
        text=True,
    )
    registrations = [
        row.get("native_dependency")
        for row in json.loads(result.stdout)
        if row["kind"] == "typed host member"
        and row["assumption"] == "ComfyApp.registerExtension"
    ]
    assert registrations.count("register host extension Sugar.Other") == 1
    assert None in registrations
    assert {
        (row["path"], row["kind"], row["assumption"])
        for row in json.loads(result.stdout)
        if "extension" in row["kind"]
    } == {
        ("entry.ts", "register host extension", "Sugar.Test"),
        ("entry.ts", "register host extension", "Sugar.Other"),
        ("entry.ts", "register host extension", "Sugar.Local"),
        ("entry.ts", "registered extension hook", "Sugar.Local.future"),
        ("entry.ts", "registered extension field", "Sugar.Local.name"),
        ("fields.ts", "registered extension hook", "Sugar.Test.newComfyHook"),
        ("fields.ts", "registered extension field", "Sugar.Test.name"),
        ("fields.ts", "registered extension field", "Sugar.Test.menuCommands"),
        ("entry.ts", "registered extension hook", "Sugar.Other.newComfyHook"),
        ("entry.ts", "registered extension field", "Sugar.Other.name"),
        ("entry.ts", "unresolved extension registration", "value"),
    }


def test_duplicate_registration_is_rejected_even_inside_its_owner(
    tmp_path: Path,
) -> None:
    policy = tmp_path / "owners.toml"
    policy.write_text(
        '[[interaction]]\nname="install"\nowner="entry.ts"\n'
        'dependencies=["register host extension Sugar.Example"]\n' + _FIXTURE
    )
    entries = [
        Touch("entry.ts", line, "register host extension", "Sugar.Example")
        for line in (10, 12)
    ]
    with pytest.raises(
        ValueError, match=r"one registration site: entry.ts:10, entry.ts:12"
    ):
        verify_ownership(policy, entries)


def test_registered_hooks_match_each_browser_on_the_pinned_host() -> None:
    """Require an independent installed-host reference for each contributed callback."""
    ledger = json.loads((SUPPORT / "host-dependencies.json").read_bytes())
    contributed: dict[str, set[str]] = {}
    for values in ledger.values():
        for dependency in values:
            if dependency.startswith("registered extension hook "):
                extension, hook = dependency.removeprefix(
                    "registered extension hook "
                ).rsplit(".", 1)
                contributed.setdefault(extension, set()).add(hook)
    for browser in ("chromium", "firefox"):
        sample = json.loads(
            (
                SUPPORT / "reference-images" / browser / "extension-registration.json"
            ).read_bytes()
        )
        assert contributed == {
            ext["name"]: set(ext["hooks"]) for ext in sample["extensions"]
        }


def test_style_inventory_traces_each_named_property_to_its_specific_consumers() -> None:
    ledger = json.loads((SUPPORT / "host-dependencies.json").read_bytes())
    owner = "frontend/comfyui/ui/core/ComfyStyleProperties.ts"
    assert "CSS custom property --comfy-menu-bg" in ledger[owner]
    assert (
        "native CSS consumer --comfy-menu-bg"
        in ledger["frontend/comfyui/ui/surface/appearance/OwnedColorScheme.ts"]
    )
    assert (
        "native CSS consumer --p-toast-blur"
        in ledger[
            "frontend/comfyui/ui/output_canvas/infrastructure/NativeCanvasBackdrops.ts"
        ]
    )
    assert (
        "native CSS consumer --p-toast-blur"
        not in ledger["frontend/comfyui/ui/surface/appearance/OwnedColorScheme.ts"]
    )


def test_native_theme_properties_cannot_be_reintroduced_in_standalone_styles_or_markup(
    tmp_path: Path, monkeypatch: pytest.MonkeyPatch
) -> None:
    monkeypatch.setattr(inventory, "ROOT", tmp_path)
    (tmp_path / "panel.css").write_text(
        "span {color: var(\n --fg-color, var(--sugarcubes-fallback)); --interface-stroke: red; --sp-local:var(--sugarprompt-content-inset); top:var(--sugarcube-boundary-position)}"
    )
    (tmp_path / "panel.html").write_text(
        '<script>style.getPropertyValue("--fg-color")</script>'
    )
    assert {
        t.assumption
        for t in inventory.native_edges("panel.css")
        if t.kind == "product CSS custom property"
    } == {
        "--sugarcubes-fallback",
        "--sp-local",
        "--sugarprompt-content-inset",
        "--sugarcube-boundary-position",
    }
    contacts = [
        touch
        for path in ("panel.css", "panel.html")
        for touch in inventory.native_edges(path)
        if touch.kind == "CSS custom property"
    ]
    assert [(touch.path, touch.line, touch.assumption) for touch in contacts] == [
        ("panel.css", 2, "--fg-color"),
        ("panel.css", 2, "--interface-stroke"),
        ("panel.html", 1, "--fg-color"),
    ]
    policy = tmp_path / "owners.toml"
    policy.write_text(
        '[[interaction]]\nname="read foreground"\nowner="theme.ts"\ndependencies=["CSS custom property --fg-color"]\n'
        + _FIXTURE
    )
    with pytest.raises(ValueError, match="panel.css"):
        verify_ownership(
            policy,
            [Touch("theme.ts", 1, "CSS custom property", "--fg-color"), *contacts],
        )


def test_authored_styles_and_html_cannot_bypass_native_header_ownership(
    tmp_path: Path, monkeypatch: pytest.MonkeyPatch
) -> None:
    """Find Comfy title and header contacts through stylesheet selectors and embedded markup."""
    monkeypatch.setattr(inventory, "ROOT", tmp_path)
    (tmp_path / "theme.css").write_text(
        "[data-testid\n ^= 'node-header-'] { padding: 0 }\n"
        "[data-testid = node-title] { color: red }\n"
        "[data-testid=node-title-input] { color: blue }",
        encoding="utf-8",
    )
    (tmp_path / "panel.html").write_text(
        '<h2 data-testid="node-header-projected"><span data-testid="node-title"></span></h2>',
        encoding="utf-8",
    )
    observed = {
        (item.path, item.line, item.assumption)
        for path in ("theme.css", "panel.html")
        for item in inventory.native_edges(path)
        if item.kind == "host node landmark"
    }
    assert observed == {
        ("theme.css", 1, "node-header-"),
        ("theme.css", 3, "node-title"),
        ("panel.html", 1, "node-header-"),
        ("panel.html", 1, "node-title"),
    }


def test_native_card_landmarks_in_markup_and_styles_preserve_exact_and_prefixed_ids(
    tmp_path: Path, monkeypatch: pytest.MonkeyPatch
) -> None:
    """Detect reintroduced literals in CSS and HTML while leaving unrelated test IDs alone."""
    monkeypatch.setattr(inventory, "ROOT", tmp_path)
    (tmp_path / "row.css").write_text(
        '[data-testid="widget-layout-field-label-extra"] { color: blue; }\n'
        '[data-testid^="node-body-"] [data-testid="widget-layout-field-label"] { color: red; }\n'
        '[data-testid="node-collapse-button"],[data-testid="advanced-inputs-button"] {}\n'
    )
    (tmp_path / "view.html").write_text(
        '<div data-testid="node-inner-wrapper"><div data-testid="node-body-42"></div></div>'
        '<button data-testid="subgraph-enter-button"></button>'
        '<i class="lg-node-header-preview" data-node-id-copy="x"></i>\n'
        '<i class="lg-node-header" data-node-id="x" data-widgets-grid-node-id="x"></i>'
    )
    assert {
        (e.path, e.line, e.assumption)
        for path in ("row.css", "view.html")
        for e in inventory.native_edges(path)
        if e.kind == "host node landmark"
    } == {
        ("row.css", 2, "node-body-"),
        ("row.css", 2, "widget-layout-field-label"),
        ("row.css", 3, "node-collapse-button"),
        ("row.css", 3, "advanced-inputs-button"),
        ("view.html", 1, "subgraph-enter-button"),
        ("view.html", 1, "node-inner-wrapper"),
        ("view.html", 1, "node-body-"),
        ("view.html", 2, "lg-node-header"),
        ("view.html", 2, "data-node-id"),
        ("view.html", 2, "data-widgets-grid-node-id"),
    }


def test_dialog_structure_is_discovered_in_markup_and_css_without_matching_prefixed_classes(
    tmp_path: Path, monkeypatch: pytest.MonkeyPatch
) -> None:
    monkeypatch.setattr(inventory, "ROOT", tmp_path)
    for path, contents in {
        "modal.html": '<section class="p-dialog"><header class="p-dialog-header"><b class="p-dialog-title"></b></header></section>',
        "modal.css": ".p-dialog-footer,.p-dialog-content {}\n.sc-p-dialog-header,.p-dialog-title-extra {color:var(--p-dialog-content)}",
    }.items():
        (tmp_path / path).write_text(contents)
    assert {
        (touch.path, touch.line, touch.assumption)
        for path in ("modal.css", "modal.html")
        for touch in inventory.native_edges(path)
        if touch.kind == "host dialog class"
    } == {
        ("modal.html", 1, "p-dialog"),
        ("modal.html", 1, "p-dialog-header"),
        ("modal.html", 1, "p-dialog-title"),
        ("modal.css", 1, "p-dialog-footer"),
        ("modal.css", 1, "p-dialog-content"),
    }
    (tmp_path / "controls.css").write_text(
        ".p-button.p-component,textarea.p-inputtextarea.p-inputtext,.p-button-rounded {}\n"
        ".sc-p-button,.p-component-alternate {color:var(--p-button-primary-background)}"
    )
    assert [
        (r.line, r.assumption)
        for r in inventory.native_edges("controls.css")
        if r.kind == "host control class"
    ] == [
        (1, key)
        for key in (
            "p-button",
            "p-component",
            "p-inputtextarea",
            "p-inputtext",
            "p-button-rounded",
        )
    ]


def test_native_graph_container_cannot_be_inlined_in_markup_or_styles(
    tmp_path: Path, monkeypatch: pytest.MonkeyPatch
) -> None:
    monkeypatch.setattr(inventory, "ROOT", tmp_path)
    for name, source in {
        "panel.html": '<main id="graph-canvas-container"></main>',
        "panel.css": ".graph-canvas-container-extra {}\n#graph-canvas-container > canvas {}",
    }.items():
        (tmp_path / name).write_text(source)
    contacts = [
        touch
        for path in ("panel.css", "panel.html")
        for touch in inventory.native_edges(path)
        if touch.kind == "host graph container landmark"
    ]
    assert [(item.path, item.line) for item in contacts] == [
        ("panel.css", 2),
        ("panel.html", 1),
    ]
    policy = tmp_path / "owners.toml"
    policy.write_text(
        '[[interaction]]\nname="graph root"\nowner="root.ts"\n'
        'dependencies=["host graph container landmark graph-canvas-container"]\n'
        + _FIXTURE
    )
    with pytest.raises(ValueError, match="panel.css"):
        verify_ownership(
            policy,
            [Touch("root.ts", 1, contacts[0].kind, contacts[0].assumption), *contacts],
        )


def test_media_routes_and_card_landmarks_identify_exact_literals_and_declared_receivers(
    tmp_path: Path,
) -> None:
    """Cover ordinary fields, URL suffixes, merged selectors and app aliases."""
    (tmp_path / "tsconfig.json").write_text('{"compilerOptions":{"strict":true}}')
    (tmp_path / "fixture.ts").write_text(
        "declare const element: HTMLElement; const data = element.dataset; data['nodeId'];\n"
        "const local = {nodeId: 2}; local.nodeId;\n"
        "declare const app: Record<string, unknown>; const alias = app; alias['rootGraph'];\n"
        "const state = {rootGraph: 2}; state.rootGraph;\n"
        "fetch('/view?' + search); fetch(`/api/view?${search}`); fetch('/viewer');\n"
        "element.closest('.graph-canvas-panel'); element.closest('.graph-canvas-panel-preview');\n"
        "element.closest('.lg-node-header[data-node-id]');\n"
        "namespace Product { export interface DOMStringMap {nodeId: string}; declare const d: DOMStringMap; d.nodeId; }\n"
    )
    rows = json.loads(
        subprocess.check_output(
            [
                "node",
                str(ROOT / "node_modules/tsx/dist/cli.mjs"),
                str(ROOT / "scripts/compatibility/frontend-inventory.ts"),
            ],
            cwd=tmp_path,
            input=json.dumps(["fixture.ts"]),
            text=True,
        )
    )
    kinds = {
        "host application root graph",
        "host card dataset",
        "host file view route",
        "host graph container landmark",
        "host node landmark",
    }
    assert {
        (row["line"], row["kind"], row["assumption"])
        for row in rows
        if row["kind"] in kinds
    } == {
        (1, "host card dataset", "nodeId"),
        (3, "host application root graph", "rootGraph"),
        (5, "host file view route", "/view"),
        (5, "host file view route", "/api/view"),
        (6, "host graph container landmark", "graph-canvas-panel"),
        (7, "host node landmark", "data-node-id"),
        (7, "host node landmark", "lg-node-header"),
    }
    assert {
        row["assumption"]
        for row in rows
        if row["line"] == 6 and row["kind"] == "host selector or token"
    } == {".graph-canvas-panel"}


def test_native_prototypes_follow_aliases_and_report_unknown_keys_without_claiming_local_classes(
    tmp_path: Path,
) -> None:
    (tmp_path / "tsconfig.json").write_text(
        '{"files":[],"compilerOptions":{"target":"ES2022"}}'
    )
    (tmp_path / "view.ts").write_text(
        "interface LiteGraphHost { LGraphGroup: any; LGraphNode: any; }\n"
        "function inspect(root: LiteGraphHost, useGroup: boolean, key: string) {\n"
        "const ctor = root.LGraphGroup; const proto = ctor.prototype as any; proto.draw = replacement;\n"
        "const mixed = useGroup ? proto : root.LGraphNode.prototype; const {collapse} = mixed;\n"
        "Reflect.get(proto, 'configure'); proto[key]; }\n"
        "function local(window: any) { window.LiteGraph.LGraphGroup.prototype.draw(); window.LiteGraph.createNode(); }\n"
        "function factory(root: LiteGraphHost) { const alias = root; const {createNode} = alias; alias['createNode']; alias.unregisterNodeType(); }\n"
        "const installed = Reflect.get(globalThis, 'LiteGraph'); Reflect.set(installed, 'createNode', next);\n"
        "function injected(service: {createNode(): void}) { service.createNode(); }\n"
        "function shadow(Reflect: any) { Reflect.get(globalThis, 'LiteGraph').createNode(); }"
    )
    rows = json.loads(
        subprocess.check_output(
            [
                "node",
                str(ROOT / "node_modules/tsx/dist/cli.mjs"),
                str(ROOT / "scripts/compatibility/frontend-inventory.ts"),
            ],
            cwd=tmp_path,
            input=json.dumps(["view.ts"]),
            text=True,
        )
    )
    assert [row["line"] for row in rows if row["kind"] == "host type removal"] == [7]
    assert sorted(
        row["line"] for row in rows if row["kind"] == "host node factory"
    ) == [7, 7, 8]
    assert {
        (row["line"], row["kind"], row["assumption"])
        for row in rows
        if "prototype member" in row["kind"]
    } == {
        (3, "host prototype member", "LGraphGroup.draw"),
        (4, "host prototype member", "LGraphGroup.collapse"),
        (4, "host prototype member", "LGraphNode.collapse"),
        (5, "host prototype member", "LGraphGroup.configure"),
        (5, "unresolved host prototype member", "LGraphGroup[key]"),
    }


def test_imported_photoshop_app_keeps_editor_and_comfy_assumptions_distinct(
    tmp_path: Path,
) -> None:
    """The receiver's binding determines which application owns an ambiguous app access."""
    (tmp_path / "tsconfig.json").write_text('{"compilerOptions":{"strict":true}}')
    (tmp_path / "editor.ts").write_text(
        "import {app as native} from 'photoshop'; import * as adobe from 'photoshop';\n"
        "const app = native; app.activeDocument.id;\n"
        "function editor() { const app = adobe.app; app.activeDocument; }\n"
        "function shadow(app: any) { app.activeDocument; app.graph; }\n"
        "function uncertain() { let app = native; app = other; app.activeDocument; }\n"
    )
    rows = json.loads(
        subprocess.check_output(
            [
                "node",
                str(ROOT / "node_modules/tsx/dist/cli.mjs"),
                str(ROOT / "scripts/compatibility/frontend-inventory.ts"),
            ],
            cwd=tmp_path,
            input='["editor.ts"]',
            text=True,
        )
    )
    assert {
        (row["line"], row["assumption"])
        for row in rows
        if row["kind"] == "editor application member"
    } == {
        (2, "photoshop.app.activeDocument"),
        (2, "photoshop.app.activeDocument.id"),
        (3, "photoshop.app.activeDocument"),
    }
    assert {
        (row["line"], row["assumption"]) for row in rows if row["kind"] == "host member"
    } == {(4, "app.activeDocument"), (4, "app.graph"), (5, "app.activeDocument")}


def test_local_vue_mounts_keep_real_comfy_and_unknown_app_members_visible(
    tmp_path: Path,
) -> None:
    (tmp_path / "tsconfig.json").write_text(
        '{"files":[],"compilerOptions":{"target":"ES2022"}}'
    )
    (tmp_path / "view.ts").write_text(
        "import { createApp as mountVue } from 'vue'; import * as Vue from 'vue';\n"
        "const local = mountVue({}); const app = local; app.mount(root); app.config.idPrefix = 'sc';\n"
        "app.graph; app.customHostSurface;\n"
        "function host(app: any) { app.mount(root); app.config.errorHandler; }\n"
        "function namespace() { const app = Vue.createApp({}); app.unmount(); }\n"
        "function shadow(createApp: any) { const app = createApp({}); app.mount(root); }"
    )
    rows = json.loads(
        subprocess.check_output(
            [
                "node",
                str(ROOT / "node_modules/tsx/dist/cli.mjs"),
                str(ROOT / "scripts/compatibility/frontend-inventory.ts"),
            ],
            cwd=tmp_path,
            input=json.dumps(["view.ts"]),
            text=True,
        )
    )
    assert {
        (row["line"], row["assumption"]) for row in rows if row["kind"] == "host member"
    } == {
        (3, "app.graph"),
        (3, "app.customHostSurface"),
        (4, "app.mount"),
        (4, "app.config"),
        (4, "app.config.errorHandler"),
        (6, "app.mount"),
    }


def test_nested_graph_comparisons_follow_native_fields_through_aliases(
    tmp_path: Path,
) -> None:
    """Guard canvas/root identity without treating every documented graph read as an override."""
    types = "frontend/comfyui/ui/types/graph.ts"
    (tmp_path / types).parent.mkdir(parents=True)
    (tmp_path / types).write_text(
        "export interface ComfyGraph { getNodeById?: unknown };\n"
        "export interface ComfyCanvas { graph?: object }\n"
        "export interface ComfyApplication { canvas?: ComfyCanvas; graph?: object }\n"
    )
    (tmp_path / "tsconfig.json").write_text(
        '{"compilerOptions":{"strict":true,"target":"ES2022"}}'
    )
    (tmp_path / types).with_name("common.ts").write_text(
        "export function isRecord(v: unknown): v is object { return !!v && typeof v === 'object' }"
    )
    (tmp_path / "caller.ts").write_text(
        "import type { ComfyApplication } from './frontend/comfyui/ui/types/graph';\n"
        "declare const host: ComfyApplication;\n"
        "void (host.canvas?.graph !== host.graph);\n"
        "const {canvas,graph:root}=host; const shown=canvas?.['graph'];\n"
        "void (root === shown);\n"
        "void (root !== host.graph); void host.canvas?.graph;\n"
        "const local = {canvas:{graph:{}}, graph:{}};void (local.canvas.graph !== local.graph);\n"
        "void Object.is(host.graph, shown);\n"
        "void (host.canvas?.graph ?? host.graph); void (shown ?? root);\n"
        "void (root ?? host.canvas?.graph ?? host.graph);\n"
        "void (Reflect.get(canvas!, 'graph') ?? root);\n"
        "void (local.canvas.graph ?? local.graph); void (host.graph ?? shown);\n"
        "import {isRecord as valid} from './frontend/comfyui/ui/types/common';\n"
        "void (valid(host.canvas?.graph) ? local.canvas.graph : root);\n"
        "function active(canvas: Record<string, unknown>) {const alias=canvas; "
        "return valid(alias['graph']) ? alias.graph : null}\n"
        "void (valid(local.canvas.graph) ? local.canvas.graph : root);\n"
        "declare const nested: import('./frontend/comfyui/ui/types/graph').ComfyGraph;\n"
        "const source = nested; void source.getNodeById; void Reflect.get(source, 'getNodeById');\n"
        "const { getNodeById: current } = source;\n"
        "declare const product: {getNodeById(id:string):unknown}; void product.getNodeById;\n"
    )
    rows = json.loads(
        subprocess.check_output(
            [
                "node",
                str(ROOT / "node_modules/tsx/dist/cli.mjs"),
                str(ROOT / "scripts/compatibility/frontend-inventory.ts"),
            ],
            cwd=tmp_path,
            input=json.dumps([types, "caller.ts"]),
            text=True,
        )
    )
    assert [
        (entry["line"], entry["assumption"])
        for entry in rows
        if entry["kind"] == "host editor graph identity"
    ] == [
        (3, "displayed graph against root"),
        (5, "displayed graph against root"),
        (8, "displayed graph against root"),
    ]

    assert {
        (row["line"], row["assumption"])
        for row in rows
        if row["kind"] == "typed host member"
        and row.get("native_dependency")
        == "host editor graph identity displayed graph against root"
    } == {
        (3, "ComfyApplication.canvas"),
        (3, "ComfyApplication.graph"),
        (3, "ComfyCanvas.graph"),
        (8, "ComfyApplication.graph"),
    }

    assert [
        (row["line"], row["assumption"])
        for row in rows
        if row["kind"] == "host active graph selection"
    ] == [
        (9, "canvas before fallback"),
        (9, "canvas before fallback"),
        (10, "canvas before fallback"),
        (11, "canvas before fallback"),
        (15, "validated canvas graph"),
    ]

    assert {
        (row["line"], row["assumption"])
        for row in rows
        if row["kind"] == "host graph node lookup"
    } == {
        (line, "getNodeById")
        for line, text in enumerate(
            (tmp_path / "caller.ts").read_text().splitlines(), 1
        )
        if "const source = nested;" in text or "const { getNodeById:" in text
    }


def test_injected_node_registry_schema_probes_are_visible_without_a_host_import() -> (
    None
):
    """A node may implement the documented V1 API directly while feature probes keep an owner."""
    rows = python_observations(
        "feature.py",
        """
SINK = "OUTPUT_NODE"
class Own:
    RETURN_TYPES = ("IMAGE",)
    @classmethod
    def INPUT_TYPES(cls): return {}
def read(node):
    getattr(node, SINK, False)
    node.INPUT_TYPES()
    getattr(node, "GET_NODE_INFO_V1", None)
    return getattr(node, "RETURN_TYPES", ())
caption = "INPUT_TYPES"
def shadow(node, SINK):
    return getattr(node, SINK, False)
def delayed(node):
    from builtins import getattr as lookup
    local = "GET_NODE_INFO_V1"
    return lookup(node, local, None)

""",
    )
    assert {
        (r.line, r.kind, r.assumption)
        for r in rows
        if r.kind in {"host node schema", "node schema member"}
    } == {
        (8, "host node schema", "OUTPUT_NODE"),
        (9, "node schema member", "INPUT_TYPES"),
        (10, "host node schema", "GET_NODE_INFO_V1"),
        (11, "host node schema", "RETURN_TYPES"),
        (18, "host node schema", "GET_NODE_INFO_V1"),
    }


def test_serialized_link_tuple_access_requires_one_owner(tmp_path: Path) -> None:
    """Identify graph-derived tuples and preserve unrelated feature arrays with their own links."""
    (tmp_path / "tsconfig.json").write_text(
        '{"compilerOptions":{"strict":true,"target":"ES2022"}}'
    )
    (tmp_path / "fixture.ts").write_text(
        "type ComfyLinkTuple = readonly unknown[]; declare const tuple:ComfyLinkTuple;\n"
        "const other=tuple; const source=other[1];\n"
        "const [id,origin]=tuple;\n"
        "for(const field of tuple) {void field;}\n"
        "function parseLegacyLink(value: unknown) {const raw=Array.isArray(value)?value:null; return raw?.[3];}\n"
        "declare const data:Record<string,unknown>; for (const item of Array.isArray(data.links)?data.links:[]) {\n"
        "if(Array.isArray(item)) Reflect.get(item,2);}\n"
        "const navigation={links:[['home','about']]}; const words=navigation.links[0]; words[1];\n"
        "const coords:[number,number]=[1,2]; const [x,y]=coords;\n"
    )
    rows = json.loads(
        subprocess.check_output(
            [
                "node",
                str(ROOT / "node_modules/tsx/dist/cli.mjs"),
                str(ROOT / "scripts/compatibility/frontend-inventory.ts"),
            ],
            cwd=tmp_path,
            input='["fixture.ts"]',
            text=True,
        )
    )
    assert {r["line"] for r in rows if r["kind"] == "host serialized link"} == {
        2,
        3,
        4,
        5,
        7,
    }


def test_link_slots_recognize_native_links_and_dynamic_records(
    tmp_path: Path,
) -> None:
    """Identify live link socket access through native types and raw records while preserving local DTO fields."""
    (tmp_path / "tsconfig.json").write_text(
        '{"compilerOptions":{"strict":true,"target":"ES2022"}}'
    )
    (tmp_path / "fixture.ts").write_text(
        "interface ComfyLink {origin_slot?:number;target_slot?:number}; interface Snapshot {origin_slot:string};\n"
        "declare const native:ComfyLink, raw:Record<string,unknown>, local:Snapshot;\n"
        "native.origin_slot;\nconst {target_slot:slot}=native;\n"
        "Reflect.get(raw,'origin_slot');\nraw['target_slot'];\nlocal.origin_slot;\n"
    )
    rows = json.loads(
        subprocess.check_output(
            [
                "node",
                str(ROOT / "node_modules/tsx/dist/cli.mjs"),
                str(ROOT / "scripts/compatibility/frontend-inventory.ts"),
            ],
            cwd=tmp_path,
            input='["fixture.ts"]',
            text=True,
        )
    )
    assert {
        (r["line"], r["assumption"]) for r in rows if r["kind"] == "host link endpoint"
    } == {
        (3, "origin_slot"),
        (4, "target_slot"),
        (5, "origin_slot"),
        (6, "target_slot"),
    }


def test_subgraph_predicate_recognizes_native_nodes_and_record_probes_while_feature_predicates_remain_local(
    tmp_path: Path,
) -> None:
    """New callers cannot bypass identity ownership through brackets, reflection or destructuring."""
    (tmp_path / "tsconfig.json").write_text(
        '{"compilerOptions":{"strict":true,"target":"ES2022"}}'
    )
    (tmp_path / "fixture.ts").write_text(
        "interface ComfyNode {isSubgraphNode?():boolean}; interface Feature {isSubgraphNode():boolean};\n"
        "declare const node:ComfyNode, feature:Feature, candidate:object;\n"
        "node.isSubgraphNode?.();\nconst alias=node;alias['isSubgraphNode']?.();\n"
        "const {isSubgraphNode:test}=alias;\nReflect.get(candidate,'isSubgraphNode');\n"
        "feature.isSubgraphNode();\n"
    )
    rows = json.loads(
        subprocess.check_output(
            [
                "node",
                str(ROOT / "node_modules/tsx/dist/cli.mjs"),
                str(ROOT / "scripts/compatibility/frontend-inventory.ts"),
            ],
            cwd=tmp_path,
            input='["fixture.ts"]',
            text=True,
        )
    )
    assert {r["line"] for r in rows if r["kind"] == "host subgraph predicate"} == {
        3,
        4,
        5,
        6,
    }


def test_socket_links_are_owned_across_native_port_types_and_legacy_records(
    tmp_path: Path,
) -> None:
    """Graph-level link tables and independent DTOs keep their own meanings."""
    (tmp_path / "tsconfig.json").write_text(
        '{"compilerOptions":{"strict":true,"target":"ES2022"}}'
    )
    (tmp_path / "fixture.ts").write_text(
        """interface ComfyInput {link?:number;widget?:object}; interface ComfyOutput {links?:number[]};
declare const input:ComfyInput, output:ComfyOutput, socket:ComfyInput|ComfyOutput;
declare const legacy:{inputs:Record<string,unknown>[]}, graph:{links:object};
const next=input; next.link; next.link;
const {links}=output;
const key='links'; Reflect.get(socket,key);
const raw=legacy.inputs[0]; raw['link'];
graph.links; const dto={link:'href',links:['next']}; dto.link; Reflect.get(dto,key);
const binding=next; binding.widget; const {widget}=next; Reflect.get(raw,'widget');
const decoration={widget:{}}; decoration.widget;
"""
    )
    rows = json.loads(
        subprocess.check_output(
            [
                "node",
                str(ROOT / "node_modules/tsx/dist/cli.mjs"),
                str(ROOT / "scripts/compatibility/frontend-inventory.ts"),
            ],
            cwd=tmp_path,
            input='["fixture.ts"]',
            text=True,
        )
    )
    assert {
        (row["line"], row["column"])
        for row in rows
        if row["kind"] == "host socket widget binding"
    } == {(9, 21), (9, 44), (9, 74)}
    assert [
        row["column"]
        for row in rows
        if row["kind"] == "host socket link field" and row["line"] == 4
    ] == [19, 30]
    assert {
        (row["line"], row["assumption"])
        for row in rows
        if row["kind"] == "host socket link field"
    } == {(4, "link"), (5, "links"), (6, "links"), (7, "link")}


def test_another_raw_access_on_the_same_line_cannot_be_approved_by_refreshing_the_inventory() -> (
    None
):
    """Guard every compiler location while allowing repeats of a documented read and movement of existing code."""
    policy = 'review_new_prefixes = ["typed host member "]'
    dependency = "typed host member ComfyNode.inputs"
    first = Touch("consumer.ts", 8, "typed host member", "ComfyNode.inputs", column=4)
    second = Touch("consumer.ts", 8, "typed host member", "ComfyNode.inputs", column=19)
    documented = Touch(
        "consumer.ts", 9, first.kind, first.assumption, plain_read="ComfyNode.inputs"
    )
    baseline = contact_counts(pending_contact_sites(policy, [first], {}))
    repeated = pending_contact_sites(policy, [first, first, second, documented], {})
    assert repeated == {"consumer.ts": {dependency: [(8, 4), (8, 19)]}}
    with pytest.raises(
        ValueError, match=r"consumer.ts .*8:4, 8:19.*ComfyNode.inputs, 1 -> 2"
    ):
        check_contact_growth(baseline, repeated)
    relocated = Touch("consumer.ts", 19, first.kind, first.assumption, column=6)
    check_contact_growth(
        baseline, pending_contact_sites(policy, [documented, relocated], {})
    )
    check_contact_growth(baseline, {})


def test_preview_tensor_conversion_is_owned_without_claiming_other_tensor_consumers() -> (
    None
):
    """Recognize the torch class under aliases and the pixel materialization on a native preview."""
    source = """from importlib import import_module as load
import torch as numerical
from torch import Tensor as TensorType
first = getattr(load("torch"), "Tensor", None)
second = numerical.Tensor
isinstance(value, first); isinstance(value, second)
isinstance(value, TensorType)
pixels = tensor.detach().cpu().float().numpy()
cpu = tensor.detach().cpu()
pixels = cpu.numpy()
unrelated = array.numpy()
def unrelated(numerical, TensorType):
    return isinstance(value, numerical.Tensor) or isinstance(value, TensorType)
"""

    def sites(path: str) -> set[tuple[int, str]]:
        return {
            (entry.line, entry.assumption)
            for entry in python_observations(path, source)
            if entry.kind == "host input preview tensor"
        }

    assert sites("sugarcubes/input_canvas/preview.py") == {
        (6, "native Tensor class"),
        (7, "native Tensor class"),
        (8, "CPU pixel samples"),
        (10, "CPU pixel samples"),
    }
    assert sites("sugarcubes/runtime/mesh.py") == set()


def test_wider_ownership_review_preserves_preexisting_sites_and_checks_new_callers() -> (
    None
):
    """A newly guarded dependency enters the historical count once; newly introduced file/dependency pairs still fail."""
    old = 'review_new_prefixes = ["host adapter member "]\ninteraction = []'
    new = 'review_new_prefixes = ["host adapter member ", "host transport "]\ninteraction = []'
    event = Touch("queue.ts", 10, "host transport", "addEventListener logs")
    added = Touch("console.ts", 8, event.kind, event.assumption)
    dep = f"{event.kind} {event.assumption}"
    check_contact_growth({}, pending_contact_sites(old, [event, added], {}))
    assert new_unowned_contacts(
        new, {event.path: [dep]}, {event.path: [dep], added.path: [dep]}
    ) == {(added.path, dep)}
    assert contact_counts(pending_contact_sites(new, [event], {})) == {
        event.path: {dep: 1}
    }


def test_graph_topology_capability_distinguishes_host_guards_and_local_collections(
    tmp_path: Path,
) -> None:
    """Follow graph aliases and type predicates across both guard forms."""
    (tmp_path / "tsconfig.json").write_text(
        '{"compilerOptions":{"strict":true,"target":"ES2022"}}'
    )
    (tmp_path / "fixture.ts").write_text(
        """interface ComfyGraph { add?():void; remove?():void }
interface ObservableNativeSubgraph {add?():void; remove?():void}
declare const graph:ComfyGraph, unrelated:{ add():void; remove():void };
const alias=graph; typeof alias.add === 'function' && typeof alias.remove === 'function';
typeof graph['remove'] !== 'function' || typeof graph['add'] !== 'function';
typeof unrelated.add === 'function' && typeof unrelated.remove === 'function';
function accepts(value:Record<string,unknown>):value is ObservableNativeSubgraph {
 return !!value && typeof value.add === 'function' && typeof value.remove === 'function';
}
const { add: insert } = alias; insert?.();
Reflect.get(graph, 'remove');
unrelated.add();
declare const observed: ObservableNativeSubgraph & { clear():void };
declare const slot: 'add' | 'remove' | 'clear';
const previous = observed[slot];
observed[slot]?.();
declare const narrowed: Required<Pick<ComfyGraph, "add">>; narrowed.add();
"""
    )
    rows = json.loads(
        subprocess.check_output(
            [
                "node",
                str(ROOT / "node_modules/tsx/dist/cli.mjs"),
                str(ROOT / "scripts/compatibility/frontend-inventory.ts"),
            ],
            cwd=tmp_path,
            input='["fixture.ts"]',
            text=True,
        )
    )
    assert {
        row["line"] for row in rows if row["kind"] == "host graph topology probe"
    } == {4, 5, 8}
    assert {
        row["line"] for row in rows if row["kind"] == "host graph topology method"
    } == {4, 5, 8, 10, 11, 16, 17}
    assert {
        (row["line"], row["assumption"])
        for row in rows
        if row["kind"] == "host graph observation slot"
    } == {(15, member) for member in ("add", "remove", "clear")}


def test_native_graph_history_is_exclusive_across_direct_aliased_and_reflected_calls(
    tmp_path: Path,
) -> None:
    """A Sugar history port and a canvas change tracker have independent receiver contracts."""
    (tmp_path / "tsconfig.json").write_text(
        '{"compilerOptions":{"strict":true,"target":"ES2022"}}'
    )
    (tmp_path / "fixture.ts").write_text(
        "interface ComfyGraph {beforeChange?():void; afterChange?():void}\n"
        "declare const graph:ComfyGraph, rawGraphScope:{graph:Record<string,unknown>};\n"
        "const local=graph; local.beforeChange?.();\n"
        "const {afterChange}=graph;\n"
        "const key='beforeChange'; Reflect.get(rawGraphScope.graph,key);\n"
        "const aliased=rawGraphScope.graph; aliased['afterChange'];\n"
        "const tracker={} as Record<string,unknown>; tracker.beforeChange;\n"
        "const history={beforeChange(){},afterChange(){}}; history.afterChange();\n"
    )
    rows = json.loads(
        subprocess.check_output(
            [
                "node",
                str(ROOT / "node_modules/tsx/dist/cli.mjs"),
                str(ROOT / "scripts/compatibility/frontend-inventory.ts"),
            ],
            cwd=tmp_path,
            input='["fixture.ts"]',
            text=True,
        )
    )
    assert {
        (r["line"], r["assumption"]) for r in rows if r["kind"] == "host graph history"
    } == {
        (3, "beforeChange"),
        (4, "afterChange"),
        (5, "beforeChange"),
        (6, "afterChange"),
    }


def test_native_widget_root_drift_is_detected_across_property_access_forms(
    tmp_path: Path,
) -> None:
    """Feature graph facades may expose their own root independent of a live native node."""
    (tmp_path / "tsconfig.json").write_text(
        '{"compilerOptions":{"strict":true,"target":"ES2022"}}'
    )
    (tmp_path / "fixture.ts").write_text(
        "interface ComfyNode { [key:string]: unknown }; interface Workflow {rootGraph:object};\n"
        "declare const node:ComfyNode, workflow:Workflow;\n"
        "const alias=node; alias.rootGraph;\n"
        "const {rootGraph:root}=node;\n"
        "const key='rootGraph'; Reflect.get(alias,key);\n"
        "alias[key];\n"
        "workflow.rootGraph; Reflect.get(workflow,key);\n"
    )
    rows = json.loads(
        subprocess.check_output(
            [
                "node",
                str(ROOT / "node_modules/tsx/dist/cli.mjs"),
                str(ROOT / "scripts/compatibility/frontend-inventory.ts"),
            ],
            cwd=tmp_path,
            input='["fixture.ts"]',
            text=True,
        )
    )
    assert {
        (r["line"], r["assumption"])
        for r in rows
        if r["kind"] == "host node root graph"
    } == {(3, "rootGraph"), (4, "rootGraph"), (5, "rootGraph"), (6, "rootGraph")}


def test_native_canvas_graph_switch_cannot_bypass_its_owner(tmp_path: Path) -> None:
    """Read direct, computed, reflected and destructured host slots while leaving feature ports independent."""
    (tmp_path / "tsconfig.json").write_text(
        '{"compilerOptions":{"strict":true,"target":"ES2022"}}'
    )
    (tmp_path / "fixture.ts").write_text(
        "interface ComfyCanvas { setGraph(graph:object):void; openSubgraph(graph:object, node:object):void }\n"
        "interface EditorCommands { setGraph(graph:object):void; openSubgraph(graph:object, node:object):void }\n"
        "declare const canvas:ComfyCanvas, port:EditorCommands;\n"
        "canvas.setGraph({});\n"
        "const renamed=canvas; renamed['setGraph']({});\n"
        "const {setGraph:switchGraph}=canvas;\n"
        "Reflect.get(canvas,'setGraph');\n"
        "port.setGraph({});\n"
        "const {openSubgraph:open}=renamed; Reflect.get(canvas,'openSubgraph');\n"
        "declare const app:Record<string,unknown>; declare function requireRecord(value:unknown,label:string):Record<string,unknown>;\n"
        "const actual=requireRecord(app.canvas, 'Comfy canvas'); actual.openSubgraph;\n"
        "port.openSubgraph({},{});\n"
        "const {selectedItems:items}=renamed; Reflect.get(actual,'getCanvasMenuOptions');\n"
        "const method='getNodeMenuOptions'; renamed[method]; Reflect.get(actual,'_deserializeItems'); const {canvas: drawing}=renamed; Reflect.get(actual,'canvas');\n"
        "const product={selectedItems:[],getCanvasMenuOptions(){}}; product.selectedItems; product.getCanvasMenuOptions(); const local={canvas:{}}; local.canvas;\n"
    )
    rows = json.loads(
        subprocess.check_output(
            [
                "node",
                str(ROOT / "node_modules/tsx/dist/cli.mjs"),
                str(ROOT / "scripts/compatibility/frontend-inventory.ts"),
            ],
            cwd=tmp_path,
            input=json.dumps(["fixture.ts"]),
            text=True,
        )
    )
    assert {
        (row["line"], row["assumption"])
        for row in rows
        if row["kind"] == "host canvas graph transition"
    } == {
        (4, "setGraph"),
        (5, "setGraph"),
        (6, "setGraph"),
        (7, "setGraph"),
        (9, "openSubgraph"),
        (11, "openSubgraph"),
    }
    assert {
        (row["line"], row["kind"], row["assumption"])
        for row in rows
        if row["kind"]
        in {
            "host canvas selection",
            "host canvas final menu",
            "host clipboard deserializer",
            "host graph drawing element",
        }
    } == {
        (13, "host canvas selection", "selectedItems"),
        (13, "host canvas final menu", "getCanvasMenuOptions"),
        (14, "host canvas final menu", "getNodeMenuOptions"),
        (14, "host clipboard deserializer", "_deserializeItems"),
        (14, "host graph drawing element", "canvas"),
    }


def test_private_bundle_functions_require_their_owner_while_normal_vue_calls_remain_local(
    tmp_path: Path,
) -> None:
    """Detect private function-name comparisons, aliases and minified namespace lookups."""
    (tmp_path / "tsconfig.json").write_text(
        '{"compilerOptions":{"strict":true,"target":"ES2022"}}'
    )
    (tmp_path / "fixture.ts").write_text(
        "declare const local:{name:string}, fn:Function, vue:{h():void}, vueModule:object;\n"
        "declare function findNamedFunction(module:object,name:string):void;\n"
        "const alias='h' as const;\n"
        "fn.name === alias;\n"
        "findNamedFunction(vueModule, 'render');\n"
        "const capability='requestSlotLayoutSyncForAllNodes';\n"
        "const extractor='extractVueNodeData';\n"
        "vue.h(); local.name === 'render'; findNamedFunction(local, 'h');\n"
    )
    rows = json.loads(
        subprocess.check_output(
            [
                "node",
                str(ROOT / "node_modules/tsx/dist/cli.mjs"),
                str(ROOT / "scripts/compatibility/frontend-inventory.ts"),
            ],
            cwd=tmp_path,
            input=json.dumps(["fixture.ts"]),
            text=True,
        )
    )
    assert {
        (row["line"], row["assumption"])
        for row in rows
        if row["kind"] == "host runtime function"
    } == {
        (4, "h"),
        (5, "render"),
        (6, "requestSlotLayoutSyncForAllNodes"),
        (7, "extractVueNodeData"),
    }


def test_graph_container_aliases_keep_their_declaration_and_shadow_objects_stay_local(
    tmp_path: Path,
) -> None:
    owner = "frontend/comfyui/ui/core/ComfyGraphContainer.ts"
    (tmp_path / owner).parent.mkdir(parents=True)
    (tmp_path / owner).write_text(
        (ROOT / owner).read_text(encoding="utf-8"), encoding="utf-8"
    )
    (tmp_path / "tsconfig.json").write_text(
        '{"files":[],"compilerOptions":{"target":"ES2022"}}'
    )
    (tmp_path / "view.ts").write_text(
        "import { COMFY_GRAPH_CONTAINER as root } from './frontend/comfyui/ui/core/ComfyGraphContainer';\n"
        "const {byId} = root; const alias = root['byClass'];\n"
        "const local = { byId: '#another' }; void local.byId;\n"
        "const direct = '#graph-canvas-container'; const localName = 'graph-canvas-container-extra';\n"
        "document.querySelector(root.byId); document.querySelector(root['byClass']);\n"
        "document.querySelector(alias); document.querySelector(byId);\n"
        "document.querySelector(local.byId);"
    )
    rows = json.loads(
        subprocess.check_output(
            [
                "node",
                str(ROOT / "node_modules/tsx/dist/cli.mjs"),
                str(ROOT / "scripts/compatibility/frontend-inventory.ts"),
            ],
            cwd=tmp_path,
            input=json.dumps([owner, "view.ts"]),
            text=True,
        )
    )
    assert {
        (row["line"], row["assumption"], row.get("declaration_owner"))
        for row in rows
        if row["path"] == "view.ts" and row["kind"] == "native selector consumer"
    } == {
        (line, selector, owner)
        for line in (2, 5)
        for selector in ("#graph-canvas-container", ".graph-canvas-container")
    }
    assert [
        (row["line"], row["assumption"])
        for row in rows
        if row["path"] == "view.ts" and row["kind"] == "host graph container landmark"
    ] == [(4, "graph-canvas-container")]
    for kind in ("DOM lookup", "DOM probe"):
        assert {
            (row["line"], row["assumption"].strip('"'), row.get("declaration_owner"))
            for row in rows
            if row["path"] == "view.ts"
            and row["kind"] == kind
            and row.get("declaration_owner")
        } == {
            (line, selector, owner)
            for line in (5, 6)
            for selector in ("#graph-canvas-container", ".graph-canvas-container")
        }


def test_active_selector_cannot_lose_its_owner_but_retired_selectors_can() -> None:
    """Keep explicitly registered selectors protected even outside a guarded source category."""
    base = (
        '[[interaction]]\nname="actions"\nowner="Toolbar.ts"\n'
        'dependencies=["ARIA landmark Workflow actions","host selector or token .actionbar-container"]\n'
    )
    changed = base.replace('"ARIA landmark Workflow actions",', "")
    landmark = "ARIA landmark Workflow actions"
    with pytest.raises(ValueError, match="Removed owner of active"):
        check_legacy_growth(changed, base, frozenset({landmark}))
    check_legacy_growth(changed, base, frozenset())
    check_legacy_growth(
        base.replace("Toolbar.ts", "ComfyToolbar.ts"), base, frozenset({landmark})
    )


def test_live_node_registry_bypasses_are_distinct_from_pack_class_exports(
    tmp_path: Path,
) -> None:
    """Detect access to host mappings through a dynamic key while permitting pack registration."""
    consumer = tmp_path / "consumer.py"
    consumer.write_text(
        "from .nodes import NODE_CLASS_MAPPINGS\n"
        '__all__ = ["NODE_CLASS_MAPPINGS"]\n'
        'key = "NODE_CLASS_MAPPINGS"\n'
        "mapping = getattr(handle, key)\n"
        "labels = handle.NODE_DISPLAY_NAME_MAPPINGS\n",
        encoding="utf-8",
    )
    assert {
        (item.line, item.assumption)
        for item in python_observations(
            str(consumer), consumer.read_text(encoding="utf-8")
        )
        if item.kind == "host node registry"
    } == {(3, "NODE_CLASS_MAPPINGS"), (5, "NODE_DISPLAY_NAME_MAPPINGS")}


def test_host_module_prerequisite_is_scoped_to_the_owner_and_its_operation(
    tmp_path: Path,
) -> None:
    """Sharing a module name cannot grant another caller its directory operation."""
    policy = tmp_path / "ownership.toml"
    policy.write_text(
        'protected_kinds=["host import target","host directory getter"]\n'
        '[[interaction]]\nname="media"\nowner="owner.py"\nhost_modules=["folder_paths"]\n'
        'dependencies=["host directory getter get_temp_directory"]\n' + _FIXTURE,
        encoding="utf-8",
    )
    module = Touch("owner.py", 1, "host import target", "folder_paths")
    directory = Touch("owner.py", 2, "host directory getter", "get_temp_directory")
    verify_ownership(policy, [module, directory])
    for snippet in (
        "import folder_paths as folders\nfolders.get_temp_directory()",
        "from folder_paths import get_temp_directory as folder",
        'getter = "get_temp_directory"\ngetattr(registry, getter)()',
    ):
        added = tmp_path / "feature.py"
        added.write_text(snippet, encoding="utf-8")
        with pytest.raises(ValueError, match="use owner.py"):
            verify_ownership(
                policy,
                [
                    module,
                    directory,
                    *python_observations(str(added), added.read_text(encoding="utf-8")),
                ],
            )
    with pytest.raises(ValueError, match="requires a declared"):
        verify_ownership(
            policy,
            [module, directory, Touch("new.py", 1, module.kind, module.assumption)],
        )
    with pytest.raises(ValueError, match="unused prerequisite"):
        verify_ownership(policy, [directory])


def test_new_canonical_host_contacts_require_a_reviewed_owner_even_after_refresh() -> (
    None
):
    """A native dependency may be retired or moved to its owner but cannot spread to a feature."""
    existing = "typed host member ComfyNode.widgets"
    new = "typed host member ComfyGraph.replacement"
    policy = (
        'review_new_prefixes=["typed host member "]\n'
        '[[interaction]]\nname="graph"\nowner="adapter.ts"\n'
        f'dependencies=["{new}"]\n'
    )
    baseline = {"old.ts": [existing], "retired.ts": [existing]}
    current = {
        "old.ts": [existing],
        "feature.ts": [existing, new, "DOM lookup ownControl"],
        "adapter.ts": [new],
    }
    assert new_unowned_contacts(policy, baseline, current) == {
        ("feature.ts", existing),
        ("feature.ts", new),
    }
    with pytest.raises(ValueError, match="Removed Comfy ownership checks"):
        check_legacy_growth(
            policy.replace('["typed host member "]', "[]"), policy, frozenset()
        )


def test_new_host_selectors_in_styles_require_ownership_in_the_refreshing_change(
    tmp_path: Path, monkeypatch: pytest.MonkeyPatch
) -> None:
    monkeypatch.setattr(inventory, "ROOT", tmp_path)
    path = "card.css"
    (tmp_path / path).write_text(
        '[data-testid="upstream-new-button"], .p-new-dialog, [data-pc-name="dialog"], [data-node-id] {}\n'
        '[data-testid="sc-owned-button"], [data-testid^="sugarcubes-owned-"] {}'
    )
    sites = [
        t for t in inventory.native_edges(path) if t.kind == "host selector or token"
    ]
    policy = (ROOT / "tests/comfy_contract/support/host-ownership.toml").read_text()
    by_file = {path: [f"{t.kind} {t.assumption}" for t in sites]}
    assert new_unowned_contacts(policy, {}, by_file) == {
        (path, "host selector or token " + selector)
        for selector in (
            '[data-testid="upstream-new-button"]',
            ".p-new-dialog",
            '[data-pc-name="dialog"]',
            "[data-node-id]",
        )
    }
    assert {t.line for t in sites} == {1}


def test_real_policy_requires_ownership_for_direct_adapter_and_native_endpoint_access() -> (
    None
):
    """Refreshing the ledger cannot legitimize a feature that bypasses the queue owner."""
    policy = (ROOT / "tests/comfy_contract/support/host-ownership.toml").read_text(
        encoding="utf-8"
    )
    contacts = [
        "host adapter member api.getQueue",
        "module, endpoint or setting /queue",
    ]
    previous = {"existing.ts": contacts}
    current = {**previous, "new-feature.ts": [*contacts, "DOM lookup ownControl"]}
    assert new_unowned_contacts(policy, previous, current) == {
        ("new-feature.ts", contact) for contact in contacts
    }


def test_server_binding_aliases_do_not_claim_an_unrelated_instance() -> None:
    """Follow native singleton aliases while leaving SugarCubes' own instance metadata alone."""
    source = (
        "from server import PromptServer as Registry\n"
        "alias = Registry\n"
        "owner = getattr(module, 'PromptServer', None)\n"
        "getattr(alias, 'instance', None)\n"
        "owner.instance\n"
        "metadata.get('instance')\n"
        "unrelated.instance\n"
    )
    bindings = {
        (touch.line, touch.assumption)
        for touch in python_observations("consumer.py", source)
        if touch.kind == "host server binding"
    }
    assert bindings == {(3, "PromptServer"), (4, "instance"), (5, "instance")}


@pytest.mark.parametrize(
    "source",
    (
        "import folder_paths as registry",
        "from folder_paths import get_full_path",
        'from importlib import import_module as load\nload("folder_paths")',
        'from sys import modules as loaded\nloaded.get("folder_paths")',
        'import sys\nsys.modules["folder_paths"]',
    ),
)
def test_node_pack_folder_registry_acquisition_requires_the_same_owner(
    source: str,
) -> None:
    """Every runtime import or cache lookup identifies the registry regardless of the local alias."""
    entries = python_observations("sugarcubes/feature.py", source)
    assert {e.assumption for e in entries if e.kind == "host runtime module"} == {
        "folder_paths"
    }
    startup = python_observations("prestartup_script.py", source)
    assert any(
        e.kind == "host import target" and e.assumption == "folder_paths"
        for e in startup
    )
    assert not any(e.kind == "host runtime module" for e in startup)


def test_native_source_locations_match_the_python_file_after_unicode_and_aliases() -> (
    None
):
    """An incident points to the exact runtime acquisition or tensor operation on a shared source line."""
    source = 'π="🌱"; import folder_paths as left, folder_paths as right'
    observed = python_observations("sugarcubes/comfy/folder_registry.py", source)
    for kind in ("host import", "host import target"):
        sites = {
            (row.column, row.native_dependency) for row in observed if row.kind == kind
        }
        assert sites == {
            (source.index("folder_paths") + 1, "host runtime module folder_paths"),
            (source.rindex("folder_paths") + 1, "host runtime module folder_paths"),
        }
    line = 'label="🌱"; isinstance(value, Tensor)'
    preview = python_observations(
        "sugarcubes/input_canvas/preview.py", "from torch import Tensor\n" + line
    )
    assert [
        (row.line, row.column)
        for row in preview
        if row.kind == "host input preview tensor"
    ] == [(2, line.index("isinstance") + 1)]


def test_repeated_dynamic_host_imports_keep_each_source_column_and_startup_owner() -> (
    None
):
    """Two imports on one line can have different lifecycle responsibilities."""
    line = 'π = "🌱"; api.apply_configured_model_root(load("folder_paths")); other = load("folder_paths")'
    source = "from importlib import import_module as load\n" + line
    entries = python_observations("prestartup_script.py", source)
    imports = sorted(
        (e.column, e.native_dependency)
        for e in entries
        if e.kind == "dynamic host import"
    )
    assert imports == [
        (line.index("load(") + 1, "host startup handoff folder_paths"),
        (line.rindex("load(") + 1, ""),
    ]
    duplicate = python_observations(
        "sugarcubes/feature.py",
        "import sys\nvalue = sys.modules['folder_paths'], sys.modules['folder_paths']",
    )
    assert len({e.column for e in duplicate if e.kind == "host runtime module"}) == 2


def test_scope_review_counts_all_sources_and_locates_unassigned_shared_expressions(
    tmp_path: Path,
) -> None:
    """Keep unobserved files, distinct owners and repeated source occurrences visible in the control artifact."""
    scope = ["browser.ts", "backend.py", "native.rs", "theme.css"]
    entries = [
        Touch("browser.ts", 7, "host member", "settings"),
        Touch("browser.ts", 12, "host member", "settings"),
        Touch("backend.py", 3, "host member", "settings"),
        Touch("native.rs", 19, "native wire route", "/system_stats"),
        Touch("backend.py", 6, "dynamic attribute", "settings"),
        Touch(
            "browser.ts",
            21,
            "editor application member",
            "photoshop.app.activeDocument",
        ),
    ]
    incident = OwnedInteraction("Probe", "native.rs", "Read server readiness", ())
    output = tmp_path / "review.json"
    write_scope_review(
        output, scope, entries, {"native wire route /system_stats": incident}
    )
    report = json.loads(output.read_bytes())
    assert report["authored_sources"] == 4
    assert report["sources_with_observations"] == 3
    assert report["sources_without_observations"] == ["theme.css"]
    assert report["observations"] == 6
    assert report["external_editor_application_observations"] == 1
    assert report["remaining_observations_for_review"] == 4
    assert report["assigned_interactions"] == 1
    assert report["remaining_expressions_for_review"] == 2
    assert len(report["review"]) == 2
    assert all(item["kind"] != "editor application member" for item in report["review"])
    assert report["unassigned_expressions"] == 3
    assert report["unassigned_expressions_in_multiple_sources"] == 1
    assert report["review"][0] == {
        "kind": "host member",
        "expression": "settings",
        "source_count": 2,
        "sites": {"backend.py": [3], "browser.ts": [7, 12]},
    }
    with pytest.raises(ValueError, match="outside the reviewed source scope"):
        write_scope_review(output, scope[1:], entries, {})


def test_native_server_startup_hook_tracks_the_running_instance_and_its_aliases() -> (
    None
):
    source = (
        "from server import PromptServer as Native\n"
        "from sugarcubes.backend.self_update.comfy_start import watch_comfy_start as observe\n"
        "def install(server):\n"
        "    observe(server, expected_nodes={}, on_started=print)\n"
        "    other = server\n"
        "    setattr(other, 'start_multi_address', None)\n"
        "    return getattr(Native.instance, 'start_multi_address', None), other.send_sync\n"
        "def unrelated(local):\n"
        "    return local.start_multi_address\n"
    )
    sites = [
        (entry.line, entry.assumption)
        for entry in python_observations("feature.py", source)
        if entry.kind == "host server startup hook"
    ]
    assert sorted(sites) == [(6, "start_multi_address"), (7, "start_multi_address")]
    senders = [
        entry
        for entry in python_observations("feature.py", source)
        if entry.kind == "host server message sender"
    ]
    assert [(entry.line, entry.assumption) for entry in senders] == [(7, "send_sync")]
    assert "comms_messages" in api_status(senders[0])


def test_websocket_publication_identifies_only_the_native_sender_and_resolved_event() -> (
    None
):
    """Allow independent public events while tracking the updater payload through its captured sender."""
    source = (
        "from server import PromptServer as Native\n"
        "EVENT = 'sugarcubes.self_update'\n"
        "def install(prompt_server, local):\n"
        "    sender = getattr(prompt_server, 'send_sync', None)\n"
        "    callback = lambda value: sender(EVENT, value)\n"
        "    Native.instance.send_sync(event='another.event', data={})\n"
        "    local.send_sync(EVENT, {})\n"
        "    def shadow(sender): sender(EVENT, {})\n"
        "    def variable(EVENT): sender(EVENT, {})\n"
        "    ambiguous = EVENT\n"
        "    ambiguous = local.event\n"
        "    sender(ambiguous, {})\n"
        "    probe = hasattr(prompt_server, 'send_sync')\n"
        "    probe(EVENT, {})\n"
    )
    publications = [
        (entry.line, entry.assumption)
        for entry in python_observations("feature.py", source)
        if entry.kind == "host websocket publication"
    ]
    assert sorted(publications) == [(5, "sugarcubes.self_update"), (6, "another.event")]


def test_python_server_resources_follow_instance_and_manager_aliases() -> None:
    """Detect direct and reflective bypasses while excluding a different object's similarly named fields."""
    source = (
        "from server import PromptServer as Native\n"
        "from sugarcubes.comfy.installed_runtime import prompt_server_instance as bound\n"
        "def read(prompt_server):\n"
        "    current = bound(prompt_server)\n"
        "    later = current\n"
        "    manager = later.user_manager\n"
        "    return getattr(later, 'app'), later.routes, Native.instance.prompt_queue, manager.get_request_user_filepath\n"
        "def unrelated(current):\n"
        "    return current.app, current.routes, current.user_manager\n"
    )
    result = {
        (item.line, item.kind, item.assumption)
        for item in python_observations("sugarcubes/feature.py", source)
        if item.kind in {"host server resource", "host user file operation"}
    }
    assert result == {
        (6, "host server resource", "user_manager"),
        (7, "host server resource", "app"),
        (7, "host server resource", "routes"),
        (7, "host server resource", "prompt_queue"),
        (7, "host user file operation", "get_request_user_filepath"),
    }


def test_native_server_resource_closures_preserve_aliases_and_local_shadowing() -> None:
    """Follow a module-qualified adapter into a captured lookup without claiming a lambda parameter."""
    source = (
        "from sugarcubes.comfy import installed_runtime as host\n"
        "def install(given):\n"
        "    mounted = host.prompt_server_instance(given)\n"
        "    def read(): return mounted.routes\n"
        "    def unrelated(mounted): return mounted.routes\n"
        "    return read, unrelated, lambda mounted: mounted.app, lambda: mounted.app\n"
    )
    actual = [
        (item.line, item.assumption)
        for item in python_observations("feature.py", source)
        if item.kind == "host server resource"
    ]
    assert sorted(actual) == [(4, "routes"), (6, "app")]


def test_vue_component_references_require_the_declaring_owner(tmp_path: Path) -> None:
    owner = "frontend/comfyui/ui/core/ComfyVueComponents.ts"
    (tmp_path / owner).parent.mkdir(parents=True)
    (tmp_path / owner).write_text(
        "export const ids = Object.freeze({ choice: 'WidgetSelect', toggle: 'WidgetToggle' } as const);"
    )
    tree = "frontend/comfyui/ui/surface/ComfyVueTree.ts"
    (tmp_path / tree).parent.mkdir()
    (tmp_path / tree).write_text(
        "export function findVueComponent(tree: unknown, name: string) {}"
    )
    (tmp_path / "tsconfig.json").write_text(
        '{"files":[],"compilerOptions":{"target":"ES2022"}}'
    )
    (tmp_path / "view.ts").write_text(
        "import { ids as host } from './frontend/comfyui/ui/core/ComfyVueComponents';\n"
        "import { findVueComponent as find } from './frontend/comfyui/ui/surface/ComfyVueTree';\n"
        "const {choice} = host; const toggle = host['toggle'];\n"
        "const fake = { choice: 'unrelated' }; void fake.choice;\n"
        "const other = 'NewNativeName'; find({}, other);\n"
        """const css = '[data-sc-style-widget^="WidgetInputNumber"]';\n"""
        "const file = './WidgetSnapshot.js'; const title = 'Select';"
    )
    rows = json.loads(
        subprocess.check_output(
            [
                "node",
                str(ROOT / "node_modules/tsx/dist/cli.mjs"),
                str(ROOT / "scripts/compatibility/frontend-inventory.ts"),
            ],
            cwd=tmp_path,
            input=json.dumps([owner, tree, "view.ts"]),
            text=True,
        )
    )
    assert {
        (row["line"], row["kind"], row["assumption"])
        for row in rows
        if row["path"] == "view.ts" and row["kind"].startswith("native component")
    } == {
        (3, "native component consumer", "WidgetSelect"),
        (3, "native component consumer", "WidgetToggle"),
        (5, "native component", "NewNativeName"),
        (6, "native component", "WidgetInputNumber"),
    }


def test_documented_registration_and_hooks_keep_their_own_api_status() -> None:
    def status(kind: str, expression: str) -> str:
        return api_status(
            Touch(
                "extension.ts", 1, kind, expression, "register and set up the extension"
            )
        )

    assert status("register host extension", "SugarCubes.UI").startswith(
        "Documented registration"
    )
    assert status("registered extension hook", "SugarCubes.UI.setup").startswith(
        "Documented callback"
    )
    assert "Documented" not in status(
        "registered extension hook", "SugarCubes.UI.internalHook"
    )
    assert status("typed host member", "ComfyApplication.graph").startswith(
        "Documented frontend member name"
    )
    assert status("typed host member", "ComfyWidget.value").startswith(
        "Documented frontend member name"
    )
    assert "Documented" not in status("typed host member", "ComfyWidget.last_value")
    assert "Documented" not in status(
        "typed host member", "ComfyApplication.graph._nodes"
    )
    assert "Documented" not in status("host member", "app.graph")
    assert "deprecates" in status("host prototype member", "LGraphNode.collapse")
    assert status("native component consumer", "WidgetSelect") == status(
        "native component", "WidgetSelect"
    )
    assert "Private frontend" in status("native component consumer", "WidgetSelect")


def test_readiness_inventory_recognizes_the_json_shape_across_native_modules() -> None:
    source = """
fn attach(value: Value) -> bool {
    let reply = &value;
    value.get("system").is_some_and(Value::is_object) && reply["devices"].is_array()
}
fn display(value: Value) { value.get("system").is_some_and(Value::is_object); }
fn separate(left: Value, right: Value) { left["system"].is_object(); right["devices"].is_array(); }
"""
    contacts = inventory.readiness_members("other/adapter.rs", source)
    assert [(item.line, item.assumption) for item in contacts] == [
        (4, "system"),
        (4, "devices"),
    ]


def test_local_browser_canvas_members_do_not_hide_real_graph_or_unknown_canvas_access(
    tmp_path: Path,
) -> None:
    (tmp_path / "tsconfig.json").write_text(
        '{"files":[],"compilerOptions":{"target":"ES2022","lib":["dom","es2022"]}}'
    )
    (tmp_path / "canvas.ts").write_text(
        "function owned() {const src=document.createElement('canvas'); const canvas=src; return canvas.width;}\n"
        "function offscreen() {const canvas=new OffscreenCanvas(10,10); return canvas.getContext('2d');}\n"
        "function graph(canvas: {width:number}) {return canvas.width;}\n"
        "function mounted(canvas: HTMLCanvasElement) {return canvas.width;}\n"
        "function replacement(factory: {createElement(type: string): HTMLCanvasElement}) {const canvas=factory.createElement('canvas'); return canvas.width;}\n"
    )
    indexed = json.loads(
        subprocess.check_output(
            [
                "node",
                str(ROOT / "node_modules/tsx/dist/cli.mjs"),
                str(ROOT / "scripts/compatibility/frontend-inventory.ts"),
            ],
            cwd=tmp_path,
            input='["canvas.ts"]',
            text=True,
        )
    )
    assert [
        (entry["line"], entry["assumption"])
        for entry in indexed
        if entry["kind"] == "host member"
    ] == [(3, "canvas.width"), (4, "canvas.width"), (5, "canvas.width")]


def test_pr_ownership_checks_every_access_to_a_new_member_in_the_same_file() -> None:
    """An owner can use a shared field inside its proven fallback while a separate raw read still fails."""
    from tools.compatibility.ownership import unverified_contact_lines

    source = "widget.ts"
    dependency = "host previous widget value last_value"
    field = "ComfyWidget.value"
    key = (source, f"typed host member {field}")
    claims = {
        dependency: OwnedInteraction(
            "Read historical values", source, "Keep precedence.", ()
        )
    }
    recognized = Touch(
        source, 8, "typed host member", field, "", native_dependency=dependency
    )
    raw = Touch(source, 12, "typed host member", field, "")
    assert unverified_contact_lines({key}, [recognized], claims) == {}
    assert unverified_contact_lines({key}, [recognized, raw], claims) == {key: 12}
    assert unverified_contact_lines({key}, [], claims) == {key: None}


def test_native_property_methods_follow_node_aliases_and_exclude_css_setters(
    tmp_path: Path,
) -> None:
    (tmp_path / "tsconfig.json").write_text(
        '{"files":[],"compilerOptions":{"target":"ES2022"}}'
    )
    (tmp_path / "view.ts").write_text(
        "interface ComfyNode { setProperty(name: string, value: unknown): void; onPropertyChanged?(name: string, value: unknown): void }\n"
        "interface WritableImportNode extends ComfyNode {}\n"
        "function edit(node: WritableImportNode, style: CSSStyleDeclaration) {\n"
        "const target = node; target.setProperty('a', 1);\n"
        "const { onPropertyChanged } = target;\n"
        "Reflect.get(target, 'setProperty'); target['onPropertyChanged'];\n"
        "style.setProperty('color','red'); Reflect.get(style, 'setProperty');\n"
        "target.properties = {}; target['properties'] ??= {}; Reflect.defineProperty(target, 'properties', {});\n"
        "const saved = { properties: {} }; saved.properties = {}; Reflect.get(target, 'properties');\n"
        "target.properties['field'] = 1; new Map().set('field', target.properties); }\n"
        "interface ComfyWidget { value?: unknown; callback?(value: unknown): void }\n"
        "function change(widget: ComfyWidget, menu: { callback(): void }) {\n"
        "const alias = widget; alias.callback?.(3); const {callback} = alias;\n"
        "Reflect.get(alias, 'callback'); alias['callback']; menu.callback(); }\n"
        "function data(widget: ComfyWidget, node: ComfyNode, input: HTMLInputElement) {\n"
        "widget.value = 1; Reflect.set(widget, 'value', 2); input.value = '3';\n"
        "Object.defineProperty(widget, 'value', {}); Reflect.getOwnPropertyDescriptor(widget, 'value');\n"
        "delete widget['value']; input.value++; node['graph']?.canvas; node.graph['canvas']; }\n"
        "interface ComfyApplication { graph?: {canvas: unknown} }\n"
        "function view(app: ComfyApplication, chart: {graph:{canvas: unknown}}) { const alias=app; alias.graph?.canvas; chart.graph.canvas; }"
    )
    rows = json.loads(
        subprocess.check_output(
            [
                "node",
                str(ROOT / "node_modules/tsx/dist/cli.mjs"),
                str(ROOT / "scripts/compatibility/frontend-inventory.ts"),
            ],
            cwd=tmp_path,
            input=json.dumps(["view.ts"]),
            text=True,
        )
    )
    assert {
        (row["line"], row["assumption"])
        for row in rows
        if row["kind"] == "host node property method"
    } == {
        (4, "setProperty"),
        (5, "onPropertyChanged"),
        (6, "setProperty"),
        (6, "onPropertyChanged"),
    }

    assert {
        (row["line"], row["assumption"])
        for row in rows
        if row["kind"] == "host node property write"
    } == {(8, "properties")}
    assert sum(row["kind"] == "host node property write" for row in rows) == 3
    assert sorted(
        row["line"] for row in rows if row["kind"] == "host widget callback"
    ) == [13, 13, 14, 14]
    assert sorted(
        row["line"] for row in rows if row["kind"] == "host widget value write"
    ) == [16, 16]
    assert sorted(
        row["line"] for row in rows if row["kind"] == "host widget value descriptor"
    ) == [17, 17, 18]
    assert sum(row["kind"] == "host node canvas" for row in rows) == 2
    assert [
        row["line"] for row in rows if row["kind"] == "host application canvas"
    ] == [20]


def test_dynamic_python_roles_follow_the_exact_probe_on_a_shared_line() -> None:
    """A reviewed native instance read cannot bless a sibling object's identically named field."""
    rows = python_observations(
        "feature.py",
        "from server import PromptServer as Native\n"
        "def install(other):\n"
        "    label='é'; return getattr(Native, 'instance', None), getattr(other, 'instance', None)\n",
    )
    probes = [row for row in rows if row.kind == "dynamic attribute"]
    assert sorted((row.column, row.native_dependency) for row in probes) == [
        (23, "host server binding instance"),
        (58, ""),
    ]
    assert (
        next(row for row in rows if row.kind == "host import").native_dependency
        == "host import target server"
    )


def test_injected_python_reflection_is_inventoried_without_native_names_or_imports() -> (
    None
):
    """A generic filename, injected receiver or computed method name must not hide a host interception."""
    rows = python_observations(
        "pipeline.py",
        "from builtins import setattr as replace\n"
        "def attach(resource, key, replacement):\n"
        "    lookup = getattr\n"
        "    original = lookup(resource, key, None)\n"
        "    replace(resource, key, replacement)\n"
        "    return lambda: delattr(resource, 'retired')\n"
        "def unrelated(getattr, obj):\n"
        "    return getattr(obj, 'ours', None)\n",
    )
    assert sorted(
        (r.line, r.kind, r.assumption) for r in rows if "attribute" in r.kind
    ) == [
        (4, "computed Python attribute", "lookup(resource, key, None)"),
        (5, "computed Python attribute", "replace(resource, key, replacement)"),
        (6, "dynamic attribute", "delattr(resource, 'retired')"),
    ]


def test_native_queue_interception_tracks_factories_aliases_and_dynamic_method_names() -> (
    None
):
    """Both direct writes and reflective release follow the queue object supplied by Comfy."""
    rows = python_observations(
        "adapter.py",
        "from sugarcubes.comfy.server_queue import required_prompt_queue as acquire\n"
        "from builtins import setattr as assign\n"
        "def attach(server, method, wrapper, independent):\n"
        "    current = acquire(server); alias = current\n"
        "    alias.put = wrapper\n"
        "    assign(current, method, wrapper)\n"
        "    independent.put = wrapper\n"
        "    assign(independent, 'put', wrapper)\n"
        "    assign(current, 'label', 'ours')\n"
        "    del current.task_done\n",
    )
    assert sorted(
        r.line for r in rows if r.kind == "host queue method replacement"
    ) == [5, 6, 10]
    assert [
        (r.line, r.assumption) for r in rows if r.kind == "host queue attribute write"
    ] == [(9, "label")]
    computed = next(
        r for r in rows if r.line == 6 and r.kind == "computed Python attribute"
    )
    assert (
        computed.native_dependency == "host queue method replacement native method slot"
    )


def test_stored_native_queue_is_known_before_the_constructor_declaration() -> None:
    """A cleanup method may precede its initializer, while a similarly named unrelated class remains separate."""
    rows = python_observations(
        "feature.py",
        "class HostObserver:\n"
        "    def restore(self, method, original): setattr(self._queue, method, original)\n"
        "    def __init__(self, queue: object): self._queue = queue\n"
        "class OwnWork:\n"
        "    def change(self, value): self._queue.put = value\n"
        "    def __init__(self, queue: LocalQueue): self._queue = queue\n",
    )
    assert [r.line for r in rows if r.kind == "host queue method replacement"] == [2]


def test_unrelated_queue_fields_and_local_rebinding_do_not_inherit_native_ownership() -> (
    None
):
    """Follow the active receiver through a native assignment and a later application binding."""
    source = """from sugarcubes.comfy.server_queue import required_prompt_queue
from server import PromptServer
pending = required_prompt_queue(PromptServer.instance)
def apply(local: LocalServer, server: NativeQueueServer[PromptQueue], handler):
    local.prompt_queue.put = handler
    server.prompt_queue.put = handler
    pending = local.prompt_queue
    pending.put = handler
    pending = required_prompt_queue(server); pending.task_done = handler
    pending = local.prompt_queue; pending.task_done = handler
"""
    assert sorted(
        r.line
        for r in python_observations("feature.py", source)
        if r.kind == "host queue method replacement"
    ) == [6, 9]


def test_node_execution_declarations_and_native_adapter_introspection_are_distinct() -> (
    None
):
    """A custom node may declare its own list policy and method without going through an adapter."""
    rows = python_observations(
        "custom.py",
        "class Source:\n    INPUT_IS_LIST = True\n    FUNCTION = 'process'\n"
        "def inspect(native):\n    return getattr(native, 'INPUT_IS_LIST', False), getattr(native, 'FUNCTION', None)\n",
    )
    assert sorted(
        (r.line, r.assumption) for r in rows if r.kind == "host node schema"
    ) == [(5, "FUNCTION"), (5, "INPUT_IS_LIST")]


def test_only_proven_product_endpoints_are_accounted_as_extension_routes(
    tmp_path: Path,
) -> None:
    """A product-looking prefix, opaque method or wrong verb still requires review."""
    destination = tmp_path / "review.json"
    paths = [
        "GET /sugarcubes/status?refresh=1",
        "POST /sugarcubes/status",
        "GET /sugarcubes/new",
        "* /sugarcubes/status",
    ]
    entries = [
        Touch("client.ts", n, "extension request path", value, "read")
        for n, value in enumerate(paths, 1)
    ]
    write_scope_review(destination, ["client.ts"], entries, {})
    report = json.loads(destination.read_bytes())
    assert report["installed_product_route_observations"] == 1
    assert {v["expression"] for v in report["review"]} == set(paths[1:])
