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
"""Keep native capability locations available after centralizing runtime directory and CLI access."""

from __future__ import annotations

import inspect
import json
import sys
from pathlib import Path

import pytest

from tests.comfy_contract.support.host_mesh_fixture import observe_batch_return
from tools.compatibility.upstream import (
    FrontendDefinition,
    frontend_consumers,
    source_symbols,
)
from tools.compatibility.upstream_core import python_definitions
from tools.compatibility.upstream_names import frontend_names


def test_queue_shape_links_readers_to_the_native_snapshot_and_public_projection(
    tmp_path: Path,
) -> None:
    (tmp_path / "server.py").write_text(
        "def project(entry): return entry[:4]\n"
        "@routes.get('/queue')\n"
        "def queue(): return project(current())\n"
    )
    (tmp_path / "execution.py").write_text(
        "class PromptQueue:\n"
        "    def put(self, item): pass\n"
        "    def get_current_queue(self): return [], []\n"
        "    def get_current_queue_volatile(self): return [], []\n"
    )
    readers = {
        "browser.ts": ["host queue response collection queue_running"],
        "slots.py": ["native queue entry slot PROMPT_ID_SLOT"],
        "saving.py": ["host optional queue snapshot get_current_queue_volatile"],
        "transport.ts": ["native request path GET /queue"],
    }
    _, found = python_definitions(tmp_path, readers)
    for symbol in ("GET /queue", "GET /queue -> server.py::project"):
        assert found[symbol]["sugarSources"] == [
            "browser.ts",
            "slots.py",
            "transport.ts",
        ]
    assert found["GET /queue"]["line"] == 2
    assert found["execution.PromptQueue.put"]["sugarSources"] == [
        "browser.ts",
        "slots.py",
    ]
    assert found["execution.PromptQueue.get_current_queue_volatile"][
        "sugarSources"
    ] == ["browser.ts", "saving.py", "slots.py"]


def test_waiting_heap_fingerprints_the_native_fields_worker_and_notification(
    tmp_path: Path,
) -> None:
    source = tmp_path / "execution.py"
    source.write_text(
        "class PromptQueue:\n"
        "    def __init__(this, server):\n"
        "        this.server = server\n"
        "        this.queue = []\n"
        "        this.mutex = Lock()\n"
        "    def put(this, item): push(this.queue, item)\n"
        "    def get(this): return pop(this.queue)\n"
    )
    (tmp_path / "server.py").write_text(
        "class PromptServer:\n    def queue_updated(self): notify()\n"
    )
    entries = {
        "adapter.py": [
            f"host waiting queue member {field}"
            for field in ("server", "queue", "mutex", "server.queue_updated")
        ]
    }
    _, before = python_definitions(tmp_path, entries)
    assert {name: (row["file"], row["line"]) for name, row in before.items()} == {
        "execution.PromptQueue.server": ("execution.py", 3),
        "execution.PromptQueue.queue": ("execution.py", 4),
        "execution.PromptQueue.mutex": ("execution.py", 5),
        "execution.PromptQueue.put": ("execution.py", 6),
        "execution.PromptQueue.get": ("execution.py", 7),
        "server.PromptServer.queue_updated": ("server.py", 2),
    }
    assert all(row["sugarSources"] == ["adapter.py"] for row in before.values())
    source.write_text(source.read_text().replace("pop(this.queue)", "this.queue.pop()"))
    _, after = python_definitions(tmp_path, entries)
    assert [name for name in before if before[name] != after[name]] == [
        "execution.PromptQueue.get"
    ]


def test_saved_definition_sources_link_python_and_browser_owners_to_the_two_native_operations(
    tmp_path: Path,
) -> None:
    entries = {
        "reader.py": ["backend serialized workflow collection definitions.subgraphs"],
        "frontend.ts": ["host serialized workflow collection subgraphs"],
    }
    consumers, anchors = frontend_consumers(entries)
    name = "../../src/lib/litegraph/src/LGraph.ts"
    (tmp_path / "core.js.map").write_text(
        json.dumps(
            {
                "sources": [name],
                "sourcesContent": [
                    "data.definitions = { subgraphs: usedSubgraphs }\nconst list = data.definitions?.subgraphs"
                ],
            }
        )
    )
    _, definitions = source_symbols(tmp_path, set(consumers), anchors)
    assert definitions[name]["lines"] == {
        "LGraph.asSerialisable definitions.subgraphs": [1],
        "LGraph.configure definitions.subgraphs": [2],
    }
    assert all(paths == {"reader.py", "frontend.ts"} for paths in consumers.values())


def test_widget_serialization_links_both_owners_to_positional_and_named_host_forms(
    tmp_path: Path,
) -> None:
    consumers, anchors = frontend_consumers(
        {
            "browser.ts": ["host serialized widget values widgets_values"],
            "model.py": ["backend serialized widget values widgets_values"],
        }
    )
    filename = "../../src/lib/litegraph/src/LGraphNode.ts"
    source = "\n".join(
        (
            "o.widgets_values[i] = widget.value",
            "widget.value = info.widgets_values[i++]",
            "return { widgets_values: positional, widgets_values_named: named }",
            "const positional = Array.from(info.widgets_values ?? [])",
            "    info.widgets_values_named ??",
        )
    )
    (tmp_path / "core.js.map").write_text(
        json.dumps({"sources": [filename], "sourcesContent": [source]})
    )
    _, definitions = source_symbols(tmp_path, set(consumers), anchors)
    assert definitions[filename]["lines"] == {
        "LGraphNode serialize widgets_values": [1, 3],
        "LGraphNode restore widgets_values": [2, 4, 5],
    }
    assert all(paths == {"browser.ts", "model.py"} for paths in consumers.values())


def test_graph_extra_source_retains_the_field_and_replacement_accessor_lines(
    tmp_path: Path,
) -> None:
    consumers, anchors = frontend_consumers(
        {"graph.ts": ["host graph extra field extra"]}
    )
    assert consumers == {"LGraphExtra": {"graph.ts"}}
    assert anchors == {"LGraphExtra"}
    name = "../../src/lib/litegraph/src/LGraph.ts"
    for source, expected in [
        ("class LGraph {\n  extra: LGraphExtra = {}\n}", [2]),
        (
            "class LGraph {\n get extra(): LGraphExtra { return store.extra }\n set extra(v: LGraphExtra) { store.extra = v }\n}",
            [2, 3],
        ),
    ]:
        (tmp_path / "graph.js.map").write_text(
            json.dumps({"sources": [name], "sourcesContent": [source]}),
            encoding="utf-8",
        )
        _, definitions = source_symbols(tmp_path, set(consumers), anchors)
        assert definitions[name]["lines"]["LGraphExtra"] == expected


def test_shared_landmarks_retain_native_class_and_dynamic_prefix_source_lines(
    tmp_path: Path,
) -> None:
    entries = {
        "core/toggle.ts": ["host toggle switch part p-toggleswitch-slider"],
        "core/navigation.ts": [
            "host breadcrumb landmark subgraph-breadcrumb-item-subgraph-"
        ],
    }
    consumers, anchors = frontend_consumers(entries)
    assert consumers == {
        "p-toggleswitch-slider": {"core/toggle.ts"},
        "subgraph-breadcrumb-item-subgraph-": {"core/navigation.ts"},
        "subgraph-breadcrumb-item-": {"core/navigation.ts"},
        "subgraph-": {"core/navigation.ts"},
    }
    assert anchors == set(consumers)
    (tmp_path / "controls.js.map").write_text(
        json.dumps(
            {
                "sources": [
                    "../../node_modules/primevue/toggleswitch/style.mjs",
                    "../../src/Breadcrumb.vue",
                ],
                "sourcesContent": [
                    "export const classes = {\n slider: 'p-toggleswitch-slider'\n}",
                    "const key = `subgraph-${graphId}`\nconst id = `subgraph-breadcrumb-item-${key}`",
                ],
            }
        ),
        encoding="utf-8",
    )
    locations, definitions = source_symbols(tmp_path, set(consumers), anchors)
    assert "subgraph-breadcrumb-item-subgraph-" not in locations
    for symbol, line in [
        ("p-toggleswitch-slider", 2),
        ("subgraph-", 1),
        ("subgraph-breadcrumb-item-", 2),
    ]:
        [source] = locations[symbol]
        assert definitions[source]["lines"][symbol] == [line]


def test_native_source_trace_includes_embedded_scripts_styles_and_markup() -> None:
    marker = "host selector or token --comfy-menu-bg"
    consumers, anchors = frontend_consumers(
        {
            "panel/controller.cjs": ["registered extension hook Sugar.Test.setup"],
            "panel/style.css": [marker],
            "frame.html": [marker],
            "backend.py": [marker],
        }
    )
    assert consumers == {
        "registerExtension": {"panel/controller.cjs"},
        "setup": {"panel/controller.cjs"},
        "--comfy-menu-bg": {"panel/style.css", "frame.html"},
    }
    assert anchors == {"registerExtension", "--comfy-menu-bg"}


def test_private_renderer_exports_retain_upstream_source_and_delegating_callers() -> (
    None
):
    consumers, anchors = frontend_consumers(
        {
            "capabilities.ts": [
                "host runtime function extractVueNodeData",
                "host runtime function requestSlotLayoutSyncForAllNodes",
                "host runtime function showNodeOptions",
                "host runtime function render",
                "host runtime function h",
            ],
            "loader.ts": [
                "native function consumer extractVueNodeData",
                "native function consumer requestSlotLayoutSyncForAllNodes",
                "native function consumer showNodeOptions",
            ],
        }
    )
    assert consumers == {
        name: {"capabilities.ts", "loader.ts"}
        for name in (
            "extractVueNodeData",
            "requestSlotLayoutSyncForAllNodes",
            "showNodeOptions",
        )
    }
    assert anchors == set(consumers)


def test_workflow_readers_keep_the_store_implementation_and_its_selected_document_traceable() -> (
    None
):
    owners, anchors = frontend_consumers(
        {
            "core/manager.ts": ["host extension registry extensionManager"],
            "core/workflow.ts": [
                "host workflow registry workflow",
                "host selected workflow activeWorkflow",
            ],
        }
    )
    assert (
        owners["useWorkflowStore"] == owners["activeWorkflow"] == {"core/workflow.ts"}
    )
    assert anchors == {"useWorkflowStore", "extensionManager"}


def test_native_registration_source_tracks_the_dispatcher_and_contributed_hook() -> (
    None
):
    assert frontend_names("register host extension SugarCubes.UI") == {
        "registerExtension"
    }
    assert frontend_names(
        "registered extension hook SugarCubes.UI.loadedGraphNode"
    ) == {"registerExtension", "loadedGraphNode"}
    assert frontend_names("registered extension field SugarCubes.UI.commands") == {
        "registerExtension",
        "commands",
    }
    assert frontend_names("registered extension field SugarCubes.UI.name") == {
        "registerExtension"
    }


def test_named_host_capabilities_retain_their_native_repair_locations(
    tmp_path: Path,
) -> None:
    """Changing the flag behavior or removing a getter remains visible to upstream discovery."""
    folders = tmp_path / "folder_paths.py"
    folders.write_text(
        "def get_output_directory(): return 'out'\n"
        "def annotated_filepath(name): return name, None\n",
        encoding="utf-8",
    )
    cli = tmp_path / "comfy" / "cli_args.py"
    cli.parent.mkdir()
    cli.write_text(
        'parser.add_argument("--disable-metadata", action="store_true")\n',
        encoding="utf-8",
    )
    owner = "sugarcubes/comfy/media_directories.py"
    flag_owner = "sugarcubes/comfy/image_metadata.py"
    entries = {
        owner: [
            "host directory getter get_output_directory",
            "host import target folder_paths.annotated_filepath",
        ],
        flag_owner: ["host CLI setting disable_metadata"],
    }
    old, locations = python_definitions(tmp_path, entries)
    assert locations["folder_paths.get_output_directory"]["sugarSources"] == [owner]
    annotation = "folder_paths.annotated_filepath"
    assert locations[annotation]["sugarSources"] == [owner]
    assert locations[annotation]["line"] == 2
    setting = "comfy.cli_args.disable_metadata"
    assert locations[setting]["sugarSources"] == [flag_owner]
    folders.write_text("", encoding="utf-8")
    cli.write_text(
        'parser.add_argument("--disable-metadata", action="store_false")\n',
        encoding="utf-8",
    )
    new, _ = python_definitions(tmp_path, entries)
    assert "folder_paths.get_output_directory" not in new
    assert annotation not in new
    assert old[setting] != new[setting]


def test_legacy_export_evidence_uses_the_module_actually_served_to_sugarcubes(
    tmp_path: Path,
) -> None:
    """Retain the installed shim's line and fingerprint even if its bundle still mentions the name."""
    from tools.compatibility.upstream import installed_module_exports

    owner = "frontend/comfyui/ui/dialogs/ComfyDialogElement.ts"
    symbol = "/scripts/ui.js#$el"
    consumers, _ = frontend_consumers({owner: ["host module export " + symbol]})
    assert consumers[symbol] == {owner}
    scripts = tmp_path / "scripts"
    scripts.mkdir()
    shim = scripts / "ui.js"
    shim.write_text(
        "// Compatibility module\nexport const $el = window.comfyAPI.ui.$el;\n"
    )
    sources, definitions = installed_module_exports(tmp_path, set(consumers))
    assert sources == {symbol: ["scripts/ui.js"]}
    assert definitions["scripts/ui.js"]["lines"] == {symbol: [2]}
    shim.write_text("export const other = true;")
    missing, changed = installed_module_exports(tmp_path, set(consumers))
    assert missing == {} and changed["scripts/ui.js"]["lines"] == {}
    assert changed["scripts/ui.js"]["sha256"] != definitions["scripts/ui.js"]["sha256"]
    shim.unlink()
    assert installed_module_exports(tmp_path, set(consumers)) == ({}, {})


def test_source_report_indexes_the_frontend_override_served_by_the_fault_drill(
    tmp_path: Path, monkeypatch: pytest.MonkeyPatch
) -> None:
    """The candidate's static evidence must describe the deliberately altered files."""
    from tools.compatibility import upstream

    core = tmp_path / "core"
    frontend = tmp_path / "copy"
    core.mkdir()
    scripts = frontend / "scripts"
    scripts.mkdir(parents=True)
    (frontend / "index.html").write_text('<script src="./assets/index.js"></script>')
    (frontend / "assets").mkdir()
    (frontend / "assets/index.js").write_text("window.app = {}")
    (frontend / "bundle.js.map").write_text(
        '{"sources":["src/app.ts"],"sourcesContent":["window.app = {}"]}'
    )
    shim = scripts / "ui.js"
    shim.write_text("export const $el = 1;")
    source = "frontend/dialog.ts"
    symbol = "/scripts/ui.js#$el"
    (tmp_path / "host-dependencies.json").write_text(
        json.dumps({source: ["host module export " + symbol]})
    )
    monkeypatch.setattr(upstream, "SUPPORT", tmp_path)

    report = tmp_path / "upstream.json"

    def record() -> None:
        upstream.record_dependencies(
            core, tmp_path / "unused-python", tmp_path, frontend
        )

    record()
    actual = json.loads(report.read_bytes())
    assert actual["consumers"][symbol] == [source]
    assert actual["definitions"]["scripts/ui.js"]["lines"] == {symbol: [1]}
    shim.write_text("export const another = 1;")
    record()
    assert (
        json.loads(report.read_bytes())["definitions"]["scripts/ui.js"]["sha256"]
        != actual["definitions"]["scripts/ui.js"]["sha256"]
    )


def test_installed_bundle_requires_its_entry_and_keeps_javascript_and_css_locations(
    tmp_path: Path,
) -> None:
    """Use original emitted files and reject missing or unusable bundle evidence."""
    (tmp_path / "index.html").write_text('<script src="./assets/index.js"></script>')
    assets = tmp_path / "assets"
    assets.mkdir()
    terms = {"registerExtension", "graph-canvas"}
    with pytest.raises(ValueError, match="entry module"):
        source_symbols(tmp_path, terms, terms, bundled=True)
    entry = assets / "index.js"
    entry.write_text("export const unrelated = 1")
    with pytest.raises(ValueError, match="No usable"):
        source_symbols(tmp_path, terms, terms, bundled=True)
    entry.write_text("// installed entry\napp.registerExtension({})")
    (assets / "theme.css").write_text("#graph-canvas { display: block; }")
    found, definitions = source_symbols(tmp_path, terms, terms, bundled=True)
    assert found["registerExtension"] == ["assets/index.js"]
    assert definitions["assets/index.js"]["lines"] == {"registerExtension": [2]}
    assert definitions["assets/theme.css"]["lines"] == {"graph-canvas": [1]}
    (assets / "index.js.map").write_text("{")
    with pytest.raises(json.JSONDecodeError):
        source_symbols(tmp_path, terms, terms)


def test_ui_registry_repair_points_at_the_native_constructor_call(
    tmp_path: Path,
) -> None:
    """A changed registry constructor is visible even when the settings property remains present."""
    names = frontend_names("host UI registry settings")
    assert names == {"settings", "ComfySettingsDialog"}
    assert frontend_names("host settings operation getSettingValue") == {
        "getSettingValue"
    }
    mapping = tmp_path / "ui.js.map"

    def index(arguments: str) -> FrontendDefinition:
        source = (
            f"class ComfyUI {{\n  settings = new ComfySettingsDialog({arguments})\n}}"
        )
        mapping.write_text(
            json.dumps({"sources": ["src/scripts/ui.ts"], "sourcesContent": [source]}),
            encoding="utf-8",
        )
        _, definitions = source_symbols(tmp_path, names, {"ComfySettingsDialog"})
        return definitions["src/scripts/ui.ts"]

    control, candidate = index("app"), index("")
    assert control["lines"] == candidate["lines"] == {"ComfySettingsDialog": [2]}
    assert control["sha256"] != candidate["sha256"]


def test_subgraph_recognition_widget_root_and_link_sockets_retain_upstream_source_locations() -> (
    None
):
    """An owned interaction must still identify the native source when its typed callers disappear."""
    contacts = {
        "frontend/comfyui/ui/graph/ComfyNodeSubgraph.ts": [
            "host subgraph predicate isSubgraphNode"
        ],
        "frontend/comfyui/ui/graph/ComfyGraphHistory.ts": [
            "host graph history beforeChange",
            "host graph history afterChange",
        ],
        "frontend/comfyui/ui/graph/ComfyWidgetTransaction.ts": [
            "host node root graph rootGraph"
        ],
        "frontend/comfyui/ui/graph/ComfyLinkEndpoints.ts": [
            "host link endpoint origin_slot",
            "host link endpoint target_slot",
        ],
    }
    consumers, anchors = frontend_consumers(contacts)
    assert consumers == {
        entry.rsplit(" ", 1)[-1]: {source}
        for source, entries in contacts.items()
        for entry in entries
    }
    assert anchors == set(consumers)


def test_projected_layout_source_anchors_identify_native_ownership_and_disposal() -> (
    None
):
    """Look up all three names in the installed frontend source map when projection teardown changes."""
    owner = "frontend/comfyui/ui/surface/ComfyRuntimeModuleLoader.ts"
    names = {"useNodeLayout", "getNodeLayoutRef", "cleanupNodeRef"}
    consumers, anchors = frontend_consumers(
        {owner: [f"host layout source symbol {name}" for name in names]}
    )
    assert anchors == names
    assert consumers == {name: {owner} for name in names}


def test_native_editor_root_identity_points_to_both_canvas_navigation_methods() -> None:
    """Locate the LiteGraph operations that change the graph displayed by the canvas."""
    assert frontend_names(
        "host editor graph identity displayed graph against root"
    ) == {
        "setGraph",
        "openSubgraph",
    }


def test_native_widget_lists_point_to_the_litegraph_registration_method() -> None:
    """A changed list setter leads to the LGraphNode source that constructs its widgets."""
    assert frontend_names("host node widget list widgets") == {
        "widgets",
        "addCustomWidget",
    }


def test_native_geometry_changes_locate_native_position_and_size_setters() -> None:
    """Give the position and collapsed-size findings their respective native mutation sources."""
    assert frontend_names("host node position pos") == {"pos", "setPos"}
    assert frontend_names("host node size renderingSize") == {
        "renderingSize",
        "setSize",
    }


def test_widget_flags_point_to_native_visibility() -> None:
    """Point visibility changes to the native node predicate used by the presentation."""
    for key in ("advanced", "hidden", "disabled"):
        assert frontend_names(f"host widget flag {key}") == {key, "isWidgetVisible"}


def test_native_node_classes_point_to_litegraph_registration() -> None:
    """Node identity changes identify the native registration method for either host spelling."""
    for key in ("type", "class_type"):
        assert frontend_names(f"host node class {key}") == {key, "registerNodeType"}


def test_folder_registry_definition_tracks_launch_branches_and_category_entries(
    tmp_path: Path,
) -> None:
    """Changes to native root selection and category defaults point to their separate SugarCubes owners."""
    source = tmp_path / "folder_paths.py"
    content = (
        "if use_custom:\n    models_dir = custom\nelse:\n    models_dir = 'models'\n"
        "folder_names_and_paths = {}\nfolder_names_and_paths['checkpoints'] = ([], set())\n"
        "def utility():\n    models_dir = 1\n"
    )
    source.write_text(content, encoding="utf-8")
    owner = "sugarcubes_model_roots/host_registry.py"
    entries = {
        owner: [
            "host model-root registry models_dir",
            "host model-root registry folder_names_and_paths",
        ]
    }
    _, previous = python_definitions(tmp_path, entries)
    model = "folder_paths.models_dir"
    folders = "folder_paths.folder_names_and_paths"
    assert previous[model]["lines"] == [2, 4]
    assert previous[folders]["lines"] == [5, 6]
    assert previous[model]["sugarSources"] == [owner]
    source.write_text(
        content.replace("use_custom:", "not use_custom:").replace("= 1", "= 2"),
        encoding="utf-8",
    )
    _, changed = python_definitions(tmp_path, entries)
    assert previous[model]["sha256"] != changed[model]["sha256"]
    assert previous[folders] == changed[folders]
    source.write_text(content.replace("'checkpoints'", "'diffusers'"), encoding="utf-8")
    _, changed = python_definitions(tmp_path, entries)
    assert previous[model] == changed[model]
    assert previous[folders]["sha256"] != changed[folders]["sha256"]


def test_upstream_node_registry_change_names_the_owner_and_definition(
    tmp_path: Path,
) -> None:
    """Keep registry removals and native declaration shape changes visible in the report."""
    source = tmp_path / "nodes.py"
    source.write_text(
        "NODE_CLASS_MAPPINGS: dict = {}\nNODE_DISPLAY_NAME_MAPPINGS = {}\n",
        encoding="utf-8",
    )
    owner = "sugarcubes/comfy/node_registry.py"
    entries = {
        owner: [
            "host node registry NODE_CLASS_MAPPINGS",
            "host node registry NODE_DISPLAY_NAME_MAPPINGS",
        ]
    }
    before, locations = python_definitions(tmp_path, entries)
    target = "nodes.NODE_CLASS_MAPPINGS"
    assert locations[target]["sugarSources"] == [owner]
    assert locations[target]["line"] == 1
    assert locations[target]["file"] == "nodes.py"
    source.write_text("NODE_CLASS_MAPPINGS = []\n", encoding="utf-8")
    after, _ = python_definitions(tmp_path, entries)
    assert after[target] != before[target]
    assert "nodes.NODE_DISPLAY_NAME_MAPPINGS" in before.keys() - after.keys()


def test_prompt_server_singleton_changes_are_attributed_to_the_installation_owner(
    tmp_path: Path,
) -> None:
    """Changing the singleton binding shows the actual upstream line independently of route edits."""
    source = tmp_path / "server.py"
    owner = "sugarcubes/comfy/installed_runtime.py"
    entries = {
        owner: ["host server binding PromptServer", "host server binding instance"]
    }
    code = "class PromptServer:\n    def __init__(self):\n        PromptServer.instance = self\n"
    source.write_text(code, encoding="utf-8")
    before, sites = python_definitions(tmp_path, entries)
    member = "server.PromptServer.instance"
    assert sites[member]["sugarSources"] == [owner]
    assert sites[member]["line"] == 3
    source.write_text(code + "    def route(self): return 2\n", encoding="utf-8")
    assert python_definitions(tmp_path, entries)[0] == before
    source.write_text("class PromptServer:\n    instance = None\n", encoding="utf-8")
    after, _ = python_definitions(tmp_path, entries)
    assert before[member] != after[member]
    source.write_text("class PromptServer: pass\n", encoding="utf-8")
    remaining, _ = python_definitions(tmp_path, entries)
    assert member not in remaining
    assert before["server.PromptServer"] == remaining["server.PromptServer"]


def test_native_vue_and_pinia_fields_trace_back_to_the_shipped_frontend_package(
    tmp_path: Path,
) -> None:
    """An owned field accessed through reflection still maps to its installed framework sources."""
    entries = [
        "host private member $pinia",
        "host Vue mount landmark [data-v-app]",
        "host node identity id",
        "host graph hook getLink",
        "host editor canvas subgraph",
    ]
    names = {name for entry in entries for name in frontend_names(entry)}
    assert names == {"$pinia", "data-v-app", "id", "getLink", "subgraph"}
    (tmp_path / "chunk.js.map").write_text(
        json.dumps(
            {
                "sources": [
                    "../../../node_modules/pinia/dist/pinia.mjs",
                    "../../src/main.ts",
                ],
                "sourcesContent": [
                    "app.$pinia = pinia",
                    "element.setAttribute('data-v-app', '')",
                ],
            }
        ),
        encoding="utf-8",
    )
    symbols, definitions = source_symbols(tmp_path, names, {"data-v-app"})
    assert symbols["$pinia"] == ["node_modules/pinia/dist/pinia.mjs"]
    assert symbols["data-v-app"] == ["../../src/main.ts"]
    assert definitions["../../src/main.ts"]["anchors"] == "data-v-app"


def test_native_command_ids_resolve_to_exact_installed_frontend_lines(
    tmp_path: Path,
) -> None:
    """A longer command and unrelated property expressions cannot stand in for the invoked ID."""
    owner = "frontend/comfyui/ui/core/ComfyCommandIds.ts"
    command = "Comfy.SaveWorkflow"
    setting = "Comfy.VueNodes.Enabled"
    entries = {
        owner: ["module, endpoint or setting " + command],
        "renderer.ts": ["module, endpoint or setting " + setting],
    }
    consumers, anchors = frontend_consumers(entries)
    assert consumers == {command: {owner}, setting: {"renderer.ts"}}
    assert anchors == {command, setting}
    contents = "\n".join(
        [
            "const longer = 'Comfy.SaveWorkflowAs'",
            "const command = { id: 'Comfy.SaveWorkflow', function: save }",
            'const setting = { id: "Comfy.VueNodes.Enabled" }',
            "const local = Comfy.SaveWorkflow",
        ]
    )
    path = tmp_path / "commands.js.map"

    def inspect_map(
        content: str,
    ) -> tuple[dict[str, list[str]], dict[str, FrontendDefinition]]:
        path.write_text(
            json.dumps({"sources": ["src/commands.ts"], "sourcesContent": [content]})
        )
        return source_symbols(tmp_path, set(consumers), anchors)

    symbols, definitions = inspect_map(contents)
    assert symbols == {command: ["src/commands.ts"], setting: ["src/commands.ts"]}
    assert definitions["src/commands.ts"]["lines"] == {command: [2], setting: [3]}
    renamed, changes = inspect_map(
        contents.replace("'Comfy.SaveWorkflow'", "'Comfy.SaveWorkflowAs'")
    )
    assert command not in renamed
    assert changes["src/commands.ts"]["lines"] == {setting: [3]}


def test_templated_native_header_ids_report_exact_upstream_source_lines(
    tmp_path: Path,
) -> None:
    """The suffix expression ends the native ID prefix and preserves differently named fields."""
    names = {
        symbol
        for entry in (
            "host node landmark node-header-",
            "host node landmark node-title",
        )
        for symbol in frontend_names(entry)
    }
    assert names == {"node-header-", "node-title"}
    contents = (
        "<header\n"
        '  :data-testid="`node-header-${nodeData?.id}`">\n'
        '<span data-testid="node-title">Name</span>\n'
        '<input data-testid="node-title-input">\n'
        "<!-- node-title -->\n"
    )
    (tmp_path / "header.js.map").write_text(
        json.dumps({"sources": ["src/NodeHeader.vue"], "sourcesContent": [contents]}),
        encoding="utf-8",
    )
    refs, definitions = source_symbols(tmp_path, names, names)
    assert refs == {name: ["src/NodeHeader.vue"] for name in names}
    assert definitions["src/NodeHeader.vue"]["lines"] == {
        "node-header-": [2],
        "node-title": [3, 5],
    }


def test_server_listening_hook_is_attributed_to_the_native_async_method(
    tmp_path: Path,
) -> None:
    server = tmp_path / "server.py"
    server.write_text(
        "class PromptServer:\n    async def start_multi_address(self, addresses, call_on_start=None, verbose=True):\n        return addresses\n"
    )
    contacts = {"observer.py": ["host server startup hook start_multi_address"]}
    signatures, definitions = python_definitions(tmp_path, contacts)
    name = "server.PromptServer.start_multi_address"
    assert (
        definitions[name]["file"],
        definitions[name]["line"],
        definitions[name]["sugarSources"],
    ) == ("server.py", 2, ["observer.py"])
    assert "call_on_start" in signatures[name]
    server.write_text(server.read_text().replace("call_on_start=None", "callback=None"))
    new_signatures, new_definitions = python_definitions(tmp_path, contacts)
    assert new_signatures[name] != signatures[name]
    assert new_definitions[name]["sha256"] != definitions[name]["sha256"]


def test_server_resource_definition_tracks_local_registry_and_user_resolver(
    tmp_path: Path,
) -> None:
    """Changes behind an unchanged instance property point at both the native assignment and its caller."""
    server = tmp_path / "server.py"
    server.write_text(
        "class PromptServer:\n    def __init__(self):\n        routes = Registry()\n        self.routes = routes\n"
        "        self.app = Application()\n",
        encoding="utf-8",
    )
    manager = tmp_path / "app/user_manager.py"
    manager.parent.mkdir()
    manager.write_text(
        "class UserManager:\n    def get_request_user_filepath(self, request, file): return file\n",
        encoding="utf-8",
    )
    entries = {
        "http.py": ["host server resource routes", "host server resource app"],
        "files.py": ["host user file operation get_request_user_filepath"],
    }
    _, before = python_definitions(tmp_path, entries)
    routes = before["server.PromptServer.routes"]
    assert (routes["file"], routes["line"], routes["sugarSources"]) == (
        "server.py",
        4,
        ["http.py"],
    )
    resolver = before["app.user_manager.UserManager.get_request_user_filepath"]
    assert (resolver["file"], resolver["line"], resolver["sugarSources"]) == (
        "app/user_manager.py",
        2,
        ["files.py"],
    )
    server.write_text(
        server.read_text(encoding="utf-8").replace("Registry()", "NewRegistry()"),
        encoding="utf-8",
    )
    _, after = python_definitions(tmp_path, entries)
    assert routes["sha256"] != after["server.PromptServer.routes"]["sha256"]
    assert before["server.PromptServer.app"] == after["server.PromptServer.app"]
    assert resolver == after["app.user_manager.UserManager.get_request_user_filepath"]


def test_server_resource_definition_follows_constructor_branches_only(
    tmp_path: Path,
) -> None:
    """Preserve conditional resource initialization and exclude writes inside nested route callbacks."""
    server = tmp_path / "server.py"
    initial = (
        "class PromptServer:\n    def __init__(this):\n"
        "        if enabled:\n            this.app = App()\n"
        "        def callback():\n            this.app = Other()\n"
    )
    entries = {"http.py": ["host server resource app"]}

    def measure(code: str) -> dict[str, object]:
        server.write_text(code, encoding="utf-8")
        return python_definitions(tmp_path, entries)[1]["server.PromptServer.app"]

    before = measure(initial)
    assert before["line"] == 4
    assert measure(initial.replace("Other()", "Unrelated()")) == before
    assert (
        measure(initial.replace("if enabled:", "if active:"))["sha256"]
        != before["sha256"]
    )


def test_readiness_diagnosis_traces_the_registered_get_route_and_each_consumer(
    tmp_path: Path,
) -> None:
    source = tmp_path / "server.py"
    original = (
        "class PromptServer:\n"
        "    def __init__(self):\n"
        '        @routes.get("/system_stats")\n'
        "        async def stats(request):\n"
        '            return {"system": {}, "devices": []}\n'
    )
    source.write_text(original)
    entries = {
        "probe.rs": ["native wire route /system_stats"],
        "connection.rs": ["readiness member system", "readiness member devices"],
        "about.ts": ["module, endpoint or setting /system_stats"],
        "unrelated.ts": ["module, endpoint or setting /view"],
    }

    def trace() -> dict[str, dict[str, object]]:
        return python_definitions(tmp_path, entries)[1]

    first = trace()["GET /system_stats"]
    assert (first["file"], first["line"], first["sugarSources"]) == (
        "server.py",
        3,
        ["about.ts", "connection.rs", "probe.rs"],
    )
    source.write_text(original.replace('"devices": []', '"devices": {}'))
    assert trace()["GET /system_stats"]["sha256"] != first["sha256"]
    source.write_text(original.replace("@routes.get", "@routes.post"))
    assert "GET /system_stats" not in trace()


def test_image_upload_diagnosis_tracks_method_and_consumer(tmp_path: Path) -> None:
    """Keep upload breakage tied to the input uploader and its current native POST handler."""
    server = tmp_path / "server.py"
    original = (
        "class PromptServer:\n"
        "    def __init__(self):\n"
        '        @routes.post("/upload/image")\n'
        "        async def upload(request): return image_upload(await request.post())\n"
        "        def image_upload(fields): return fields['image']\n"
        '        @routes.post("/upload/mask")\n'
        "        async def mask(request): return image_upload(await request.post())\n"
        "    def add_routes(self): return self.routes\n"
    )
    server.write_text(original)
    entries = {
        "uploader.ts": ["host input image upload route /upload/image"],
        "managed.py": ["host mask upload interception /api/upload/mask"],
    }
    route = "POST /upload/image"
    before = python_definitions(tmp_path, entries)[1][route]
    assert (before["file"], before["line"], before["sugarSources"]) == (
        "server.py",
        3,
        ["uploader.ts"],
    )
    helper = "POST /upload/image -> server.py::PromptServer.__init__.image_upload"
    baseline = python_definitions(tmp_path, entries)[1]
    assert baseline["POST /upload/mask"]["sugarSources"] == ["managed.py"]
    assert baseline["server.PromptServer.add_routes"]["sugarSources"] == ["managed.py"]
    server.write_text(original.replace("fields['image']", "fields['file']"))
    changed = python_definitions(tmp_path, entries)[1]
    assert changed[route] == before
    assert changed[helper]["sha256"] != baseline[helper]["sha256"]
    server.write_text(original.replace("await request.post()", "request.headers"))
    assert python_definitions(tmp_path, entries)[1][route]["sha256"] != before["sha256"]
    server.write_text(original.replace("routes.post", "routes.get"))
    assert route not in python_definitions(tmp_path, entries)[1]


def test_media_diagnosis_distinguishes_the_file_handler_from_its_api_alias(
    tmp_path: Path,
) -> None:
    source = tmp_path / "server.py"
    original = (
        "class PromptServer:\n"
        "    def __init__(self):\n"
        '        @routes.get("/view")\n'
        "        async def media(request): return request.query\n"
        "    def add_routes(self): return self.routes\n"
    )
    source.write_text(original)
    entries = {
        "browser.ts": ["host file view route /api/view"],
        "middleware.py": ["host media handler route /view"],
    }
    before = python_definitions(tmp_path, entries)[1]
    assert before["GET /view"]["sugarSources"] == ["browser.ts", "middleware.py"]
    assert before["GET /view"]["line"] == 3
    alias = "server.PromptServer.add_routes"
    assert before[alias]["sugarSources"] == ["browser.ts"]
    source.write_text(original.replace("return self.routes", "return None"))
    after = python_definitions(tmp_path, entries)[1]
    assert after[alias]["sha256"] != before[alias]["sha256"]
    assert after["GET /view"] == before["GET /view"]
    source.write_text(original.replace("@routes.get", "@routes.post"))
    assert "GET /view" not in python_definitions(tmp_path, entries)[1]


def test_node_schema_factory_is_fingerprinted_at_each_upstream_implementation(
    tmp_path: Path,
) -> None:
    """Locate the native marker and implementation and retain consumer identity when Comfy moves one."""
    directory = tmp_path / "comfy_api"
    directory.mkdir()
    base = directory / "internal.py"
    implementation = directory / "io.py"
    base.write_text(
        "class Internal:\n    def GET_NODE_INFO_V1(cls): raise RuntimeError\n"
    )
    implementation.write_text(
        "class Node:\n    def GET_NODE_INFO_V1(cls): return {'output': ['IMAGE']}\n"
    )
    entries = {
        "node_schema.py": ["host node schema GET_NODE_INFO_V1"],
        "ui.ts": ["DOM probe button"],
    }
    signatures, facts = python_definitions(tmp_path, entries)
    key = "comfy_api.io.Node.GET_NODE_INFO_V1"
    marker = "comfy_api.internal.Internal.GET_NODE_INFO_V1"
    assert signatures[key] == signatures[marker] == "cls"
    assert (
        facts[key]["sugarSources"]
        == facts[marker]["sugarSources"]
        == ["node_schema.py"]
    )
    assert (facts[key]["file"], facts[key]["line"]) == ("comfy_api/io.py", 2)
    implementation.write_text(implementation.read_text().replace("IMAGE", "MASK"))
    assert (
        python_definitions(tmp_path, entries)[1][key]["sha256"] != facts[key]["sha256"]
    )
    implementation.rename(directory / "modern.py")
    _, moved = python_definitions(tmp_path, entries)
    assert (
        key not in moved
        and moved["comfy_api.modern.Node.GET_NODE_INFO_V1"]["file"]
        == "comfy_api/modern.py"
    )


def test_socket_field_evidence_points_to_native_input_and_output_readers() -> None:
    """Locate source lines for each port while keeping common field names out of the change anchors."""
    owner = "frontend/comfyui/ui/graph/ComfySocketLinks.ts"
    consumers, anchors = frontend_consumers(
        {owner: ["host socket link field link", "host socket link field links"]}
    )
    assert consumers == {
        symbol: {owner}
        for symbol in ("link", "links", "getInputLink", "getOutputNodes")
    }
    assert anchors == {"getInputLink", "getOutputNodes"}


def test_native_provider_implementation_detects_a_new_mesh_return_without_a_signature_change(
    tmp_path: Path,
) -> None:
    """Tie the exact changed return to the pack protocol while ignoring same-name methods on other classes."""
    core = tmp_path / "comfy_extras"
    core.mkdir()
    mesh = core / "nodes_save_3d.py"
    mesh.write_text(
        "def get_mesh_batch_item(mesh, index):\n    return mesh.vertices, mesh.faces, None, None\n"
    )
    (tmp_path / "nodes.py").write_text(
        "class LoadImage:\n    def load_image(self, image): return image\nclass Other:\n    def load_image(self, image): return image\n"
    )
    entries = {
        "mesh.py": ["host protocol _MeshWriter.get_mesh_batch_item(self, mesh, index)"],
        "preview.py": ["host protocol _ImageLoader.load_image(self, image)"],
    }
    original, before = python_definitions(tmp_path, entries)
    mesh.write_text(mesh.read_text().replace("None, None", "None, None, mesh.normals"))
    current, after = python_definitions(tmp_path, entries)
    key = "comfy_extras.nodes_save_3d.get_mesh_batch_item"
    assert original[key] == current[key]
    assert before[key]["sha256"] != after[key]["sha256"]
    assert after[key]["sugarSources"] == ["mesh.py"]
    assert after["nodes.LoadImage.load_image"]["sugarSources"] == ["preview.py"]
    assert "nodes.Other.load_image" not in after


def test_mesh_return_location_identifies_the_executed_branch_and_releases_its_monitor() -> (
    None
):
    def native(mesh: str, index: int) -> tuple[str, int]:
        if mesh == "padded":
            return mesh, index
        if mesh == "rejected":
            raise ValueError("invalid mesh")
        return mesh.upper(), index

    before = [sys.monitoring.get_tool(slot) for slot in range(6)]
    lines, first = inspect.getsourcelines(native)
    for mesh, label, expression in [
        ("padded", "padded", "return mesh, index"),
        ("plain", "PLAIN", "return mesh.upper(), index"),
    ]:
        value, location = observe_batch_return(native, mesh)
        assert value == (label, 0)
        assert location == first + next(
            i for i, line in enumerate(lines) if line.strip() == expression
        )
    with pytest.raises(ValueError, match="invalid mesh"):
        observe_batch_return(native, "rejected")
    assert [sys.monitoring.get_tool(slot) for slot in range(6)] == before


def test_job_route_methods_and_consumer_addresses_have_independent_fingerprints(
    tmp_path: Path,
) -> None:
    """A changed bulk cancellation cannot implicate detail reads or the oppositely directed route."""
    routes = tmp_path / "server.py"
    original = """class PromptServer:
    def mount(self, routes):
        @routes.get("/api/jobs")
        async def jobs(request): return []
        @routes.get("/api/jobs/{job_id}")
        async def job(request): return {"id": request}
        @routes.post("/api/jobs/{job_id}/cancel")
        async def cancel(request): return 200
        @routes.post("/api/jobs/cancel")
        async def cancel_many(request): return 201
        @routes.get("/api/jobs/cancel")
        async def unrelated(request): return 1
"""
    routes.write_text(original)
    entries = {"queue/routes.ts": ["host job route /jobs"]}
    _, before = python_definitions(tmp_path, entries)
    keys = {key for key in before if "/api/jobs" in key}
    assert keys == {
        "GET /api/jobs",
        "GET /api/jobs/{job_id}",
        "POST /api/jobs/{job_id}/cancel",
        "POST /api/jobs/cancel",
    }
    assert all(before[key]["sugarSources"] == ["queue/routes.ts"] for key in keys)
    routes.write_text(
        original.replace("return 201", "return 204").replace("return 1\n", "return 3\n")
    )
    _, after = python_definitions(tmp_path, entries)
    assert [key for key in keys if before[key]["sha256"] != after[key]["sha256"]] == [
        "POST /api/jobs/cancel"
    ]
    assert after["POST /api/jobs/cancel"]["line"] == 9


def test_native_request_paths_resolve_consumed_verbs_templates_and_query_strings(
    tmp_path: Path,
) -> None:
    """An API added in a helper module gets a repair location without extending a route allowlist."""
    folder = tmp_path / "app"
    folder.mkdir()
    (folder / "recent.py").write_text(
        '@routes.get("/fresh/{entry}")\nasync def detail(request): return 2\n'
        '@routes.post("/fresh/{entry}")\nasync def write(request): return 3\n'
        '@routes.get("/unconsumed")\nasync def other(request): return 4\n'
    )
    (tmp_path / "server.py").write_text(
        '@routes.delete("/api/fresh/{entry}")\nasync def remove(request): return 5\n'
    )
    _, records = python_definitions(
        tmp_path,
        {
            "reader.ts": ["native request path GET /fresh/{}?mode=full"],
            "cleanup.ts": ["native request path DELETE /fresh/{}"],
        },
    )
    assert set(records) == {"GET /fresh/{entry}", "DELETE /api/fresh/{entry}"}
    assert records["GET /fresh/{entry}"]["sugarSources"] == ["reader.ts"]
    assert records["GET /fresh/{entry}"]["file"] == "app/recent.py"
    assert records["DELETE /api/fresh/{entry}"]["sugarSources"] == ["cleanup.ts"]


def test_route_fingerprints_locate_changes_in_a_delegated_response_codec(
    tmp_path: Path,
) -> None:
    """Preserve the source of a response drift even when the decorated handler never changes."""
    (tmp_path / "server.py").write_text(
        "from receipts import encode as render\n"
        "def mount(routes):\n"
        "    def send(request): return render(request)\n"
        '    @routes.get("/api/fresh/{id}")\n'
        "    def handle(request): return send(request)\n"
    )
    provider = tmp_path / "receipts.py"
    provider.write_text('def encode(value): return {"received": value}\n')
    entries = {"consumer.ts": ["native request path GET /fresh/{}"]}
    _, before = python_definitions(tmp_path, entries)
    provider.write_text('def encode(value): return {"changed": value}\n')
    _, after = python_definitions(tmp_path, entries)
    changed = [key for key in before if before[key]["sha256"] != after[key]["sha256"]]
    assert changed == ["GET /api/fresh/{id} -> receipts.py::encode"]
    assert after[changed[0]]["line"] == 1
    assert after[changed[0]]["sugarSources"] == ["consumer.ts"]
    assert "GET /api/fresh/{id} -> server.py::mount.send" in before


def test_failed_renderer_replay_distinguishes_unvisited_shipped_code_and_removed_names(
    tmp_path: Path,
) -> None:
    """Original source maps cannot supply a marker that the browser does not receive."""
    from tools.compatibility.renderer_discovery import record_renderer_sources

    frontend = tmp_path / "frontend"
    assets = frontend / "assets"
    assets.mkdir(parents=True)
    (assets / "visited.js").write_text("const node='LGraphNode'")
    (assets / "lazy.js").write_text("function extractVueNodeData() {}")
    (assets / "main.js.map").write_text("requestSlotLayoutSyncForAllNodes")
    output = tmp_path / "report"
    receipt = (
        output
        / "artifacts"
        / "test"
        / "attachments"
        / "native-module-discovery-copy.json"
    )
    receipt.parent.mkdir(parents=True)
    seen = {
        "LGraphNode": ["/assets/visited.js?v=1"],
        "extractVueNodeData": [],
        "requestSlotLayoutSyncForAllNodes": [],
    }
    receipt.write_text(
        json.dumps(
            {
                "replay": {
                    "outcome": "budget reached",
                    "componentExports": {},
                    "modules": ["/assets/visited.js?v=1"],
                    "locations": seen,
                }
            }
        )
    )
    record_renderer_sources(output, Path("unneeded-python"), frontend)
    observed = json.loads(receipt.read_bytes())
    assert observed["replay"]["locations"] == seen
    report = json.loads((output / "renderer-module-review.json").read_bytes())
    assert report[receipt.relative_to(output).as_posix()] == {
        "outcome": "budget reached",
        "componentExports": {},
        "visitedCount": 1,
        "javascriptFiles": 2,
        "markers": {
            "LGraphNode": {"shipped": ["/assets/visited.js"], "outsideTraversal": []},
            "extractVueNodeData": {
                "shipped": ["/assets/lazy.js"],
                "outsideTraversal": ["/assets/lazy.js"],
            },
            "requestSlotLayoutSyncForAllNodes": {"shipped": [], "outsideTraversal": []},
        },
    }


def test_mounted_graph_controls_report_the_native_template_and_line(
    tmp_path: Path,
) -> None:
    from tools.compatibility.upstream import source_symbols

    terms = set().union(
        *(
            frontend_names(name)
            for name in (
                "host control landmark queue-overlay-toggle",
                "host control landmark value-control",
                "host graph container landmark p-splitterpanel",
            )
        )
    )
    assert terms == {"queue-overlay-toggle", "value-control", "p-splitterpanel"}
    markup = '<main class="p-splitterpanel">\n<button data-testid="queue-overlay-toggle"/>\n<input data-testid="value-control"/>\n<button data-testid="queue-overlay-toggle-new"/>'
    (tmp_path / "graph.js.map").write_text(
        json.dumps({"sources": ["ComfyActionbar.vue"], "sourcesContent": [markup]})
    )
    _, sites = source_symbols(tmp_path, terms, terms)
    assert sites["ComfyActionbar.vue"]["lines"] == {
        "p-splitterpanel": [1],
        "queue-overlay-toggle": [2],
        "value-control": [3],
    }


def test_node_attachment_tracks_the_node_slot_and_graph_writes_only(
    tmp_path: Path,
) -> None:
    """Distinguish attachment ownership from arbitrary reads of node.graph in UI sources."""
    owner = "LGraphNode.graph"
    (tmp_path / "bundle.js.map").write_text(
        json.dumps(
            {
                "sources": ["LGraphNode.ts", "LGraph.ts", "Toolbar.ts"],
                "sourcesContent": [
                    "class LGraphNode {\n  graph: LGraph | null = null\n  set graph(next) {}\n}",
                    "if (node.graph === this) return\nnode.graph = this\nnode.graph = null",
                    "const displayed = node.graph",
                ],
            }
        )
    )
    paths, definitions = source_symbols(tmp_path, {owner}, {owner})
    assert paths[owner] == ["LGraph.ts", "LGraphNode.ts"]
    assert definitions["LGraphNode.ts"]["lines"][owner] == [2, 3]
    assert definitions["LGraph.ts"]["lines"][owner] == [2, 3]


def test_node_callback_and_document_scope_owners_locate_the_installed_dispatch_sources() -> (
    None
):
    """Include native event adjustment and dispatch alongside the graph and callback locations."""
    drop = "host node drop callback onDragDrop"
    connection = "host node connection observer onConnectionsChange"
    scope = "host application graph fallback graph"
    canvas = "host application canvas record canvas"
    consumers, anchors = frontend_consumers(
        {
            "frontend/example.ts": [
                drop,
                connection,
                scope,
                canvas,
                "host checked application graph graph",
                "host palette class light-theme",
                "host palette class dark-theme",
                "host canvas event coordinate canvasX",
            ]
        }
    )
    assert {
        "onDragDrop",
        "addDropHandler",
        "adjustMouseEvent",
        "processWidgetClick",
        "canvasX",
        "canvasY",
        "disconnectInput",
        "onConnectionsChange",
        "rootGraph",
        "openSubgraph",
        "setGraph",
        "canvasEl",
        "light-theme",
        "dark-theme",
    } <= anchors
    assert all(consumers[name] == {"frontend/example.ts"} for name in anchors)


def test_export_metadata_diagnosis_locates_the_changed_native_field(
    tmp_path: Path,
) -> None:
    """Link each export field to its own legacy object_info statement and actual reader."""
    source = tmp_path / "server.py"
    body = """def install(routes):
    def node_info(name):
        cls = nodes.NODE_CLASS_MAPPINGS[name]
        info = {'other': unrelated.CATEGORY}
        info['category'] = 'sd'
        if hasattr(cls, 'CATEGORY'):
            info['category'] = cls.CATEGORY
        info['api_node'] = cls.API_NODE if hasattr(cls, 'API_NODE') else False
        return info
    @routes.get('/object_info/{node_class}')
    def info(request):
        return node_info(request)
"""
    source.write_text(body)
    entries = {
        "export.py": ["legacy export schema member CATEGORY"],
        "api.py": ["legacy export schema member API_NODE"],
    }
    _, before = python_definitions(tmp_path, entries)
    prefix = "GET /object_info/{node_class} -> server.py::install.node_info."
    assert before[prefix + "CATEGORY"]["lines"] == [5, 6]
    assert before[prefix + "CATEGORY"]["sugarSources"] == ["export.py"]
    assert before[prefix + "API_NODE"]["sugarSources"] == ["api.py"]
    source.write_text(body.replace("'sd'", "'other'"))
    _, after = python_definitions(tmp_path, entries)
    assert before[prefix + "CATEGORY"]["sha256"] != after[prefix + "CATEGORY"]["sha256"]
    assert before[prefix + "API_NODE"] == after[prefix + "API_NODE"]


def test_modal_viewport_repair_symbols_point_to_their_owning_adapters() -> None:
    owners, anchors = frontend_consumers(
        {
            "canvas.ts": ["host active viewport singleton active_canvas"],
            "transform.ts": [
                "host viewport zoom zoom_speed",
                "host viewport zoom changeScale",
            ],
        }
    )
    assert owners == {
        "active_canvas": {"canvas.ts"},
        "zoom_speed": {"transform.ts"},
        "changeScale": {"transform.ts"},
    }
    assert anchors == set(owners)


def test_group_fields_locate_native_group_implementations_in_each_source_map(
    tmp_path: Path,
) -> None:
    """Ignore namesakes on nodes and identify historical vector storage and mutation views."""
    owner = "frontend/comfyui/ui/graph/ComfyGroupTitle.ts"
    bounds = "frontend/comfyui/ui/graph/Bounds.ts"
    fields = ["pos", "size", "_bounding"]
    terms, anchors = frontend_consumers(
        {
            owner: ["host group title field title"],
            bounds: [f"typed host member ComfyGroup.{field}" for field in fields],
        }
    )
    symbol = "LGraphGroup.title"
    assert terms[symbol] == {owner}
    assert anchors == {symbol, *(f"LGraphGroup.{field}" for field in fields)}
    (tmp_path / "groups.js.map").write_text(
        json.dumps(
            {
                "sources": ["LGraphGroup.ts", "LGraphNode.ts", "Dialog.vue"],
                "sourcesContent": [
                    "class LGraphGroup {\n get title() { return this._title }\n serialize() { return { title: this.title } }\n"
                    " _pos: Point = this._bounding.pos\n readonly _size: Size = createMutationView(bounds.size)\n"
                    " readonly _bounding = createMutationView(bounds)\n get pos() {}\n set size(value) {}\n}",
                    "this.title = name",
                    "this.title = label",
                ],
            }
        )
    )
    paths, definitions = source_symbols(tmp_path, set(terms), anchors)
    assert all(paths[key] == ["LGraphGroup.ts"] for key in anchors)
    assert definitions["LGraphGroup.ts"]["lines"] == {
        symbol: [2, 3],
        "LGraphGroup.pos": [4, 7],
        "LGraphGroup.size": [5, 8],
        "LGraphGroup._bounding": [6],
    }


def test_socket_type_reports_native_rendering_and_serialization_lines(
    tmp_path: Path,
) -> None:
    owner = "frontend/comfyui/ui/graph/ComfySocketType.ts"
    symbol = "NodeSlot.type"
    terms, anchors = frontend_consumers({owner: ["host socket data type type"]})
    assert terms == {symbol: {owner}}
    assert anchors == {symbol}
    slot = "../../src/lib/litegraph/src/node/NodeSlot.ts"
    (tmp_path / "socket.js.map").write_text(
        json.dumps(
            {
                "sources": [slot, "../../src/other/node/NodeSlot.ts"],
                "sourcesContent": [
                    "const lookup = this.type\nconst label = this.typeLabel\nreturn { type: this.type }",
                    "const lookup = this.type",
                ],
            }
        )
    )
    paths, definitions = source_symbols(tmp_path, set(terms), anchors)
    assert paths == {symbol: [slot]}
    assert definitions[slot]["lines"] == {symbol: [1, 3]}


def test_renamed_output_routes_definition_and_socket_fields_to_separate_native_sources(
    tmp_path: Path,
) -> None:
    terms, anchors = frontend_consumers(
        {
            "definition.ts": [
                "host subgraph port field name",
                "host subgraph port field type",
            ],
            "socket.ts": [
                "host socket display label name",
                "host socket display label label",
            ],
        }
    )
    node = "../../src/lib/litegraph/src/node/NodeSlot.ts"
    subgraph = "../../src/lib/litegraph/src/subgraph/SubgraphSlotBase.ts"
    (tmp_path / "port.js.map").write_text(
        json.dumps(
            {
                "sources": [node, subgraph, "unrelated.ts"],
                "sourcesContent": [
                    "this.label || this.name",
                    "super(slot.name, slot.type)\nthis.type = slot.type",
                    "this.name",
                ],
            }
        )
    )
    paths, definitions = source_symbols(tmp_path, set(terms), anchors)
    assert paths == {
        "NodeSlot.name": [node],
        "NodeSlot.label": [node],
        "SubgraphSlot.name": [subgraph],
        "SubgraphSlot.type": [subgraph],
    }
    assert definitions[subgraph]["lines"] == {
        "SubgraphSlot.name": [1],
        "SubgraphSlot.type": [1, 2],
    }


def test_widget_repair_sources_identify_only_the_installed_field_implementations(
    tmp_path: Path,
) -> None:
    terms, anchors = frontend_consumers(
        {
            "widget.ts": [
                "host Vue field widget prop widget",
                "host widget option record options",
                "host widget current text value",
            ]
        }
    )
    base = "../../src/lib/litegraph/src/widgets/BaseWidget.ts"
    component = "../../src/renderer/extensions/vueNodes/widgets/components/"
    number = component + "WidgetInputNumber.vue"
    choice = component + "WidgetSelectDefault.vue"
    (tmp_path / "widget.js.map").write_text(
        json.dumps(
            {
                "sources": [base, number, choice, "unrelated.ts"],
                "sourcesContent": [
                    "this.options = widget.options\nconst oldValue = this.value\n * widget.options = widget.options || {}",
                    "switch (props.widget.type) {",
                    "() => widget.options as SelectWidgetOptions",
                    "this.options = widget.options; props.widget; this.value",
                ],
            }
        )
    )
    paths, definitions = source_symbols(tmp_path, set(terms), anchors)
    assert paths == {
        "BaseWidget.value": [base],
        "BaseWidget.options": [base],
        "WidgetSelectDefault.options": [choice],
        "WidgetInputNumber.widget": [number],
    }
    assert definitions[base]["lines"] == {
        "BaseWidget.options": [1],
        "BaseWidget.value": [2],
    }


def test_mounted_vue_fields_link_to_the_installed_runtime_and_native_card_prop(
    tmp_path: Path,
) -> None:
    runtime = "node_modules/@vue/runtime-core/dist/runtime-core.esm-bundler.js"
    card = "../../src/renderer/extensions/vueNodes/components/LGraphNode.vue"
    fields = [
        "host Vue mounted VNode component",
        "host Vue mounted props props",
        "host Vue field observer proxy",
        "host Vue field observer $watch",
        "host Vue field emitter emit",
        "host Vue card data nodeData",
    ]
    terms, anchors = frontend_consumers({"binding.ts": fields})
    source = "initialVNode.component = instance\ninstance.props = props\ninstance.proxy = new Proxy(ctx, handlers)\n$watch: (i) => instanceWatch.bind(i)\ninstance.emit = emit.bind(null, instance)"
    (tmp_path / "vue.js.map").write_text(
        json.dumps(
            {
                "sources": [runtime, card, "unrelated.vue"],
                "sourcesContent": [
                    source,
                    "  nodeData: VueNodeData",
                    source + "\n  nodeData: string\n VueRuntime.proxy",
                ],
            }
        )
    )
    paths, definitions = source_symbols(tmp_path, set(terms), anchors)
    expected = {
        f"VueRuntime.{field}": [idx]
        for idx, field in enumerate(
            ("component", "props", "proxy", "$watch", "emit"), 1
        )
    }
    assert definitions[runtime]["lines"] == expected
    assert paths == {
        **dict.fromkeys(expected, [runtime]),
        "LGraphNodeVue.nodeData": [card],
    }


def test_disclosure_sources_cover_an_own_field_and_prototype_getter(
    tmp_path: Path,
) -> None:
    terms, anchors = frontend_consumers(
        {
            "visibility.ts": [
                "host node advanced state showAdvanced",
                "host node visibility predicate isWidgetVisible",
                "host widget visibility predicate isVisible",
            ]
        }
    )
    node = "../../src/lib/litegraph/src/LGraphNode.ts"
    widget = "../../src/scripts/domWidget.ts"
    for shape in ["showAdvanced?: boolean", "get showAdvanced(): boolean {"]:
        (tmp_path / "visibility.js.map").write_text(
            json.dumps(
                {
                    "sources": [node, widget, "elsewhere/domWidget.ts"],
                    "sourcesContent": [
                        shape + "\n  isWidgetVisible(widget) {",
                        "isVisible(): boolean {",
                        "isVisible(): boolean {",
                    ],
                }
            )
        )
        paths, definitions = source_symbols(tmp_path, set(terms), anchors)
        assert paths == {
            "LGraphNode.showAdvanced": [node],
            "LGraphNode.isWidgetVisible": [node],
            "DOMWidget.isVisible": [widget],
        }
        assert definitions[node]["lines"] == {
            "LGraphNode.showAdvanced": [1],
            "LGraphNode.isWidgetVisible": [2],
        }
