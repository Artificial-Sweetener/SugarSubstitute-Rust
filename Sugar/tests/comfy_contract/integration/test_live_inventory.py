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
from tools.compatibility.inventory import ROOT, SUPPORT
from tools.compatibility.observation import Touch
from tools.compatibility.python_inventory import python_observations
from tools.compatibility.ownership import (
    check_legacy_growth,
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
    for title in titles:
        matches = [c for c in contracts if c["test"] in title]
        assert len(matches) == 1, (title, matches)
    for contract in contracts:
        assert any(contract["test"] in title for title in titles), contract["id"]
        assert all((ROOT / owner).is_file() for owner in contract["owners"])
        assert contract["assumption"] and contract["repair"]


def test_host_source_inventory_matches_checkout() -> None:
    """Require updates to the source ledger when an adapter's observable dependency changes."""
    subprocess.run(
        [sys.executable, "-m", "tools.compatibility.inventory"],
        cwd=ROOT,
        check=True,
    )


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
        "const port = {type: 'IMAGE'}; read(port, 'type');\n",
        encoding="utf-8",
    )
    result = subprocess.check_output(
        [
            "node",
            str(ROOT / "node_modules/tsx/dist/cli.mjs"),
            str(ROOT / "scripts/compatibility/frontend-inventory.ts"),
        ],
        input="[]",
        cwd=tmp_path,
        encoding="utf-8",
    )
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
    } == {67}
    assert {
        (item["line"], item["assumption"])
        for item in json.loads(result)
        if item["kind"] == "host node class"
    } == {(70, "type"), (70, "class_type")}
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
