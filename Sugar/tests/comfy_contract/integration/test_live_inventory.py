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

from datetime import date
import json
import sys
import subprocess
import tomllib
import pytest
from collections.abc import Sequence
from dataclasses import replace
from pathlib import Path

from tools.compatibility import inventory
from tools.compatibility.contract_manifest import (
    load_contracts,
    registered_route_handlers,
)
from tools.compatibility.browser_plan import BROWSERS, collect
from tools.compatibility.characterization import (
    test_declarations as read_test_declarations,
)
from tools.compatibility.api_reference import api_status, documented_read
from tools.compatibility.inventory import ROOT, SUPPORT
from tools.compatibility.scenario_index import browser_scenarios
from tools.compatibility.observation import Touch
from tools.compatibility.python_inventory import python_observations
from tools.compatibility.contact_review import REVIEW_FILE, load_classes
from tools.compatibility.ownership_report import write_scope_review
from tools.compatibility.ownership import (
    OwnedInteraction,
    check_policy_weakening,
    interaction_for_touch,
    pending_entries,
    requires_owner,
    verify_ownership,
)


def unowned(
    policy: str,
    contacts: Sequence[Touch],
    interactions: dict[str, OwnedInteraction] | None = None,
) -> dict[tuple[str, str], int]:
    """Map each raw contact that needs an owner to the first line it occurs on."""
    lines: dict[tuple[str, str], int] = {}
    for entry in pending_entries(policy, contacts, interactions or {}):
        key = (entry.path, f"{entry.kind} {entry.assumption}")
        lines[key] = min(lines.get(key, entry.line), entry.line)
    return lines


REVIEWED_CLASSES = load_classes((SUPPORT / REVIEW_FILE).read_text(encoding="utf-8"))

_FIXTURE = 'behavior="Resolve using the registered owner."\nfixtures=["tests/runtime/unit/test_nodes.py::test_cube_output_uses_comfy_execution_context"]\n'


def test_live_outcomes_have_repair_pointers(tmp_path: Path) -> None:
    """Fail when a real-host scenario or a recorded contract loses its counterpart."""
    chromium, firefox = (collect(ROOT, tmp_path, browser, []) for browser in BROWSERS)
    assert sorted(firefox) == browser_scenarios(chromium)
    titles = set(chromium)
    assert titles
    contracts = load_contracts()
    inventory = json.loads((SUPPORT / "host-behaviors.json").read_bytes())
    bindings = {
        row["id"]: row["contracts"] for rows in inventory.values() for row in rows
    }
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
        images = {image.name for image in references.glob("*.png")}
        # A reviewed alternate render stands beside its primary reference and nowhere else.
        alternates = {name for name in images if name.endswith("-alternate.png")}
        assert expected_images == images - alternates, browser
        assert {
            name.removesuffix("-alternate.png") + ".png" for name in alternates
        } <= expected_images, browser
    for contract in contracts:
        cases = {title for title in titles if contract["test"] in title}
        assert cases, contract["id"]
        if len(cases) > 1:
            assert contract.keys() & {
                "case_prefixes",
                "case_prefix_source",
                "recorded_profile_directory",
            }, f"{contract['id']} needs distinct cases for {sorted(cases)}"
        for behavior in contract.get("absences", {}):
            assert contract["id"] in bindings.get(behavior, []), behavior
        assert all((ROOT / owner).is_file() for owner in contract["owners"])
        assert contract["assumption"] and contract["repair"]


def test_a_required_outcome_without_a_reviewed_witness_rule_stops_the_register(
    tmp_path: Path,
) -> None:
    """Refuse an outcome the report cannot check and a rule no outcome asks for."""
    contract = '[[contract]]\nid = "example"\nevidence = { kind = "stateful", states = [{ value = "string" }], outcomes = [{ edited = "boolean" }] }\ntest = "example scenario"\nowners = []\nassumption = "a"\nrepair = "b"\n'
    required = 'required_outcomes = ["edited"]\n'
    rule = '\n[contract.witnesses.edited]\ncontexts = [{ placement = "docked" }]\nsubjects = ["seed"]\n'
    register = tmp_path / "host-contracts.toml"
    for refused in (contract + required, contract + rule):
        register.write_text(refused, encoding="utf-8")
        with pytest.raises(ValueError, match="reviewed witness rule"):
            load_contracts(tmp_path)
    register.write_text(contract + required + rule, encoding="utf-8")
    assert load_contracts(tmp_path)[0]["witnesses"]["edited"]["subjects"] == ["seed"]


def test_a_condition_states_its_steps_or_its_exclusion(tmp_path: Path) -> None:
    """Refuse a condition the report could neither check nor name as excluded."""
    contract = '[[contract]]\nid = "example"\nevidence = { kind = "stateful", states = [{ value = "string" }], outcomes = [{ edited = "boolean" }] }\ntest = "example scenario"\nowners = []\nassumption = "a"\nrepair = "b"\n'
    steps = 'steps = [{ locale = "es", label = "Acciones" }]\n'
    owed = (
        'unproven = { reason = "No scenario restarts the backend.", '
        'owner = "SugarCubes updater", review_by = 2027-03-31 }\n'
    )
    register = tmp_path / "host-contracts.toml"
    for refused in (
        "",
        "steps = []\n",
        "steps = [{}]\n",
        steps + owed,
        steps + 'note = "extra"\n',
    ):
        register.write_text(
            contract + "\n[contract.conditions.language]\n" + refused, encoding="utf-8"
        )
        with pytest.raises(ValueError, match="condition language names either"):
            load_contracts(tmp_path)
    for unreviewable in (
        'unproven = "No scenario restarts the backend."\n',
        'unproven = { reason = "r", owner = "o" }\n',
        'unproven = { reason = "r", owner = " ", review_by = 2027-03-31 }\n',
        'unproven = { reason = "r", owner = "o", review_by = "2027-03-31" }\n',
    ):
        register.write_text(
            contract + "\n[contract.conditions.language]\n" + unreviewable,
            encoding="utf-8",
        )
        with pytest.raises(
            ValueError, match="host-contracts.toml: example condition language: "
        ):
            load_contracts(tmp_path)
    register.write_text(
        contract
        + "\n[contract.conditions.language]\n"
        + steps
        + "\n[contract.conditions.restart]\n"
        + owed,
        encoding="utf-8",
    )
    declared = load_contracts(tmp_path)[0]["conditions"]
    assert declared["language"]["steps"] == [{"locale": "es", "label": "Acciones"}]
    assert declared["restart"]["unproven"] == {
        "reason": "No scenario restarts the backend.",
        "owner": "SugarCubes updater",
        "review_by": date(2027, 3, 31),
    }


def test_an_optional_form_states_the_readings_that_mean_it_is_absent(
    tmp_path: Path,
) -> None:
    """Refuse an absence the report could only take on the scenario's word."""
    contract = '[[contract]]\nid = "example"\nevidence = { kind = "measured", states = [{ value = "string" }], outcomes = [{ edited = "boolean" }] }\ntest = "example scenario"\nowners = []\nassumption = "a"\nrepair = "b"\n'
    register = tmp_path / "host-contracts.toml"
    for refused in ("", "shows = {}\n", 'shows = "none"\n', 'note = "optional"\n'):
        register.write_text(
            contract + "\n[contract.absences.S1]\n" + refused, encoding="utf-8"
        )
        with pytest.raises(ValueError, match="absence S1 names, in shows"):
            load_contracts(tmp_path)
    register.write_text(
        contract + "\n[contract.absences.S1]\nshows = { buttons = 0 }\n",
        encoding="utf-8",
    )
    assert load_contracts(tmp_path)[0]["absences"]["S1"]["shows"] == {"buttons": 0}


def test_every_shipped_command_has_a_behavior_scenario() -> None:
    """Catch newly registered commands whose user outcome is absent from the canary."""
    contracts = load_contracts()
    covered = {
        command for rule in contracts for command in rule.get("registered_commands", [])
    }
    for browser in BROWSERS:
        registry = json.loads(
            (
                SUPPORT / "reference-images" / browser / "extension-registration.json"
            ).read_bytes()
        )
        shipped = {entry["id"] for entry in registry["commands"]}
        assert covered == shipped, (browser, shipped - covered, covered - shipped)


def test_registered_settings_have_a_behavior_owner_and_evidence_target() -> None:
    """Keep baseline and conditional registrations tied to a checked scenario or named fixture."""
    settings = json.loads((SUPPORT / "setting-behaviors.json").read_bytes())
    contracts = {rule["id"] for rule in load_contracts()}
    standalone = {key for key, entry in settings.items() if "condition" not in entry}
    for browser in BROWSERS:
        snapshot = (
            SUPPORT / "reference-images" / browser / "extension-registration.json"
        )
        assert set(json.loads(snapshot.read_bytes())["settings"]) == standalone
    for key, entry in settings.items():
        assert key in (ROOT / entry["owner"]).read_text(encoding="utf-8"), key
        assert entry["behavior"].strip(), key
        if "contract" in entry:
            assert entry["contract"] in contracts, key
        else:
            assert (ROOT / entry["fixture"]).is_file(), key


def test_each_registered_hook_has_an_outcome_or_named_gap() -> None:
    """Prevent a newly shipped host callback from disappearing from the behavior inventory."""
    hooks = json.loads((SUPPORT / "extension-hooks.json").read_bytes())
    contracts = {rule["id"] for rule in load_contracts()}
    for browser in BROWSERS:
        snapshot = (
            SUPPORT / "reference-images" / browser / "extension-registration.json"
        )
        extensions = json.loads(snapshot.read_bytes())["extensions"]
        assert set(hooks) == {
            ext["name"] + "." + hook for ext in extensions for hook in ext["hooks"]
        }
    for key, entry in hooks.items():
        assert key.rsplit(".", 1)[1] in (ROOT / entry["owner"]).read_text(
            encoding="utf-8"
        ), key
        assert entry["behavior"], key
        if "contract" in entry:
            assert entry["contract"] in contracts, key
        if "fixture" in entry:
            assert (ROOT / entry["fixture"]).is_file(), key


def test_renderer_fixture_ownership_names_each_collected_style() -> None:
    """Relate every parametrized renderer case to its executable title and test source."""
    path = "tests/comfy_contract/integration/renderers.live.ts"
    declarations = read_test_declarations(ROOT, {path})
    files = {row["title"]: row["line"] for row in declarations[path]}
    settings = tomllib.loads(
        (SUPPORT / "host-ownership.toml").read_text(encoding="utf-8")
    )
    owner = next(
        row
        for row in settings["interaction"]
        if "module, endpoint or setting Comfy.VueNodes.Enabled" in row["dependencies"]
    )
    for style in ("fluent", "spectrum", "photopro", "gimp"):
        title = f"{style} native node survives Nodes 2.0 to 1.0 and back with authored values"
        assert title in files
        assert f"{path}::{title}" in owner["fixtures"]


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
    control = SUPPORT / "reference-images"
    reviewed = SUPPORT / "reviewed-reference-images"
    for reference in (
        *control.glob("*/native-members.json"),
        *reviewed.glob("*/*/native-members.json"),
    ):
        members = json.loads(reference.read_bytes())
        missing = {
            f"{owner}.{key}" for owner, fields in members.items() for key in fields
        } - actual
        assert (
            not missing
        ), f"{reference.relative_to(SUPPORT)}: restore the native receiver classifications for {sorted(missing)}"


def test_chromium_references_cover_the_installed_canvas_history_hooks() -> None:
    """Keep the four callable canvas hooks in the control and each reviewed override."""
    control = SUPPORT / "reference-images" / "chromium" / "native-members.json"
    reviewed = SUPPORT / "reviewed-reference-images"
    for reference in (control, *reviewed.glob("*/chromium/native-members.json")):
        canvas = json.loads(reference.read_bytes())["canvas"]
        for hook in (
            "onBeforeChange",
            "onAfterChange",
            "emitBeforeChange",
            "emitAfterChange",
        ):
            assert canvas.get(hook) == "callable", (
                reference.relative_to(SUPPORT),
                hook,
            )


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
                       'host open workflows openWorkflows', 'host node socket collection inputs',
                       'host canvas transform ds', 'host canvas redraw setDirty', 'host member nodeData.widgets']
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
        ("node", "inputs"),
        ("workflow", "openWorkflows"),
        ("canvas", "ds"),
        ("canvas", "setDirty"),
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


def test_private_host_members_have_no_caller_but_their_owner(
    tmp_path: Path,
) -> None:
    """Refuse every direct contact of a protected kind, and any table that would exempt one."""
    policy = tmp_path / "policy.toml"
    base = (
        'protected_kinds=["host private member"]\n'
        '[[interaction]]\nname="links"\nowner="links.ts"\n'
        'dependencies=["host private member _links"]\n' + _FIXTURE
    )
    policy.write_text(base, encoding="utf-8")
    owner = Touch("links.ts", 2, "host private member", "_links")
    old = Touch("cards.ts", 3, "host private member", "_nodes")
    verify_ownership(policy, [owner])
    with pytest.raises(ValueError, match="cards.ts:3"):
        verify_ownership(policy, [owner, old])
    policy.write_text(
        base + '[legacy]\n"host private member _nodes"=["cards.ts"]\n', encoding="utf-8"
    )
    with pytest.raises(
        ValueError, match=r"Unknown host ownership tables: \['legacy'\]"
    ):
        verify_ownership(policy, [owner, old])
    observed = frozenset({"host private member _links", "host private member _nodes"})
    check_policy_weakening(base, base, observed)
    with pytest.raises(ValueError, match="Removed Comfy ownership"):
        check_policy_weakening(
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
        "export interface ComfyGraph { _nodes?: unknown[]; _links?: object }; export interface ComfyCanvas {setDirty?():void}",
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
        "const localDocument = {onSerialize() {}}; localDocument.onSerialize();\n"
        "declare const paint: import('./comfyui/ui/types/graph').ComfyCanvas; const {setDirty, ds} = paint; read(paint,'setDirty'); Reflect.get(paint,'ds');\n"
        "const feature = {setDirty(){}, ds: 4}; feature.setDirty(); feature.ds;\n"
        "interface ComfyTrackedWorkflow {changeTracker?:unknown}; declare const aliased: ComfyTrackedWorkflow; const {changeTracker} = aliased; Reflect.get(aliased,'changeTracker');\n"
        "const featureState = {changeTracker: 1}; featureState.changeTracker;\n"
        "interface TrackedDocument {activeState?:unknown;initialState?:unknown;ds?:unknown}; declare const documentState: TrackedDocument; const {activeState,initialState,ds:storedView} = documentState;\n"
        "const owned = {ds: 1, activeState: 2, initialState:3}; owned.ds; owned.activeState; owned.initialState;\n",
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
        if row["kind"] == "host canvas redraw"
    } == {(99, "setDirty")}
    assert {
        (row["line"], row["assumption"])
        for row in json.loads(result)
        if row["kind"] == "host canvas transform"
    } == {(99, "ds")}
    assert {
        (row["line"], row["assumption"])
        for row in json.loads(result)
        if row["kind"] == "host workflow tracker"
    } == {(101, "changeTracker")}
    assert {
        (row["line"], row["assumption"])
        for row in json.loads(result)
        if row["kind"] == "host tracked document"
    } == {(103, "activeState"), (103, "initialState"), (103, "ds")}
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
    unverified = unowned(policy, contacts)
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
    write_scope_review(tmp_path / "review.json", paths, contacts, {}, REVIEWED_CLASSES)
    review = json.loads((tmp_path / "review.json").read_text())
    assert review["documented_import_sites"]["/scripts/api.js#api"]["public.ts"] == [
        2,
        4,
    ]
    assert review["direct_documented_import_observations"] == 5
    assert review["observations_by_class"]["erased-type-import"] == 2
    assert review["listed_observations"] == len(contacts) - 7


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
    (tmp_path / "tsconfig.json").write_text(
        '{"files":[],"compilerOptions":{"target":"ES2022"}}'
    )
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
        "const captured=client['fetchApi']; const alias=captured; alias.call(client,'/captured',{method:'DELETE'});\n"
        "Reflect.apply(alias, client, ['/reflected', {method:'post'}]); client.fetchApi.call(client,'/direct-call');\n"
        "fake.fetchApi.call(fake,'/local-method'); Reflect.apply(fake.fetchApi,fake,['/local-reflect']);\n"
        "function shadow(Reflect:any) { Reflect.apply(alias, client, ['/shadowed']); }\n"
        "const uncertain=flag?client.fetchApi:fake.fetchApi; uncertain.call(client,'/unconfirmed');\n"
        "interface Port { read(p:string):unknown }; function make():Port { return {read(p){return captured.call(client,p)}} }\n"
        "const project:Port=make(); project.read('/configured'); const local={read(p:string){}}; local.read('/unused-local');\n"
        "const capturedCallback=(s:string)=>alias.call(client,s); new Area(capturedCallback);\n"
        "function request(path:string,options:any={}){client.fetchApi(path,{...options,signal:null})}\n"
        "request('/default'); request('/changed',{method:'PATCH'});\n"
        "function upload(){ return ['/upload/image',{method:'POST'}] as const; } const tuple=upload();\n"
        "client.fetchApi(...tuple); const unknownTuple=externalTuple(); client.fetchApi(...unknownTuple);\n"
        "function send(verb:string,path:string){const init={method:verb};client.fetchApi(path,init)}\n"
        "send('GET','/model'); send('PUT','/model/root');\n"
        "class Settings {run(){this.#save();this.#save({method:'PATCH'})} #save(options?:RequestInit){client.fetchApi('/preferences',{...options,signal:null})}}\n"
        "function open(options:RequestInit={}){client.fetchApi('/overridable',{method:'DELETE',...options})} open({method:'POST'});\n"
        "function spatial(path:string,body:unknown){client.fetchApi('/spatial'+path,{method:body===null?'DELETE':'POST'})}; spatial('/one',null); spatial('/two',{});\n"
        "const bag={method:'GET'}; Object.assign(bag,{method:externalVerb()}); client.fetchApi('/mutable',bag);\n"
        "client.fetchApi('/conditional', flag ? {headers:{}} : undefined);\n"
        "function relayTuple(p:string,opts:RequestInit){client.fetchApi(p,opts)}; relayTuple(...upload());\n"
        "function pair(p:string,m:string){return [p,{method:m}] as const}; pair('/ignored','DELETE'); client.fetchApi(...pair('/paired','PUT'));\n"
        "class OnlyPatch{run(){this.#send({method:'PATCH'})} #send(options?:RequestInit){client.fetchApi('/only-patch',options)}}\n"
        "client.fetchApi('/custom',{method:'pAtCh'}); client.fetchApi('/conditional-method',{method:flag?'POST':'DELETE'});\n"
        "const nameOfMethod='fetchApi'; client[nameOfMethod].apply(client,['/computed',{method:'POST'}]);\n"
        "const bound=alias.bind(client); bound('/bound'); fake.fetchApi.bind(fake)('/local-bound');\n"
        "client.fetchApi.bind(client,'/partial')(); fake.fetchApi.apply(fake,['/local-apply']);\n"
        "function isRead(init?:RequestInit){return (init?.method ?? 'GET')==='GET'}\n"
        "function again<R>(init:RequestInit|undefined,ask:()=>R,reads=isRead(init)){return reads||!init?.signal?.aborted?ask():undefined}\n"
        "function retried(path:string,init?:RequestInit){const send=client.fetchApi as (p:string,i?:RequestInit)=>unknown;return again(init,()=>send.call(client,path,init))}\n"
        "retried('/asked-again'); retried('/asked-once',{method:'DELETE'});\n"
        "function force(init:RequestInit){init.method='POST'} function forced(p:string,init:RequestInit){force(init);client.fetchApi(p,init)} forced('/forced',{method:'PUT'});\n"
        "function share(init:RequestInit){externalKeep(init)} function shared(p:string,init:RequestInit){share(init);client.fetchApi(p,init)} shared('/shared',{method:'PUT'});\n"
        "function hide(init:RequestInit){return {init}} function hidden(p:string,init:RequestInit){hide(init);client.fetchApi(p,init)} hidden('/hidden',{method:'PUT'});\n"
        "class Bounded{read(){this.#ask()} change(){this.#ask({method:'PATCH'})} #ask(options?:RequestInit){const limit=options&&timer();client.fetchApi('/bounded',{...options,signal:null});return limit}}\n"
        "function changed(p:string,init:RequestInit){init.method='POST';client.fetchApi(p,init)} changed('/changed-here',{method:'PUT'});\n"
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
        (18, "DELETE /captured"),
        (19, "POST /reflected"),
        (19, "GET /direct-call"),
        (24, "GET /configured"),
        (27, "GET /default"),
        (27, "PATCH /changed"),
        (28, "POST /upload/image"),
        (31, "GET /model"),
        (31, "PUT /model/root"),
        (32, "GET /preferences"),
        (32, "PATCH /preferences"),
        (33, "DELETE /overridable"),
        (33, "POST /overridable"),
        (33, "* /overridable"),
        (34, "DELETE /spatial/one"),
        (34, "POST /spatial/two"),
        (35, "* /mutable"),
        (36, "GET /conditional"),
        (38, "PUT /paired"),
        (39, "PATCH /only-patch"),
        (40, "pAtCh /custom"),
        (40, "* /conditional-method"),
        (41, "POST /computed"),
        (42, "GET /bound"),
        (43, "GET /partial"),
        (47, "GET /asked-again"),
        (47, "DELETE /asked-once"),
        (48, "* /forced"),
        (49, "* /shared"),
        (50, "* /hidden"),
        (51, "GET /bounded"),
        (51, "PATCH /bounded"),
        (52, "* /changed-here"),
    }
    assert [
        (r.line, r.assumption)
        for r in rows
        if r.kind == "unresolved native request path"
    ] == [(5, "GET externalAddress()"), (29, "* ...unknownTuple")]


def test_backend_composition_reads_follow_exported_keys_and_lexical_shadowing() -> None:
    """Identify raw accesses through the public key while leaving local key parameters alone."""
    rows = python_observations(
        "sugarcubes/authoring/demo.py",
        "from ..workflow import COMPOSITION_METADATA_KEY as key\n"
        "from ..workflow import composed_values as values\n"
        "import third_party as other\n"
        "def native(extra):\n"
        "    return extra.get(key), extra.get(values.COMPOSITION_METADATA_KEY)\n"
        "def local(extra, key):\n"
        "    return extra.get(key), extra.get(other.COMPOSITION_METADATA_KEY)\n"
        "def raw(extra):\n"
        "    return extra.get('sugarcubes_composition')\n"
        "def written():\n"
        "    return dict(sugarcubes_composition={})\n",
    )
    assert sorted(
        row.line for row in rows if row.kind == "backend workflow composition property"
    ) == [5, 5, 9, 11]


def test_widget_and_workflow_keys_cover_computed_writes_and_exclude_display_text(
    tmp_path: Path,
) -> None:
    file = "frontend/comfyui/ui/surface/Select.ts"
    source = tmp_path / file
    source.parent.mkdir(parents=True)
    (tmp_path / "tsconfig.json").write_text(
        '{"compilerOptions":{"strict":true,"target":"ES2022"}}'
    )
    source.write_text(
        "const label='getOptionLabel' as const; const legal='allowedValues' as const;\n"
        "const options={ [label]:(value:string)=>value, [legal]:['a'] };\n"
        "options[legal]; Reflect.get(options,label);\n"
        "const {allowedValues: current}=options; Object.prototype.hasOwnProperty.call(options,legal);\n"
        "const unrelated='getOptionLabel'; console.log(unrelated);\n"
        "const composition='sugarcubes_composition' as const; const bag={[composition]:{}};\n"
        "Reflect.get(bag,composition);\n"
        "const saved='widgets_values' as const; const node={[saved]:['prompt']};\n"
        "const {widgets_values: positional}=node; Reflect.get(node,saved);\n"
        "for(const [key,entry] of Object.entries(node)) if(key==='widgets_values') inspect(entry);\n"
        "const product={sugarcubes_widget_values:{text:'original'}};\n"
        "const portKey='uxpHost' as const; const injected = Reflect.get(window,portKey);\n"
        "const {sugarcubesPanelHost: nativeBridge}=window as any;\n"
        "const query=new URLSearchParams(location.search); query.get('sc-panel-session');\n"
        "console.log('uxpHost');\n"
        "const link=`/?sc-panel-host=${nativeBridge}&sc-panel-transport=native`;\n"
    )
    observations = json.loads(
        subprocess.check_output(
            [
                "node",
                str(ROOT / "node_modules/tsx/dist/cli.mjs"),
                str(ROOT / "scripts/compatibility/frontend-inventory.ts"),
            ],
            cwd=tmp_path,
            input=json.dumps([file]),
            text=True,
        )
    )
    sites = [
        (row["line"], row["assumption"])
        for row in observations
        if row["kind"] == "host restricted choice option"
    ]
    assert [
        row["line"]
        for row in observations
        if row["kind"] == "workflow composition property"
    ] == [6, 7]
    assert {
        row["line"]
        for row in observations
        if row["kind"] == "host serialized widget values"
    } == {8, 9, 10}
    assert sorted(sites) == [
        (2, "allowedValues"),
        (2, "getOptionLabel"),
        (3, "allowedValues"),
        (3, "getOptionLabel"),
        (4, "allowedValues"),
        (4, "allowedValues"),
    ]
    assert {
        (row["kind"], row["line"], row["assumption"])
        for row in observations
        if row["kind"].startswith("editor page ")
    } == {
        ("editor page bridge member", 12, "uxpHost"),
        ("editor page bridge member", 13, "sugarcubesPanelHost"),
        ("editor page navigation parameter", 14, "sc-panel-session"),
        ("editor page navigation parameter", 16, "sc-panel-host"),
        ("editor page navigation parameter", 16, "sc-panel-transport"),
    }


def test_plain_documented_reads_keep_private_uses_of_the_same_field_reviewable(
    tmp_path: Path,
) -> None:
    """Check exact receiver declarations and every use of a field within the same file."""
    graph = tmp_path / "frontend/comfyui/ui/types/graph.ts"
    graph.parent.mkdir(parents=True)
    (graph.parent / "common.ts").write_text(
        "export declare function isRecord(value:unknown):value is Record<string,unknown>;"
    )
    graph.write_text(
        "export interface ComfyWidget { value:unknown; options:object; callback():void; last_value:unknown; isVisible?:unknown }\n"
        "export interface ComfyCanvas { selected_nodes:object; node_over:unknown; selectedItems:Set<unknown> }\n"
        "export interface ComfyGroup {properties?:Record<string,unknown>}\n"
        "export interface ComfyGraph {extra?:Record<string,unknown>}\n"
        "export interface ComfyNode {inputs:object[];outputs:object[];properties:Record<string,unknown>;mode?:unknown;showAdvanced?:unknown;isWidgetVisible?:unknown}\n"
    )
    adapter = tmp_path / "frontend/comfyui/ui/graph/ComfyNodeSubgraph.ts"
    adapter.parent.mkdir(parents=True)
    adapter.write_text(
        "export declare function nativeNodeSubgraph():Record<string,unknown>;\n"
    )
    widget_lookup = tmp_path / "frontend/comfyui/ui/graph/ComfyNodeWidgets.ts"
    widget_lookup.write_text(
        "import type {ComfyWidget} from '../types/graph.js'; export declare function findComfyNodeWidget(node:object, field:string):ComfyWidget;"
    )
    loader = tmp_path / "frontend/comfyui/ui/input_canvas/domain/InputLoader.ts"
    loader.parent.mkdir(parents=True)
    loader.write_text("export interface InputLoader {field:string}")
    mounted = tmp_path / "frontend/comfyui/ui/surface/ComfyMountedComponent.ts"
    mounted.parent.mkdir(parents=True)
    mounted.write_text(
        "interface MountedVuePropsSource {props?:unknown}; export interface ComfyMountedVNode extends MountedVuePropsSource {component?:unknown};"
        "export interface ComfyMountedInstance extends MountedVuePropsSource {emit?:unknown;proxy?:unknown};"
        "export interface ComfyMountedProps {nodeData?:unknown;widget?:unknown}; export interface ComfyMountedProxy {$watch?:unknown}"
    )
    (tmp_path / "tsconfig.json").write_text(
        '{"compilerOptions":{"strict":true,"target":"ES2022"}}'
    )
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
        "declare const node:import('./frontend/comfyui/ui/types/graph.js').ComfyNode;\n"
        "const direct=node.inputs; const bracket=()=>node['inputs'];\n"
        "node.inputs[0]; const {outputs: outgoing} = node; Reflect.get(node,'inputs');\n"
        "const own={inputs:[], outputs:[]}; own.inputs[0]; own.outputs;\n"
        "type NodeShape=import('./frontend/comfyui/ui/types/graph.js').ComfyNode;\n"
        "function isNode(value:any, other:Record<string,unknown>):value is NodeShape {const alias=value; return Array.isArray(alias.inputs) && !!other.outputs}\n"
        "interface DataRecord {inputs:unknown[];outputs:unknown[]}; function isSaved(value:any):value is DataRecord {return !!value.inputs}\n"
        "const list=node.inputs; const copy=list; copy.splice(0,1);\n"
        "const raw=node.inputs; const forward=raw; function readList(){return forward}\n"
        "const rows=node.inputs; Array.isArray(rows);\n"
        "interface NativeCubeSubgraph {inputs:object[]; outputs:object[]}; declare const subgraph:NativeCubeSubgraph; subgraph.inputs[0]; Reflect.get(subgraph,'outputs');\n"
        "function isGraph(value:any):value is NativeCubeSubgraph {const alias=value;return Array.isArray(alias.outputs)}\n"
        "import {nativeNodeSubgraph as openGraph} from './frontend/comfyui/ui/graph/ComfyNodeSubgraph.js';\n"
        "const hostGraph=openGraph(); const live=hostGraph; live.outputs; openGraph().inputs;\n"
        "function nativeNodeSubgraph():Record<string,unknown>{return {inputs:[]}}; nativeNodeSubgraph().inputs;\n"
        "interface SavedSubgraph {inputs:unknown[]}; declare const savedGraph:SavedSubgraph; savedGraph.inputs;\n"
        "const forwardProps = node.properties; function readProps(){return forwardProps}\n"
        "const data = node.properties; const next = data; delete next.symbol;\n"
        "const {properties} = node; Reflect.get(node,'properties');\n"
        "const savedNode={properties:{symbol:'draft'}}; savedNode.properties.symbol;\n"
        "const widgetOptions=widget.options; const aliasOptions=widgetOptions; Reflect.get(aliasOptions,'values');\n"
        "const selected=canvas.selected_nodes; const second=selected; Object.keys(second);\n"
        "const optionValue=widget.options; const passthrough=optionValue; function shared(){return passthrough}\n"
        "declare function useOptions(value:object):void; const delegated=widget.options; if(delegated) useOptions(delegated);\n"
        "const captured=widget.options; const opaque=(captured as Record<string,unknown>); Object.assign({},opaque);\n"
        "const local=widget.options; const nested=local as Record<string,unknown>; nested['values']=[];\n"
        "import {findComfyNodeWidget as lookup} from './frontend/comfyui/ui/graph/ComfyNodeWidgets.js';\n"
        "declare const loader:import('./frontend/comfyui/ui/input_canvas/domain/InputLoader.js').InputLoader;\n"
        "const fileField=loader['field']; const selectedWidget=lookup(node,fileField); selectedWidget['value'];\n"
        "const unrelated={field:'mode'}; lookup(node,unrelated.field).value;\n"
        "declare const group:import('./frontend/comfyui/ui/types/graph.js').ComfyGroup;\n"
        "const selectedGroup=group; selectedGroup.properties?.sugarcubes;\n"
        "Reflect.get(group,'properties'); const {properties:bag}=group;\n"
        "const savedGroup={properties:{sugarcubes:{}}}; savedGroup.properties.sugarcubes;\n"
        "declare const workflowGraph:import('./frontend/comfyui/ui/types/graph.js').ComfyGraph;\n"
        "const liveGraph=workflowGraph; liveGraph.extra={}; Reflect.get(liveGraph,'extra');\n"
        "const {extra:bagOfExtras}=workflowGraph; delete workflowGraph['extra'];\n"
        "const layout={extra:{style:{}}}; layout.extra.style;\n"
        "node.mode=4; Reflect.get(node,'mode');\n"
        "const alternate={mode:2}; alternate.mode\n"
        "const {mode:liveMode}=node; node['mode'];\n"
        "const camera={mode:'fit'}; camera.mode;\n"
        "const member=node; member.graph; Reflect.get(member,'graph');\n"
        "const scene={graph:1}; scene.graph;\n"
        "interface ComfyInput {name?:string; label?:string}; declare const socket:ComfyInput;\n"
        "socket.name; socket.name ?? socket.label;\n"
        "const captioned={name:'title',label:'caption'}; captioned.name ?? captioned.label;\n"
        "socket['name'] ?? socket['label'];\n"
        "namespace applicationScope { interface ComfyApplication { graph?:object; canvas?:object }; declare const app:ComfyApplication; declare function isRecord(value:unknown):boolean;\n"
        "app.graph; app.canvas; app.graph ?? null; app['graph'] || null; isRecord(app.canvas);\n"
        "const unrelated={graph:1,canvas:2}; unrelated.graph || null; isRecord(unrelated.canvas); }\n"
        "namespace nativeCallbacks { interface ComfyNode { onDragOver?(): boolean; onDragDrop?():boolean; onConnectionsChange?():void }; declare const owner:ComfyNode;\n"
        "owner.onDragOver; owner['onDragDrop']; const {onConnectionsChange:previous}=owner; owner.onConnectionsChange=previous;\n"
        "owner.onConnectionsChange?.(); const ordinary={onDragOver:1,onConnectionsChange:2}; ordinary.onDragOver; ordinary.onConnectionsChange; }\n"
        "declare const adjusted: DragEvent & { canvasX?:number; canvasY?:number }; adjusted.canvasX; adjusted['canvasY']; adjusted.clientX;\n"
        "Reflect.get(adjusted, 'canvasX'); Object.defineProperties(adjusted, { canvasX:{value:1}, ['canvasY']:{value:2} });\n"
        "const ownGrid={canvasX:1,canvasY:2}; Object.assign(adjusted,{canvasY:3}); Object.assign(ownGrid,{canvasX:4}); ownGrid.canvasX;\n"
        "typeof widget.value === 'string'; typeof widget['value'] !== 'string';\n"
        "const dto={value:'draft',options:{values:[]}}; typeof dto.value === 'string'; dto.options.values;\n"
        "type Bag=Record<string,any>; declare const vnode:Bag; const component=vnode.component as Bag; const props=component['props'] as Bag; const projected=props.widget; projected.options.values;\n"
        "const plain={component:{props:{widget:dto}}}; plain.component.props.widget.options;\n"
        "import type {ComfyMountedVNode,ComfyMountedInstance,ComfyMountedProps,ComfyMountedProxy} from './frontend/comfyui/ui/surface/ComfyMountedComponent.js'; declare const mounted:ComfyMountedVNode; mounted['component']; Reflect.get(mounted,'props');\n"
        "declare const inst:ComfyMountedInstance; inst.emit; inst['proxy']; const {props:normalized}=inst;\n"
        "declare const projectedProps:ComfyMountedProps; projectedProps.nodeData; projectedProps.widget;\n"
        "declare const publicProxy:ComfyMountedProxy; publicProxy.$watch;\n"
        "const ordinary={props:{nodeData:0},component:{proxy:{},emit:0},$watch:0}; ordinary.component.emit; ordinary.component.proxy; ordinary.$watch; ordinary.props.nodeData;\n"
        "node.showAdvanced=true; delete node['showAdvanced']; Object.prototype.hasOwnProperty.call(node,'showAdvanced');\n"
        "Reflect.get(node,'isWidgetVisible'); const {isVisible:visible}=widget;\n"
        "const options={showAdvanced:1,isWidgetVisible:0,isVisible:()=>false}; options.showAdvanced; options.isWidgetVisible; options.isVisible();\n"
        "import {isRecord as record} from './frontend/comfyui/ui/types/common.js';\n"
        "namespace rawGraph { declare const app:unknown; declare const other:{graph:unknown};\n"
        "record(app) ? app['graph'] : null; record(app) ? other.graph : null; record(other) ? other.graph : null; }\n"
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
        (14, "ComfyNode.inputs"),
        (21, "ComfyNode.inputs"),
        (29, "ComfyNode.properties"),
        (35, "ComfyWidget.options"),
        (36, "ComfyWidget.options"),
    }
    assert {
        (row.line, row.assumption)
        for row in contacts
        if row.kind == "host node socket collection"
    } == {
        (15, "inputs"),
        (15, "outputs"),
        (18, "inputs"),
        (20, "inputs"),
        (22, "inputs"),
    }
    assert {
        (row.line, row.assumption)
        for row in contacts
        if row.kind == "host subgraph port collection"
    } == {
        (23, "inputs"),
        (23, "outputs"),
        (24, "outputs"),
        (26, "inputs"),
        (26, "outputs"),
    }
    assert {
        (row.line, row.assumption)
        for row in contacts
        if row.kind == "host node property record"
    } == {(30, "properties"), (31, "properties")}
    assert {
        (row.line, row.assumption)
        for row in contacts
        if row.kind == "host group property record"
    } == {(44, "properties"), (45, "properties")}
    assert {
        (row.line, row.assumption)
        for row in contacts
        if row.kind == "host graph extra field"
    } == {(48, "extra"), (49, "extra")}
    assert {
        (row.line, row.assumption)
        for row in contacts
        if row.kind == "host node execution mode"
    } == {(51, "mode"), (53, "mode")}
    assert [
        row.assumption
        for row in contacts
        if row.kind == "host checked application graph"
    ] == ["graph"]
    assert {row.line for row in contacts if row.kind == "host node owning graph"} == {
        55
    }
    assert sorted(
        (row.line, row.assumption)
        for row in contacts
        if row.kind == "host socket display label"
    ) == [(58, "label"), (58, "name"), (58, "name"), (60, "label"), (60, "name")]
    assert sorted(
        (row.line, row.kind)
        for row in contacts
        if row.kind
        in {"host application graph fallback", "host application canvas record"}
    ) == [
        (62, "host application canvas record"),
        (62, "host application graph fallback"),
        (62, "host application graph fallback"),
    ]
    assert sorted(
        (row.line, row.assumption)
        for row in contacts
        if row.kind == "host canvas event coordinate"
    ) == [
        (67, "canvasX"),
        (67, "canvasY"),
        (68, "canvasX"),
        (68, "canvasX"),
        (68, "canvasY"),
        (69, "canvasY"),
    ]
    assert sorted(
        (row.line, row.assumption)
        for row in contacts
        if row.kind in {"host node connection observer", "host node drop callback"}
    ) == [
        (65, "onConnectionsChange"),
        (65, "onConnectionsChange"),
        (65, "onDragDrop"),
        (65, "onDragOver"),
    ]
    assert {
        (row.line, row.assumption)
        for row in contacts
        if row.kind == "host loader file selection"
    } == {(41, "value")}
    assert {
        row.line for row in contacts if row.kind == "host widget option record"
    } == {33, 37, 38, 72}
    assert {row.line for row in contacts if row.kind == "host widget current text"} == {
        70
    }
    assert {
        row.line for row in contacts if row.kind == "host Vue field widget prop"
    } == {72, 76}
    assert {row.line for row in contacts if row.kind == "host Vue mounted VNode"} == {
        74
    }
    assert {row.line for row in contacts if row.kind == "host Vue mounted props"} == {
        72,
        74,
        75,
    }
    assert {row.line for row in contacts if row.kind == "host Vue field emitter"} == {
        75
    }
    assert {row.line for row in contacts if row.kind == "host Vue field observer"} == {
        75,
        77,
    }
    assert {row.line for row in contacts if row.kind == "host Vue card data"} == {76}
    assert {row.line for row in contacts if row.kind == "host node advanced state"} == {
        79
    }
    assert {
        row.line for row in contacts if row.kind == "host node visibility predicate"
    } == {80}
    assert {
        row.line for row in contacts if row.kind == "host widget visibility predicate"
    } == {80}
    assert all(not documented_read(e) for e in typed if e.line in {5, 6, 7, 8, 9})
    policy = (ROOT / "tests/comfy_contract/support/host-ownership.toml").read_text()
    missing = unowned(policy, contacts)
    assert missing[("fixture.ts", "typed host member ComfyWidget.options")] == 33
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
    write_scope_review(
        tmp_path / "review.json", ["fixture.ts"], contacts, {}, REVIEWED_CLASSES
    )
    review = json.loads((tmp_path / "review.json").read_text())
    assert review["direct_documented_read_observations"] == sum(
        map(documented_read, contacts)
    )
    assert (
        review["listed_observations"]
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
        "function gap(id: number | null) { return '--sp-cursor-' + String(id) + '-fill'; }\n"
        "function menu(kind: 'contextmenu' | 'tieredmenu') { return `.x { --p-${kind}-color:red; color:var(--p-${kind}-color); }`; }"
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
        (16, "CSS custom property", "--p-contextmenu-color"),
        (16, "CSS custom property", "--p-tieredmenu-color"),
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
        "document.querySelector('.sc-layer, [data-sc-dock], .sugarcubes-modal-overlay');\n"
        "document.querySelector('.sc-layer, [data-sc-dock] > button');\n"
        "const bar = Object.freeze({scope: '.p-splitter'}); document.querySelector(bar.scope);\n"
        "const other = Object.freeze({scope: '.p-splitter-gutter, .third-party'}); document.querySelector(other.scope);\n"
        "document.querySelector('.p-splitter'); document.getElementById('.p-splitter');\n"
        "const local = {querySelector(s: string) {return s}}; local.querySelector('.p-splitter');\n"
        "interface ComfyGroup {pos: number[]} declare const group: ComfyGroup; const position = group.pos;\n"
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
        (14, ".sc-layer, [data-sc-dock] > button"),
        (15, ".p-splitter"),
        (16, ".p-splitter-gutter, .third-party"),
        (17, ".p-splitter"),
        (17, "ID=.p-splitter"),
        (18, ".p-splitter"),
    }
    splitter = OwnedInteraction("splitter", "caller.ts", "scope the toolbar", ("case",))
    claims = {"host splitter landmark p-splitter": splitter}
    probes = [
        entry
        for entry in entries
        if entry.line in (17, 18) and entry.kind == "DOM probe"
    ]
    assert [
        (entry.line, entry.assumption)
        for entry in probes
        if interaction_for_touch(entry, claims)
    ] == [(17, ".p-splitter")]
    typed = next(
        entry for entry in entries if entry.line == 19 and entry.kind == "host member"
    )
    group_claim = {
        "typed host member ComfyGroup.pos": OwnedInteraction(
            "group position", "caller.ts", "Read group coordinates", ("case",)
        )
    }
    assert (
        interaction_for_touch(typed, group_claim)
        == group_claim["typed host member ComfyGroup.pos"]
    )
    assert interaction_for_touch(replace(typed, path="copy.ts"), group_claim) is None
    assert (
        interaction_for_touch(
            replace(typed, native_dependency="host slot unrelated"), group_claim
        )
        is None
    )
    delegated = [
        row
        for row in entries
        if row.line == 15
        and row.kind in {"DOM lookup", "DOM probe", "native selector consumer"}
    ]
    assert {row.kind for row in delegated} == {
        "DOM lookup",
        "DOM probe",
        "native selector consumer",
    }
    assert all(
        row.declaration_owner == "caller.ts"
        and interaction_for_touch(row, claims) == splitter
        for row in delegated
    )
    copy = OwnedInteraction("copy", "unrelated.ts", "other site", ("case",))
    assert all(
        interaction_for_touch(row, {"host splitter landmark p-splitter": copy}) is None
        for row in delegated
    )
    assert all(
        interaction_for_touch(replace(row, declaration_owner="unrelated.ts"), claims)
        is None
        for row in delegated
    )
    assert not any(
        row.native_dependency
        for row in entries
        if row.line == 16 and row.kind in {"DOM lookup", "DOM probe"}
    )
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
        out,
        ["caller.ts"],
        lookups,
        {"DOM selector declaration .lg-node": rule},
        REVIEWED_CLASSES,
    )
    report = json.loads(out.read_bytes())
    assert (
        report["observations_with_owner"],
        report["delegated_observations"],
        report["observations_without_owner"],
    ) == (1, 1, 2)


def test_collection_and_indirect_lookups_keep_the_toolbar_owner(tmp_path: Path) -> None:
    """Class tokens and bound references remain dependencies of the calling feature."""
    (tmp_path / "tsconfig.json").write_text(
        '{"files":[],"compilerOptions":{"target":"ES2022"}}'
    )
    (tmp_path / "feature.ts").write_text(
        """document.getElementsByClassName('actionbar-container').item(0);
document['getElementsByClassName']('sc-local actionbar-container');
const get = document.getElementsByClassName.bind(document);
get('actionbar-' + 'container');
const { getElementsByClassName: byClass } = document;
byClass.call(document, 'actionbar-container');
Reflect.apply(byClass, document, ['actionbar-container']);
document.getElementsByClassName('sc-dialog');
document.getElementsByName('native-control');
document.getElementsByTagNameNS('*', 'comfy-panel');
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
            input=json.dumps(["feature.ts"]),
            text=True,
        )
    )
    assert {
        row["line"]
        for row in rows
        if row["kind"] == "host selector or token"
        and row["assumption"] == ".actionbar-container"
    } == {1, 2, 4, 6, 7}
    assert {row["line"] for row in rows if row["kind"] == "DOM probe"} == {
        1,
        2,
        4,
        6,
        7,
        9,
        10,
    }


def test_scoped_dom_queries_follow_native_roots_and_const_collection_elements(
    tmp_path: Path,
) -> None:
    """An icon under a known Comfy surface has a different contract than the same icon elsewhere."""
    (tmp_path / "tsconfig.json").write_text(
        '{"files":[],"compilerOptions":{"target":"ES2022"}}'
    )
    (tmp_path / "roots.ts").write_text("export const context = '.p-contextmenu';")
    (tmp_path / "feature.ts").write_text("""import {context} from './roots';
const parts = Object.freeze({context});
const menus = document.querySelectorAll(parts.context);
for (const menu of menus) { const alias = menu; alias.querySelector('i'); }
const native = document.querySelector(parts.context);
native?.closest('li');
let uncertain = native; uncertain?.querySelector('i');
const own = document.createElement('div'); own.querySelector('i');
const fake = {querySelector(s: string) {return own}}; fake.querySelector(parts.context).querySelector('i');
native?.querySelector('.sc-local');
declare const changing: string; native?.querySelector(changing);
""")
    rows = [
        Touch(**entry)
        for entry in json.loads(
            subprocess.check_output(
                [
                    "node",
                    str(ROOT / "node_modules/tsx/dist/cli.mjs"),
                    str(ROOT / "scripts/compatibility/frontend-inventory.ts"),
                ],
                cwd=tmp_path,
                input=json.dumps(["feature.ts", "roots.ts"]),
                text=True,
            )
        )
    ]
    assert {
        (row.line, row.assumption)
        for row in rows
        if row.kind == "scoped native DOM probe"
    } == {
        (4, '.p-contextmenu querySelector("i")'),
        (6, '.p-contextmenu closest("li")'),
        (10, '.p-contextmenu querySelector(".sc-local")'),
    }
    assert [
        (row.assumption, row.scope_source)
        for row in rows
        if row.kind == "unresolved scoped native DOM probe"
    ] == [(".p-contextmenu querySelector(changing)", "feature.ts:5:16")]
    assert not any(row.line == 10 and row.kind == "DOM lookup" for row in rows)
    assert all(
        row.declaration_owner == "roots.ts"
        for row in rows
        if row.kind == "DOM lookup" and row.line in {3, 5}
    )
    assert all(
        row.scoped_dependency
        == 'scoped native DOM probe .p-contextmenu querySelector("i")'
        for row in rows
        if row.line == 4 and row.kind in {"DOM probe", "DOM lookup"}
    )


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
        "const {openWorkflows: tabs} = registry; Reflect.get(otherRegistry, 'openWorkflows');\n"
        "const own = {openWorkflows: []}; own.openWorkflows;\n"
        "const {reorderWorkflows: move} = registry; Reflect.get(otherRegistry, 'reorderWorkflows');\n"
        "const independent = {reorderWorkflows(){}}; independent.reorderWorkflows();\n"
        "const { $subscribe: listen } = registry; Reflect.get(services, '$subscribe');\n"
        "const local = {$subscribe(){}}; local.$subscribe();\n"
        "const {command: svc} = services; Reflect.get(svc, 'execute');\n"
        "const localCommands={command:{execute(){}}}; localCommands.command.execute();\n"
        "const {sidebarTab: sidebar} = services; const {toggleSidebarTab: toggle} = sidebar;\n"
        "Reflect.get(sidebar, 'activeSidebarTabId'); sidebar.sidebarTabs;\n"
        "const localTabs = {sidebarTab:{activeSidebarTabId:'draft'}}; localTabs.sidebarTab.activeSidebarTabId;\n"
        "class Helper { lookup(key:string) { return services ? services[key] : null } }\n"
        "const indirect = new Helper().lookup('sidebarTab'); indirect.toggleSidebarTab('assets');\n"
        "class Other { lookup(key:string) { return localTabs[key] } } new Other().lookup('sidebarTab').sidebarTabs;\n"
        "const {isBusy: busy} = registry; Reflect.get(otherRegistry, 'isBusy');\n"
        "const localState = {isBusy: false}; localState.isBusy;\n"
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
            "host open workflows",
            "host workflow reorder",
            "host workflow busy state",
            "host command executor",
            "host command service",
            "host sidebar registry",
            "host sidebar state",
            "host store subscription",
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
        (11, "host open workflows", "openWorkflows"),
        (13, "host workflow reorder", "reorderWorkflows"),
        (25, "host workflow busy state", "isBusy"),
        (15, "host store subscription", "$subscribe"),
        (17, "host command service", "command"),
        (17, "host command executor", "execute"),
        (19, "host sidebar registry", "sidebarTab"),
        (19, "host sidebar state", "toggleSidebarTab"),
        (20, "host sidebar state", "activeSidebarTabId"),
        (20, "host sidebar state", "sidebarTabs"),
        (23, "host sidebar registry", "sidebarTab"),
        (23, "host sidebar state", "toggleSidebarTab"),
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


def test_shared_control_landmarks_detect_markup_and_css_bypasses(
    tmp_path: Path, monkeypatch: pytest.MonkeyPatch
) -> None:
    monkeypatch.setattr(inventory, "ROOT", tmp_path)
    (tmp_path / "frame.html").write_text(
        '<nav class="subgraph-breadcrumb"><button data-testid="subgraph-breadcrumb-back"></button></nav>\n'
        '<div data-testid="queue-progress-overlay"><i data-testid="node-state-outline-overlay"></i></div>'
    )
    (tmp_path / "control.css").write_text(
        ".p-splitter-gutter + .p-select-overlay .p-toggleswitch-slider {}\n"
        ".sc-subgraph-breadcrumb,.p-select-overlay-extra { color:var(--p-toggleswitch-slider); }"
    )
    kinds = {
        "host breadcrumb landmark",
        "host queue flyout landmark",
        "host node outline landmark",
        "host splitter landmark",
        "host select popup landmark",
        "host toggle switch part",
    }
    assert {
        (touch.path, touch.line, touch.kind, touch.assumption)
        for path in ("frame.html", "control.css")
        for touch in inventory.native_edges(path)
        if touch.kind in kinds
    } == {
        ("frame.html", 1, "host breadcrumb landmark", "subgraph-breadcrumb"),
        ("frame.html", 1, "host breadcrumb landmark", "subgraph-breadcrumb-back"),
        ("frame.html", 2, "host queue flyout landmark", "queue-progress-overlay"),
        ("frame.html", 2, "host node outline landmark", "node-state-outline-overlay"),
        ("control.css", 1, "host splitter landmark", "p-splitter-gutter"),
        ("control.css", 1, "host select popup landmark", "p-select-overlay"),
        ("control.css", 1, "host toggle switch part", "p-toggleswitch-slider"),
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


def test_tooltip_and_widget_controls_identify_exact_native_tokens(
    tmp_path: Path, monkeypatch: pytest.MonkeyPatch
) -> None:
    monkeypatch.setattr(inventory, "ROOT", tmp_path)
    (tmp_path / "widget.css").write_text(
        '.p-tooltip.p-tooltip-left [data-testid="widget-select-default-trigger"] {}\n'
        '.sc-p-tooltip,[data-testid="widget-select-default-trigger-extra"] {color:var(--p-tooltip-text)}\n'
        "[data-capture-wheel] {}"
    )
    assert {
        (r.line, r.kind, r.assumption)
        for r in inventory.native_edges("widget.css")
        if r.kind
        in {
            "host tooltip class",
            "host native select trigger",
            "host wheel capture attribute",
        }
    } == {
        (1, "host tooltip class", "p-tooltip"),
        (1, "host tooltip class", "p-tooltip-left"),
        (1, "host native select trigger", "widget-select-default-trigger"),
        (3, "host wheel capture attribute", "data-capture-wheel"),
    }


def test_native_graph_container_cannot_be_inlined_in_markup_or_styles(
    tmp_path: Path, monkeypatch: pytest.MonkeyPatch
) -> None:
    monkeypatch.setattr(inventory, "ROOT", tmp_path)
    for name, source in {
        "panel.html": '<main id="graph-canvas-container">\n<canvas id="graph-canvas"></canvas><span data-id="graph-canvas"></span></main>',
        "panel.css": ".graph-canvas-container-extra {}\n#graph-canvas-container > canvas {}\n#graph-canvas {}\n.graph-canvas {}",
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
        ("panel.css", 3),
        ("panel.html", 1),
        ("panel.html", 2),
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
        "declare const element: HTMLElement; const data = element.dataset; data['nodeId']; data['captureWheel'];\n"
        "const local = {nodeId: 2, captureWheel: true}; local.nodeId; local.captureWheel;\n"
        "declare const app: Record<string, unknown>; const alias = app; alias['rootGraph'];\n"
        "const state = {rootGraph: 2}; state.rootGraph;\n"
        "fetch('/view?' + search); fetch(`/api/view?${search}`); fetch('/viewer');\n"
        "element.closest('.graph-canvas-panel'); element.closest('.graph-canvas-panel-preview');\n"
        "element.closest('.lg-node-header[data-node-id]');\n"
        "namespace Product { export interface DOMStringMap {nodeId: string}; declare const d: DOMStringMap; d.nodeId; }\n"
        "element.closest(':scope > #graph-canvas'); element.closest('.graph-canvas'); element.closest('#graph-canvas-overlay');\n"
        "fetch('/upload/image?overwrite=false'); fetch('/api/upload/image'); fetch('/upload/images');\n"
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
        "host wheel capture dataset",
        "host input image upload route",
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
        (1, "host wheel capture dataset", "captureWheel"),
        (3, "host application root graph", "rootGraph"),
        (5, "host file view route", "/view"),
        (5, "host file view route", "/api/view"),
        (6, "host graph container landmark", "graph-canvas-panel"),
        (7, "host node landmark", "data-node-id"),
        (7, "host node landmark", "lg-node-header"),
        (9, "host graph container landmark", "graph-canvas"),
        (10, "host input image upload route", "/upload/image"),
        (10, "host input image upload route", "/api/upload/image"),
    }
    assert {
        row["assumption"]
        for row in rows
        if row["line"] == 6 and row["kind"] == "host selector or token"
    } == {".graph-canvas-panel"}


def test_native_mask_middleware_marks_both_exact_route_forms() -> None:
    """Keep ordinary path fragments and other upload endpoints outside this interceptor."""
    rows = python_observations(
        "middleware.py",
        "urls = ['/upload/mask', '/api/upload/mask', '/upload/masks', '/upload/image']",
    )
    assert sorted(
        row.assumption for row in rows if row.kind == "host mask upload interception"
    ) == ["/api/upload/mask", "/upload/mask"]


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
        "function shadow(Reflect: any) { Reflect.get(globalThis, 'LiteGraph').createNode(); }\n"
        "const singleton=window.LGraphCanvas; Reflect.get(singleton, 'active_canvas');\n"
        "function unrelated(window: any) {return window.LGraphCanvas.active_canvas}\n"
        "function actual(view:Window){const {active_canvas}=view.LGraphCanvas; return active_canvas}\n"
        "function group(root: LiteGraphHost | null) { return root?.LGraphGroup; }\n"
        "function draw(host: LiteGraphHost) { const ctor = group(host); ctor.prototype.draw(); }\n"
        "function own(root: {LGraphGroup: any}) { return root.LGraphGroup; }\n"
        "function localDraw(host: any) { own(host).prototype.draw(); }\n"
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
        row["line"] for row in rows if row["kind"] == "host active viewport singleton"
    ) == [11, 13]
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
        (15, "host prototype member", "LGraphGroup.draw"),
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


def test_saved_subgraph_collection_tracks_envelopes_and_excludes_live_maps(
    tmp_path: Path,
) -> None:
    (tmp_path / "tsconfig.json").write_text(
        '{"compilerOptions":{"strict":true,"target":"ES2022"}}'
    )
    (tmp_path / "fixture.ts").write_text(
        "declare const workflow:{definitions:{subgraphs:unknown[]}}, live:{subgraphs:Map<string,unknown>};\n"
        "const data = workflow.definitions; data.subgraphs;\n"
        "const {definitions: renamed}=workflow; renamed['subgraphs'];\n"
        "const {definitions:{subgraphs: nested}}=workflow;\n"
        "const copied={...data}; const {subgraphs: list}=copied;\n"
        "Reflect.get(Reflect.get(workflow,'definitions'),'subgraphs');\n"
        "const authored={definitions:{subgraphs:[]}};\n"
        "live.subgraphs; const unrelated={subgraphs:[]}; unrelated.subgraphs;\n"
        "interface OwnedCanvas { width: number }; declare const canvas: OwnedCanvas; canvas.width;\n"
        "function loose(canvas: any) { return canvas.width; }\n"
        "function native(canvas: HTMLCanvasElement) { return canvas.width; }\n"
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
        r["line"] for r in rows if r["kind"] == "host serialized workflow collection"
    } == {2, 3, 4, 5, 6, 7}
    widths = {
        r["line"]: r
        for r in rows
        if r["kind"] == "host member" and r["assumption"] == "canvas.width"
    }
    assert widths[9]["member_declaration"].startswith("fixture.ts:9:")
    assert "member_declaration" not in widths[10]
    assert widths[11]["member_declaration"].startswith("lib.dom.d.ts:")


def test_saved_python_definition_fields_distinguish_flat_cube_payloads_and_retained_aliases() -> (
    None
):
    rows = python_observations(
        "reader.py",
        """def extract(raw, workflow):
    captured = raw.get('definitions', {})
    retained = captured
    captured = {}
    retained.get('subgraphs')
    captured.get('subgraphs')
    raw['definitions']['subgraphs']
    workflow.setdefault('definitions', {})
    return {'definitions': {'subgraphs': []}}
""",
    )
    assert {
        row.line for row in rows if row.kind == "backend serialized workflow collection"
    } == {5, 7, 8, 9}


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
        "declare const graph:Record<string,unknown>; graph.rootGraph;\n"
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
    assert {
        (r["line"], r["assumption"])
        for r in rows
        if r["kind"] == "host graph root graph"
    } == {(8, "rootGraph")}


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
        "fn.name === 'defineComponent'; local.name === 'defineComponent';\n"
        "const opener='showNodeOptions';\n"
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
        (9, "defineComponent"),
        (10, "showNodeOptions"),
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
        check_policy_weakening(changed, base, frozenset({landmark}))
    check_policy_weakening(changed, base, frozenset())
    check_policy_weakening(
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
    } == {
        (3, "NODE_CLASS_MAPPINGS"),
        (4, "NODE_CLASS_MAPPINGS"),
        (5, "NODE_DISPLAY_NAME_MAPPINGS"),
    }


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
    owners = {new: OwnedInteraction("graph", "adapter.ts", "Replace the graph.", ())}
    contacts = [
        Touch("feature.ts", 1, "typed host member", "ComfyNode.widgets"),
        Touch("feature.ts", 2, "typed host member", "ComfyGraph.replacement"),
        Touch("feature.ts", 3, "DOM lookup", "ownControl"),
        Touch("adapter.ts", 1, "typed host member", "ComfyGraph.replacement"),
    ]
    # The claimed dependency is refused outside adapter.ts by verify_ownership, not left pending.
    assert set(unowned(policy, contacts, owners)) == {("feature.ts", existing)}
    with pytest.raises(ValueError, match="Removed Comfy ownership checks"):
        check_policy_weakening(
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
    assert set(unowned(policy, sites)) == {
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
        Touch("new-feature.ts", 1, "host adapter member", "api.getQueue"),
        Touch("new-feature.ts", 2, "module, endpoint or setting", "/queue"),
        Touch("new-feature.ts", 3, "DOM lookup", "ownControl"),
    ]
    assert set(unowned(policy, contacts)) == {
        ("new-feature.ts", "host adapter member api.getQueue"),
        ("new-feature.ts", "module, endpoint or setting /queue"),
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
        output,
        scope,
        entries,
        {"native wire route /system_stats": incident},
        REVIEWED_CLASSES,
    )
    report = json.loads(output.read_bytes())
    assert report["authored_sources"] == 4
    assert report["sources_with_observations"] == 3
    assert report["sources_without_observations"] == ["theme.css"]
    assert report["observations"] == 6
    assert report["observations_by_class"] == {"editor-application": 1}
    assert report["listed_observations"] == 4
    assert report["unexplained_observations"] == 4
    assert report["assigned_interactions"] == 1
    assert report["listed_expressions"] == 2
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
        write_scope_review(output, scope[1:], entries, {}, REVIEWED_CLASSES)


def test_review_groups_exact_syntax_and_keeps_every_unresolved_assumption(
    tmp_path: Path,
) -> None:
    """Nested member reads can start in the same column while ending at different members."""
    path = "feature.ts"
    owner = OwnedInteraction("Known graph", path, "Return the host graph", ())
    entries = [
        Touch(path, 3, "host member", "app.graph", column=5, end_line=3, end_column=14),
        Touch(
            path,
            3,
            "typed host member",
            "ComfyApplication.graph",
            column=5,
            end_line=3,
            end_column=14,
        ),
        Touch(
            path,
            3,
            "host member",
            "app.graph.links",
            column=5,
            end_line=3,
            end_column=20,
        ),
        Touch(path, 3, "host selector or token", "unlocated"),
    ]
    output = tmp_path / "review.json"
    write_scope_review(
        output,
        [path],
        entries,
        {"typed host member ComfyApplication.graph": owner},
        REVIEWED_CLASSES,
    )
    report = json.loads(output.read_bytes())
    assert report["listed_observations"] == 3
    assert report["listed_compiler_spans"] == 2
    assert report["listed_observations_with_compiler_span"] == 2
    assert report["listed_observations_without_compiler_span"] == 1
    [site] = report["overlapping_source_sites"]
    assert (site["column"], site["end_column"]) == (5, 14)
    assert [
        (row["assumption"], row["listed"], row["reviewed_interaction"])
        for row in site["observations"]
    ] == [("app.graph", True, None), ("ComfyApplication.graph", False, "Known graph")]


def test_reflected_node_registry_records_the_call_site_and_respects_shadowing() -> None:
    """A module constant and its alias resolve to the guarded registry even across a function boundary."""
    source = (
        "from builtins import getattr as read\n"
        "CLASSES = 'NODE_CLASS_MAPPINGS'\n"
        "def lookup(module):\n"
        "    key = CLASSES\n"
        "    return read(module, key, None)\n"
        "def unrelated(module, CLASSES):\n"
        "    return read(module, CLASSES, None)\n"
    )
    calls = [
        row
        for row in python_observations("reader.py", source)
        if row.kind == "computed Python attribute"
    ]
    assert sorted((row.line, row.native_dependency) for row in calls) == [
        (5, "host node registry NODE_CLASS_MAPPINGS"),
        (7, ""),
    ]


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


def test_python_positional_widget_keys_cover_reads_presence_and_keyword_construction() -> (
    None
):
    from tools.compatibility.python_inventory import python_observations

    rows = python_observations(
        "sugarcubes/caller.py",
        "def read(node):\n"
        "    key = 'widgets_values'\n"
        "    if 'widgets_values' in node: return node.get(key)\n"
        "    return dict(widgets_values=[])\n"
        "named = dict(sugarcubes_widget_values={})\n",
    )
    assert {
        row.line for row in rows if row.kind == "backend serialized widget values"
    } == {2, 3, 4}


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
        "class Owned { readonly canvas: HTMLCanvasElement; constructor(doc:Document){this.canvas=doc.createElement('canvas')} draw(){const canvas=this.canvas;return canvas.width} }\n"
        "class Borrowed { readonly canvas:HTMLCanvasElement; constructor(doc:Document, host:HTMLCanvasElement){this.canvas=doc.createElement('canvas');if (host) this.canvas=host} draw(){return this.canvas.width} }\n"
        "function foreign(other: Owned){return other.canvas.width}\n"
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
    assert {
        entry["line"]
        for entry in indexed
        if entry["kind"] == "browser canvas operation"
    } == {1, 2, 6}
    assert [
        (entry["line"], entry["assumption"])
        for entry in indexed
        if entry["kind"] == "host member"
    ] == [
        (3, "canvas.width"),
        (4, "canvas.width"),
        (5, "canvas.width"),
        (7, "this.canvas.width"),
        (8, "other.canvas.width"),
    ]


def test_ownership_checks_every_access_to_a_new_member_in_the_same_file() -> None:
    """An owner can use a shared field inside its proven fallback while a separate raw read still fails."""
    source = "widget.ts"
    dependency = "host previous widget value last_value"
    field = "ComfyWidget.value"
    key = (source, f"typed host member {field}")
    policy = 'review_new_prefixes = ["typed host member "]'
    claims = {
        dependency: OwnedInteraction(
            "Read historical values", source, "Keep precedence.", ()
        )
    }
    recognized = Touch(
        source, 8, "typed host member", field, "", native_dependency=dependency
    )
    raw = Touch(source, 12, "typed host member", field, "")
    assert unowned(policy, [recognized], claims) == {}
    assert unowned(policy, [recognized, raw], claims) == {key: 12}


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


def test_queue_capability_checks_follow_the_native_receiver_and_inspected_collection() -> (
    None
):
    """Show the precise method source when a consumer repeats a queue capability check."""
    rows = python_observations(
        "adapter.py",
        """from builtins import callable as accepts
from sugarcubes.comfy.server_queue import optional_prompt_queue as acquire
def install(server, local):
    native = acquire(server)
    return (all(accepts(getattr(native, field, None)) for field in ('get_history', 'get_current_queue')),
            accepts(getattr(native, 'put', None)), accepts(getattr(local, 'put', None)))
def different(queue: object, accepts):
    return accepts(getattr(queue, 'put', None))
""",
    )
    assert [
        (r.line, r.assumption) for r in rows if r.kind == "host queue callable probe"
    ] == [(5, "members of ('get_history', 'get_current_queue')"), (6, "put")]
    assert {
        r.native_dependency for r in rows if r.kind == "computed Python attribute"
    } == {"host queue callable probe members of ('get_history', 'get_current_queue')"}


def test_waiting_heap_contacts_follow_the_queue_and_its_lock_or_server() -> None:
    rows = python_observations(
        "feature.py",
        """def reorder(queue: object, unrelated):
    native = queue
    items = getattr(native, 'queue', None)
    lock = native.mutex
    alias = lock
    enter = alias.__enter__
    host = getattr(native, 'server', None)
    getattr(host, 'queue_updated')()
    host = unrelated
    host.queue_updated()
    unrelated.mutex
""",
    )
    assert [
        (r.line, r.assumption) for r in rows if r.kind == "host waiting queue member"
    ] == [
        (3, "queue"),
        (4, "mutex"),
        (6, "mutex.__enter__"),
        (7, "server"),
        (8, "server.queue_updated"),
    ]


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


def test_wire_member_attribution_requires_a_released_schema_field_and_its_generated_type(
    tmp_path: Path,
) -> None:
    """Keep locally redefined canvas types and changed schemas in the Comfy review queue."""
    contracts = "integrations/contracts"
    target = tmp_path / contracts
    target.mkdir(parents=True)
    binding = f"{contracts}/CanvasProtocol.generated.ts"
    schema = target / "canvas.schema.json"
    for filename in ("canvas.schema.json", "released.json"):
        (target / filename).write_bytes((ROOT / contracts / filename).read_bytes())
    (tmp_path / binding).write_text(
        "/** Generated from canvas.schema.json by scripts/integrations/generate-canvas-contract.ts. */\n"
        "export type CanvasDocument = { readonly width:number; readonly alien:number };\n"
    )
    (tmp_path / "tsconfig.json").write_text(
        '{"compilerOptions":{"strict":true,"target":"ES2022"}}'
    )
    (tmp_path / "guest.ts").write_text(
        "import type {CanvasDocument} from './integrations/contracts/CanvasProtocol.generated.js';\n"
        "function known(canvas:CanvasDocument){return canvas.width}\n"
        "function absent(canvas:CanvasDocument){return canvas.alien}\n"
        "function local(canvas:{width:number}){return canvas.width}\n"
        "function casted(raw:unknown){const canvas=raw as CanvasDocument;return canvas.width}\n"
    )

    def indexed_fields() -> dict[int, str | None]:
        rows = json.loads(
            subprocess.check_output(
                [
                    "node",
                    str(ROOT / "node_modules/tsx/dist/cli.mjs"),
                    str(ROOT / "scripts/compatibility/frontend-inventory.ts"),
                ],
                cwd=tmp_path,
                input=json.dumps([binding, "guest.ts"]),
                text=True,
            )
        )
        return {
            row["line"]: row.get("editor_schema_field")
            for row in rows
            if row["kind"] == "host member"
        }

    assert indexed_fields() == {
        2: f"{contracts}/canvas.schema.json#/$defs/CanvasDocument/properties/width",
        3: None,
        4: None,
        5: None,
    }
    document = json.loads(schema.read_bytes())
    document["$defs"]["CanvasDocument"]["properties"]["width"] = {"type": "string"}
    schema.write_text(json.dumps(document))
    assert indexed_fields() == {2: None, 3: None, 4: None, 5: None}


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
        "HEAD /sugarcubes/status",
    ]
    entries = [
        Touch("client.ts", n, "extension request path", value, "read")
        for n, value in enumerate(paths, 1)
    ]
    write_scope_review(destination, ["client.ts"], entries, {}, REVIEWED_CLASSES)
    report = json.loads(destination.read_bytes())
    assert report["installed_product_route_observations"] == 2
    assert {v["expression"] for v in report["review"]} == set(paths[1:4])
    binding = report["installed_product_routes"]["GET /sugarcubes/status"]
    assert binding == {
        "handler": "sugarcubes/backend/catalog_routes.py#build_catalog_route_handlers.<locals>.get_status",
        "exact": [
            "client.ts:1:0 GET /sugarcubes/status?refresh=1",
            "client.ts:5:0 HEAD /sugarcubes/status",
        ],
        "possible": ["client.ts:4:0 * /sugarcubes/status"],
    }


def test_route_selection_follows_every_installed_handler_source() -> None:
    contract = next(
        rule for rule in load_contracts() if rule["id"] == "public-route-resolution"
    )
    owners = {
        handler.partition("#")[0] for handler in registered_route_handlers().values()
    }
    assert owners <= set(contract["owners"])
    assert {
        "sugarcubes/backend/queue_order_routes.py",
        "sugarcubes/backend/job_seed_routes.py",
    } <= owners
    assert all((ROOT / owner).is_file() for owner in owners)


def test_execution_coverage_includes_handlers_without_a_raw_comfy_access(
    tmp_path: Path,
) -> None:
    from tools.compatibility.coverage import record_coverage

    reached = "sugarcubes/backend/job_seed_routes.py"
    absent = "sugarcubes/backend/queue_order_routes.py"
    samples = tmp_path / "source-coverage"
    samples.mkdir()
    (samples / "request.json").write_text(
        json.dumps(
            {
                "browser": "chromium",
                "scenario": "request seed",
                "runtime": "python",
                "observed": {reached: [42], absent: []},
            }
        )
    )
    record_coverage(tmp_path)
    index = json.loads((tmp_path / "coverage-index.json").read_bytes())
    assert set(index) == set(json.loads((SUPPORT / "source-scope.json").read_bytes()))
    assert index[reached]["reached"] == ["chromium: request seed"]
    assert index[absent]["reached"] == []
    for path in (reached, absent):
        assert index[path]["assumptions"] == 0
        assert "public-route-resolution" in index[path]["assertions"]


def test_photoshop_shell_uses_its_own_uxp_palette_outside_the_comfy_document(
    tmp_path: Path,
    monkeypatch: pytest.MonkeyPatch,
) -> None:
    """The packaged shell and the embedded Comfy card use these inputs in separate documents."""
    assets = inventory.ROOT / "integrations/photoshop"
    manifest = json.loads((assets / "manifest.json").read_bytes())
    static = assets / json.loads((assets / "build.json").read_bytes())["static"]
    markup = (static / manifest["main"]).read_text(encoding="utf-8")
    assert '<webview id="comfyui"' in markup
    assert '<link rel="stylesheet" href="panel.css"' in markup
    sheet = (static / "panel.css").read_text(encoding="utf-8")
    assert sheet.count("background: var(--uxp-host-background-color, #323232)") == 2
    assert "color: var(--uxp-host-text-color, #ddd)" in sheet

    monkeypatch.setattr(inventory, "ROOT", tmp_path)
    asset = "integrations/photoshop/static/panel.css"
    (tmp_path / asset).parent.mkdir(parents=True)
    for path in (asset, "graph.css"):
        (tmp_path / path).write_text(sheet, encoding="utf-8")
    assert [
        t.kind
        for t in inventory.native_edges(asset)
        if t.assumption.startswith("--uxp-")
    ] == ["Photoshop panel CSS property"] * 3
    assert [
        t.kind
        for t in inventory.native_edges("graph.css")
        if t.assumption.startswith("--uxp-")
    ] == ["CSS custom property"] * 3


def test_native_command_object_replacements_follow_the_resolved_persistent_store(
    tmp_path: Path,
) -> None:
    """Identify direct, aliased and reflected command slots while excluding other stores."""
    (tmp_path / "tsconfig.json").write_text(
        '{"files":[],"compilerOptions":{"target":"ES2022"}}'
    )
    service = tmp_path / "frontend/comfyui/ui/core/ComfyPiniaStores.ts"
    service.parent.mkdir(parents=True)
    service.write_text(
        "export declare function mountedComfyStore(root: unknown, key: string): any;"
    )
    (tmp_path / "use.ts").write_text(
        "import {mountedComfyStore as lookup} from './frontend/comfyui/ui/core/ComfyPiniaStores';\n"
        "const store = lookup(null, 'command'); const alias = store;\n"
        "const bound = alias['getCommand']('Comfy.SaveWorkflow');\n"
        "bound.function = () => {}; const key = '_label' as const; Reflect.get(bound, key);\n"
        "const {_menubarLabel} = bound;\n"
        "const other=lookup(null,'queue'); const ignored=other.getCommand('copy'); ignored._label;\n"
        "const local={getCommand(){return {function: 1,_menubarLabel:'x'}}}; local.getCommand()._menubarLabel;\n"
    )
    result = subprocess.check_output(
        [
            "node",
            str(ROOT / "node_modules/tsx/dist/cli.mjs"),
            str(ROOT / "scripts/compatibility/frontend-inventory.ts"),
        ],
        cwd=tmp_path,
        input=json.dumps(["use.ts"]),
        text=True,
    )
    assert {
        (row["line"], row["assumption"])
        for row in json.loads(result)
        if row["kind"] in {"host command object member", "host command store lookup"}
    } == {
        (3, "getCommand"),
        (4, "function"),
        (4, "_label"),
        (5, "_menubarLabel"),
    }


def test_registered_extension_api_references_distinguish_declarations_from_private_command_slots() -> (
    None
):
    from tools.compatibility.api_reference import api_status

    def describe(kind: str, field: str) -> str:
        return api_status(
            Touch("frontend/comfyui/ui.ts", 1, kind, "SugarCubes.UI." + field)
        )

    assert describe("registered extension field", "name").endswith(
        "/javascript_overview"
    )
    assert describe("registered extension field", "commands").endswith(
        "/javascript_commands_keybindings"
    )
    assert describe("registered extension field", "menuCommands").endswith(
        "/javascript_topbar_menu"
    )
    assert describe("registered extension hook", "getNodeMenuItems").endswith(
        "/context-menu-migration"
    )
    assert describe("registered extension hook", "addCustomNodeDefs").endswith(
        "/javascript_hooks"
    )
    assert "Documented" not in describe("host command object member", "_menubarLabel")
    assert "Documented" not in describe(
        "registered extension hook", "unpublishedCallback"
    )


def test_native_bundle_conventions_reject_renamed_and_inlined_second_implementations(
    tmp_path: Path,
) -> None:
    graph = "frontend/comfyui/ui/surface/ComfyFrontendModuleGraph.ts"
    loader = "frontend/comfyui/ui/surface/ComfyRuntimeModuleLoader.ts"
    (tmp_path / graph).parent.mkdir(parents=True)
    (tmp_path / "tsconfig.json").write_text('{"files":[]}')
    (tmp_path / graph).write_text("const ENTRY_PATTERN = /installed-entry/i;")
    (tmp_path / loader).write_text(
        "const NODE_DATA_FUNCTION_EXPORT = 'testProjectedData';"
    )
    (tmp_path / "consumer.ts").write_text(
        "const renamed=/installed-entry/i; renamed.test(url);\n"
        'const data=module["testProjectedData"];\n'
        "const ENTRY_PATTERN=/unrelated/; const wrongCase=/installed-entry/;\n"
        "const NODE_DATA_FUNCTION_EXPORT='different';\n"
    )
    result = subprocess.check_output(
        [
            "node",
            str(ROOT / "node_modules/tsx/dist/cli.mjs"),
            str(ROOT / "scripts/compatibility/frontend-inventory.ts"),
        ],
        cwd=tmp_path,
        input=json.dumps([graph, loader, "consumer.ts"]),
        text=True,
    )
    kind = "host bundle source convention"
    uses = [
        Touch(row["path"], row["line"], kind, row["assumption"])
        for row in json.loads(result)
        if row["kind"] == kind
    ]
    assert {(use.path, use.line, use.assumption) for use in uses} == {
        (graph, 1, "active frontend entry URL"),
        (loader, 1, "retained node data export name"),
        ("consumer.ts", 1, "active frontend entry URL"),
        ("consumer.ts", 2, "retained node data export name"),
    }
    for owner, assumption in (
        (graph, "active frontend entry URL"),
        (loader, "retained node data export name"),
    ):
        policy = tmp_path / "owners.toml"
        policy.write_text(
            f'[[interaction]]\nname="discover"\nowner="{owner}"\ndependencies=["{kind} {assumption}"]\n'
            + _FIXTURE
        )
        with pytest.raises(ValueError, match=r"consumer\.ts:") as failure:
            verify_ownership(
                policy, [use for use in uses if use.assumption == assumption]
            )
        assert f"use {owner}" in str(failure.value)


def test_backend_execution_mode_slots_exclude_widget_settings() -> None:
    """Raw serialized node reads, writes and native shapes belong to the Python owner."""
    rows = python_observations(
        "sugarcubes/execution/sample.py",
        "def read(node, workflow_node, inputs):\n"
        "    mode = node.data.get('mode')\n"
        "    workflow_node['mode'] = mode\n"
        "    node.pop('mode', None)\n"
        "    native = {'type': 'EmptyImage', 'id': 2, 'mode': 4}\n"
        "    return inputs.get('mode'), native\n",
    )
    assert sorted(
        row.line for row in rows if row.kind == "backend native node execution mode"
    ) == [2, 3, 4, 5]


def test_reflected_export_metadata_owns_only_the_same_class_module_fallback() -> None:
    """Keep documented declarations separate from direct, aliased and nested consuming reads."""
    rows = python_observations(
        "reader.py",
        """from builtins import getattr as read
class Node:
    CATEGORY = 'declared'
value = node.CATEGORY
name = 'RELATIVE_PYTHON_MODULE'
read(node, name, read(node, '__module__', 'nodes'))
read(node, name, read(other, '__module__', 'nodes'))
read(node, '__module__', 'unrelated')
""",
    )
    assert sorted(
        (row.line, row.assumption)
        for row in rows
        if row.kind == "legacy export schema member"
    ) == [(4, "CATEGORY"), (6, "RELATIVE_PYTHON_MODULE"), (7, "RELATIVE_PYTHON_MODULE")]
    fallback = [
        (row.line, row.native_dependency)
        for row in rows
        if row.kind == "dynamic attribute"
        and row.assumption.startswith("read(")
        and row.assumption.split(", ")[1] == "'__module__'"
    ]
    assert sorted(fallback) == [
        (6, "legacy export schema member RELATIVE_PYTHON_MODULE"),
        (7, ""),
        (8, ""),
    ]


def test_group_title_drift_identifies_native_reads_writes_and_descriptor_access(
    tmp_path: Path,
) -> None:
    """A feature cannot replace a managed group's title accessor through a derived type or alias."""
    (tmp_path / "tsconfig.json").write_text(
        '{"compilerOptions":{"strict":true,"target":"ES2022"}}'
    )
    (tmp_path / "fixture.ts").write_text(
        "interface ComfyGroup {title?:string}; interface ManagedGroup extends ComfyGroup {};\n"
        "interface DocumentTitle {title?:string}; declare const native: ManagedGroup, doc:DocumentTitle;\n"
        "const alias=native; alias.title='raw';\n"
        "const key='title'; Reflect.get(alias,key);\n"
        "const {title:label}=native;\n"
        "Object.defineProperty(alias,key,{value:''});\n"
        "Object.getOwnPropertyDescriptor(native,key);\n"
        "delete alias[key];\n"
        "doc.title; Reflect.get(doc,key); Object.defineProperty(doc,key,{});\n"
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
        r["line"]
        for r in rows
        if r["kind"] == "host group title field" and r["assumption"] == "title"
    } == {3, 4, 5, 6, 7, 8}


def test_prompt_widget_queries_require_a_browser_element_with_every_selector_part(
    tmp_path: Path,
) -> None:
    """Keep host ancestry, missing widgets and CodeMirror lines visible to the host reviewer."""
    root = Path("frontend/sugarprompt/editor/src")
    (tmp_path / root).mkdir(parents=True)
    (tmp_path / "tsconfig.json").write_text(
        '{"compilerOptions":{"strict":true,"target":"ES2022"}}'
    )
    emitter = root / "widget.ts"
    lookup = root / "interaction.ts"
    (tmp_path / emitter).write_text(
        "declare const rich:boolean;\n"
        "const chip=document.createElement('span');\n"
        "chip.className='sp-chip'+(rich?' sp-rich':'');\n"
        "chip.dataset.numeric=String(rich);chip.dataset.single=String(false);\n"
        "const label=document.createElement('span');label.className='sp-label';\n"
        "document.body.className='sp-borrowed';\n"
        "const line=document.createElement('span');line.className='cm-line';\n"
    )
    (tmp_path / lookup).write_text(
        "document.querySelector('.sp-chip, .sp-label');\n"
        "document.querySelector(\".sp-chip[data-numeric='true']\");\n"
        "document.querySelector('.sp-missing');\n"
        "document.querySelector('.cm-line');\n"
        "document.querySelector('.cm-line .sp-chip');\n"
        "document.querySelector('.sp-chip, .host-only');\n"
        "document.querySelector(\".sp-label[data-numeric='true']\");\n"
        "document.querySelector('.sp-borrowed');\n"
        "document.getElementById('.sp-chip');\n"
        "const foreign={closest(key:string){return key}};foreign.closest('.sp-chip');\n"
        "document.querySelector(\".sp-chip[data-single='true']\");\n"
    )
    files = [emitter.as_posix(), lookup.as_posix()]
    rows = json.loads(
        subprocess.check_output(
            [
                "node",
                str(ROOT / "node_modules/tsx/dist/cli.mjs"),
                str(ROOT / "scripts/compatibility/frontend-inventory.ts"),
            ],
            cwd=tmp_path,
            input=json.dumps(files),
            text=True,
        )
    )
    positives = [row for row in rows if row["kind"] == "prompt editor widget lookup"]
    assert {
        (row["line"], row["assumption"], row["declaration_owner"]) for row in positives
    } == {
        (1, ".sp-chip", files[0]),
        (1, ".sp-label", files[0]),
        (2, ".sp-chip[data-numeric='true']", files[0]),
    }
    assert {
        row["line"]
        for row in rows
        if row["path"] == files[1] and row["kind"] == "DOM lookup"
    } == set(range(3, 12))
    assert {
        (row["line"], row["assumption"])
        for row in rows
        if row["path"] == files[1] and row["kind"] == "bundled editor row landmark"
    } == {(4, "cm-line"), (5, "cm-line")}


def test_port_owners_distinguish_node_slots_subgraph_definitions_and_projected_records(
    tmp_path: Path,
) -> None:
    """Retain native slot provenance through narrowing and distinguish derived output records."""
    (tmp_path / "tsconfig.json").write_text(
        '{"compilerOptions":{"strict":true,"target":"ES2022"}}'
    )
    owner = Path("frontend/comfyui/ui/graph/ComfyNodeSockets.ts")
    (tmp_path / owner.parent).mkdir(parents=True)
    (tmp_path / owner).write_text(
        "export declare function comfyNodeInputs(node:object):Record<string,unknown>[];"
    )
    definitions = owner.with_name("ComfySubgraphPorts.ts")
    (tmp_path / definitions).write_text(
        "export declare function comfySubgraphOutputs(graph:object):Record<string,unknown>[];"
    )
    (tmp_path / "fixture.ts").write_text(
        "import {comfyNodeInputs} from './frontend/comfyui/ui/graph/ComfyNodeSockets';\n"
        "interface ComfyOutput {type?:unknown}; declare const port:ComfyOutput;\n"
        "const alias=port; alias.type;\n"
        "const key='type'; Reflect.get(alias,key);\n"
        "const {type:outputType}=alias;\n"
        "const rows=comfyNodeInputs({}).filter(row=>!!row);\n"
        "rows.forEach(row=>row.type);\n"
        "const {type:inputType}=rows[0];\n"
        "rows.map(row=>({type:'projected'})).map(row=>row.type);\n"
        "const unrelated=document.createElement('input'); unrelated.type;\n"
        "const dto={type:'saved'}; dto.type;\n"
        "import {comfySubgraphOutputs} from './frontend/comfyui/ui/graph/ComfySubgraphPorts';\n"
        "const ports=comfySubgraphOutputs({}).filter(p=>!!p);\n"
        "for (const port of ports) { port.name; port.type; }\n"
        "ports.findIndex(p=>p.name==='17');\n"
        "ports.map(p=>({name:'ui',type:'ui'})).forEach(row=>{row.name;row.type});\n"
        "rows.findIndex(p=>p.name==='17');\n"
    )
    rows = json.loads(
        subprocess.check_output(
            [
                "node",
                str(ROOT / "node_modules/tsx/dist/cli.mjs"),
                str(ROOT / "scripts/compatibility/frontend-inventory.ts"),
            ],
            cwd=tmp_path,
            input=json.dumps([owner.as_posix(), definitions.as_posix(), "fixture.ts"]),
            text=True,
        )
    )
    assert {
        row["line"]
        for row in rows
        if row["path"] == "fixture.ts" and row["kind"] == "host socket data type"
    } == {3, 4, 5, 7, 8}

    assert {
        (row["line"], row["assumption"])
        for row in rows
        if row["path"] == "fixture.ts" and row["kind"] == "host subgraph port field"
    } == {(14, "name"), (14, "type"), (15, "name")}
    assert {
        (row["line"], row["assumption"])
        for row in rows
        if row["path"] == "fixture.ts" and row["kind"] == "host socket display label"
    } == {(17, "name")}


def test_native_wire_queue_positions_require_their_declared_owner() -> None:
    """A native reply exposes positional fields. Unrelated rows and rebound variables stay separate."""
    source = """def inspect(reply, rows):
    for entry in reply.get('queue_running', []):
        print(entry[1], entry[3])
    for entry in rows:
        print(entry[1])
    for entry in reply['queue_pending']:
        entry = [1, 2]
        print(entry[1])
"""
    contacts = python_observations("alternate.py", source)
    assert {
        (entry.line, entry.assumption)
        for entry in contacts
        if entry.kind == "native queue entry slot"
    } == {(3, "PROMPT_ID_SLOT = 1"), (3, "EXTRA_DATA_SLOT = 3")}


def test_documented_node_fields_admit_plain_reads_but_never_their_writes(
    tmp_path: Path,
) -> None:
    """A field the frontend documents for reading gives no authority to change it."""
    graph = tmp_path / "frontend/comfyui/ui/types/graph.ts"
    graph.parent.mkdir(parents=True)
    graph.write_text(
        "export interface ComfyNode {title?:string;pos:number[];size:number[];collapse():void}\n"
    )
    (tmp_path / "tsconfig.json").write_text('{"files":[]}')
    (tmp_path / "fixture.ts").write_text(
        "import type {ComfyNode} from './frontend/comfyui/ui/types/graph.js';\n"
        "declare const node:ComfyNode;\n"
        "export const reads = [() => node.title, () => node.pos, () => node.size];\n"
        "node.title = 'renamed';\n"
        "node.pos = [1, 2];\n"
        "node.size = [3, 4];\n"
        "node.collapse();\n"
        "delete node.title;\n"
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
    # Only the title read is admitted here; the position and size reads stay reviewable too.
    assert {(e.line, e.assumption) for e in typed if documented_read(e)} == {
        (3, "ComfyNode.title"),
    }
    changes = {(e.line, e.assumption) for e in typed if e.line >= 4}
    assert changes == {
        (4, "ComfyNode.title"),
        (5, "ComfyNode.pos"),
        (6, "ComfyNode.size"),
        (7, "ComfyNode.collapse"),
        (8, "ComfyNode.title"),
    }
    assert all(
        requires_owner(entry, {}) for entry in typed if entry.line >= 4
    ), "a write, call or delete of a documented field must name an owner"


def test_editor_root_check_follows_owned_readers_and_ignores_local_names(
    tmp_path: Path,
) -> None:
    """A new caller still owns its editor identity comparison when it uses the graph adapters."""
    (tmp_path / "tsconfig.json").write_text(
        '{"compilerOptions":{"strict":true,"target":"ES2022"}}'
    )
    base = "frontend/comfyui/ui/"
    for module, name in (
        ("core/ComfyApplicationGraph", "optionalComfyApplicationGraph"),
        ("graph/ComfyActiveGraph", "displayedComfyCanvasGraph"),
    ):
        source = tmp_path / f"{base}{module}.ts"
        source.parent.mkdir(parents=True, exist_ok=True)
        source.write_text(f"export function {name}(host: object) {{return host;}}")
    (tmp_path / "caller.ts").write_text(
        "import {optionalComfyApplicationGraph as root} from './frontend/comfyui/ui/core/ComfyApplicationGraph';\n"
        "import * as view from './frontend/comfyui/ui/graph/ComfyActiveGraph';\n"
        "const shown = view.displayedComfyCanvasGraph({});\n"
        "void (root({}) !== shown);\n"
        "void Object.is(view.displayedComfyCanvasGraph({}),root({}));\n"
        "function optionalComfyApplicationGraph(host:object) {return host;}\n"
        "void (optionalComfyApplicationGraph({}) === shown);\n"
        "void (root({}) === root({}));\n"
    )
    rows = json.loads(
        subprocess.check_output(
            [
                "node",
                str(ROOT / "node_modules/tsx/dist/cli.mjs"),
                str(ROOT / "scripts/compatibility/frontend-inventory.ts"),
            ],
            cwd=tmp_path,
            input=json.dumps(["caller.ts"]),
            text=True,
        )
    )
    assert [
        row["line"] for row in rows if row["kind"] == "host editor graph identity"
    ] == [4, 5]


def test_history_wrappers_own_the_canvas_and_tracker_slots(tmp_path: Path) -> None:
    """Include raw and indexed notifications without claiming a local graph or shortcut."""
    (tmp_path / "tsconfig.json").write_text(
        '{"compilerOptions":{"strict":true,"target":"ES2022"}}'
    )
    (tmp_path / "fixture.ts").write_text(
        "declare const canvas:Record<string,unknown>, tracker:Record<string,unknown>;\n"
        "declare const key:'onBeforeChange'|'onAfterChange';\n"
        "canvas[key]; canvas.emitBeforeChange; canvas.emitAfterChange;\n"
        "declare const walk:'undo'|'redo'; tracker.undoRedo; tracker.captureCanvasState; tracker[walk];\n"
        "const local={undoRedo(){},undo(){},onAfterChange(){}}; local.undoRedo(); local.undo(); local.onAfterChange();\n"
        "interface GraphHookCanvas {onAfterChange?():void}; declare const typed:GraphHookCanvas;\n"
        "typed.onAfterChange?.();\n"
        "declare const counts:Record<string,unknown>; counts.undo; counts.redo;\n"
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
    canvas = "host canvas history callback"
    tracker = "host history callback"
    assert {
        (row["kind"], row["line"], row["assumption"])
        for row in rows
        if row["kind"] in (canvas, tracker)
    } == {
        (canvas, 3, "onBeforeChange"),
        (canvas, 3, "onAfterChange"),
        (canvas, 3, "emitBeforeChange"),
        (canvas, 3, "emitAfterChange"),
        (tracker, 4, "undoRedo"),
        (tracker, 4, "captureCanvasState"),
        (tracker, 4, "undo"),
        (tracker, 4, "redo"),
        (canvas, 7, "onAfterChange"),
    }


def test_resolve_installed_settings_controls_also_owns_an_inlined_copy(
    tmp_path: Path,
) -> None:
    owner = "frontend/comfyui/ui/surface/ComfySettingsComponents.ts"
    (tmp_path / owner).parent.mkdir(parents=True)
    (tmp_path / "tsconfig.json").write_text('{"files":[]}')
    (tmp_path / owner).write_text("const DEFINITIONS = /known-w/;")
    (tmp_path / "consumer.ts").write_text("/known-w/.test(body);")
    result = subprocess.check_output(
        [
            "node",
            str(ROOT / "node_modules/tsx/dist/cli.mjs"),
            str(ROOT / "scripts/compatibility/frontend-inventory.ts"),
        ],
        cwd=tmp_path,
        input=json.dumps([owner, "consumer.ts"]),
        text=True,
    )
    assert {
        (row["path"], row["assumption"])
        for row in json.loads(result)
        if row["kind"] == "host bundle source convention"
    } == {
        (owner, "Settings component declaration"),
        ("consumer.ts", "Settings component declaration"),
    }


def test_resolve_installed_widget_family_also_owns_an_inlined_copy(
    tmp_path: Path,
) -> None:
    owner = "frontend/comfyui/ui/surface/ComfyNativeWidgetRuntime.ts"
    (tmp_path / owner).parent.mkdir(parents=True)
    (tmp_path / "tsconfig.json").write_text('{"files":[]}')
    (tmp_path / owner).write_text("const WIDGET_IMPORT = /known-v/;")
    (tmp_path / "consumer.ts").write_text("/known-v/.test(body);")
    result = subprocess.check_output(
        [
            "node",
            str(ROOT / "node_modules/tsx/dist/cli.mjs"),
            str(ROOT / "scripts/compatibility/frontend-inventory.ts"),
        ],
        cwd=tmp_path,
        input=json.dumps([owner, "consumer.ts"]),
        text=True,
    )
    assert {
        (row["path"], row["assumption"])
        for row in json.loads(result)
        if row["kind"] == "host bundle source convention"
    } == {
        (owner, "lazy widget import"),
        ("consumer.ts", "lazy widget import"),
    }
