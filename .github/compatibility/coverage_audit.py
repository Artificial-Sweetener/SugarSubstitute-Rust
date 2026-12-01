"""Build the planning ledger from retained compatibility receipts and the pinned frontend source."""

import argparse
from collections import Counter, defaultdict
from functools import lru_cache
import hashlib
import io
import json
from pathlib import Path
import re
import subprocess
import zipfile

from contract_cases import contract_for_case, load_contracts
from execution_paths import execution_samples
from provider_traces import reconcile_providers

SUGAR = Path(__file__).resolve().parents[2] / "Sugar"
SUPPORT = SUGAR / "tests/comfy_contract/support"
RECEIVERS = {
    "ComfyApplication": "app",
    "ComfyApp": "app",
    "ComfyHostApi": "api",
    "ComfyGraph": "graph",
    "ComfyCanvas": "canvas",
    "ComfyGroup": "group",
    "ComfyWidget": "widget",
    "ComfyNode": "node",
    "ComfyLink": "link",
    "LiteGraphHost": "litegraph",
    "ComfyInput": "input",
    "ComfyOutput": "output",
}
NATIVE = "Comfy interface"
LOCAL = "SugarCubes implementation or protocol"
OTHER = "Browser, library, OS or editor interface"
MARKUP = "Selector also occurs in pinned Comfy frontend markup"
MIXED = "Provider lead requiring receiver or scope trace"


def read(path):
    return json.loads(path.read_bytes())


@lru_cache(None)
def lines(path):
    return (SUGAR / path).read_text(encoding="utf-8").splitlines()


def frontend_landmarks(checkout, tag):
    """Index markup produced by the pinned frontend. Ignore tests, comments and style selectors."""
    archive = subprocess.check_output(
        ["git", "-C", checkout, "archive", "--format=zip", tag, "src"]
    )
    result = {}
    members = {}
    classes = {"LGraphCanvas": "canvas", "LGraph": "graph", "LGraphNode": "node"}
    with zipfile.ZipFile(io.BytesIO(archive)) as files:
        for file in files.namelist():
            if (
                file.startswith("src/lib/litegraph/src/")
                and Path(file).stem in classes
                and file.endswith(".ts")
            ):
                host = classes[Path(file).stem]
                for number, line in enumerate(
                    files.read(file).decode().splitlines(), 1
                ):
                    if line.lstrip().startswith(("//", "*", "/*")):
                        continue
                    mentions = re.findall(r"\bthis\.([a-zA-Z_]\w*)", line)
                    declaration = re.match(
                        r"^  (?:(?:override|public|protected|abstract|private|readonly|declare|get|set|async) )*([a-zA-Z_]\w*)[?]?(?::|\(| = )",
                        line,
                    )
                    if declaration:
                        mentions.append(declaration[1])
                    for name in mentions:
                        members.setdefault(host + "." + name, f"{tag}:{file}:{number}")
            if not file.endswith(".vue") or "/__tests__/" in file:
                continue
            template = False
            for number, line in enumerate(files.read(file).decode().splitlines(), 1):
                if line.strip() == "<template>":
                    template = True
                if not template or line.strip().startswith("<!--"):
                    continue
                for attr, value in re.findall(
                    r'(?<![:\w-])(data-testid|class|id)="([^"]+)"', line
                ):
                    for token in value.split() if attr == "class" else [value]:
                        key = {"class": ".", "id": "#", "data-testid": "testid:"}[
                            attr
                        ] + token
                        result.setdefault(key, f"{tag}:{file}:{number}")
                if line == "</template>":
                    template = False
    return result, members


def feature(path, areas):
    if (
        "/queue/" in path
        or "Queue" in path
        or "queue" in areas
        or "execution" in areas
        or "output_saving" in areas
    ):
        return "Queue, execution and saved artifacts"
    if any(
        a in areas
        for a in (
            "input_canvas",
            "output_canvas",
            "prompt_editor",
            "masonry_search",
            "relations",
        )
    ):
        return "Projected editing, inputs and remounts"
    if any(
        a in areas
        for a in ("cube", "graph", "authoring", "workflow", "import", "canvas_editing")
    ):
        return "Graph lifecycle, serialization and recovery"
    if any(a in areas for a in ("gimp", "photoshop", "editor_integrations")):
        return "Editor bridge and external peers"
    if any(
        a in areas for a in ("model_library", "library", "runtime", "backend_api")
    ) or path.endswith(".py"):
        return "Registration, Python services and storage"
    return "Frame, renderer and settings"


def provider(site, scope, native, markup, members, routes):
    path, kind, expr = (site[k] for k in ("path", "kind", "assumption"))
    file = Path(path).name
    decl = site["member_declaration"]
    if "__sugarcubes_" in expr:
        return (
            LOCAL,
            expr,
            "SugarCubes installs this marker on the graph; verify the wrapped graph method separately",
        )
    if kind == "host adapter member" and file == "ComfyInputAssociations.ts":
        return (
            LOCAL,
            expr,
            "ComfyInputAssociations #graph is a SugarCubes ComfyInputAssociationGraph. Trace that adapter's own reads.",
        )
    if kind == "dynamic member" and file == "page_load_report.ts":
        return (
            NATIVE,
            "app.extensions",
            "page_load_report reads the extension list from /scripts/app.js during setup",
        )
    if (
        kind == "host member"
        and file in {"FlavorCommands.ts", "FlavorService.ts"}
        and re.match(r"this(?:\.options)?\.graph\.", expr)
    ):
        return (
            LOCAL,
            "FlavorGraphProjection",
            "FlavorService.ts constructs FlavorGraphProjection and supplies it to FlavorCommands",
        )
    if (
        kind in {"DOM probe", "DOM lookup"}
        and file == "GimpThemeRuntime.ts"
        and "shadowRoot" in lines(path)[site["line"] - 1]
    ):
        return (
            LOCAL,
            "GimpThemeRuntime shadow control",
            "SugarCubes' custom element looks inside its own shadowRoot",
        )
    runtime_receivers = {
        "OverlayGraphHookLifecycle.ts",
        "OverlayDrawHookLifecycle.ts",
        "ProximityLinkRenderer.ts",
        "ComfyCanvasHistoryAdapter.ts",
        "CubeStructuralOperationGuard.ts",
        "GraphQuery.ts",
        "NativeSubgraphChangeObserver.ts",
    }
    key = expr.replace("?.", ".").removeprefix("options.")
    if file in runtime_receivers and kind == "host member" and key in members:
        return (
            NATIVE,
            key,
            "Native receiver supplied to this graph/canvas adapter; pinned frontend source "
            + members[key],
        )
    if path == "load_model_roots.py" or file in {
        "cube_output_events.py",
        "surface_value_policy.py",
    }:
        return (
            LOCAL,
            path,
            "SugarCubes versioned API, process-local event bus or Cube control schema at this call",
        )
    if file in {
        "comfy_spatial_probe.py",
        "spatial_probe_service.py",
    } and expr.startswith("self._execution"):
        return (
            LOCAL,
            path,
            "SugarCubes supplies the spatial execution port; inspect its actual queue adapter separately",
        )
    if file == "image_metadata.py":
        return (
            NATIVE,
            "comfy.cli_args.args",
            "managed_metadata_enabled reads the loaded comfy.cli_args module; preview_metadata_reader binds the same provider",
        )
    if file == "comfy_mask_loader.py" and kind in {
        "dynamic attribute",
        "computed Python attribute",
    }:
        return (
            NATIVE,
            "native mask execution result",
            "Registered mask loader FUNCTION and result/expand convention; the selected node implementation may be supplied by another pack",
        )
    if file == "comfy_node_capabilities.py" and "SUGARCUBES_IMAGE_SAVER" in expr:
        return (
            LOCAL,
            "SUGARCUBES_IMAGE_SAVER",
            "SugarCubes defines the opt-in protocol consumed from a registered node",
        )
    if file == "integration.py" and "add_on_prompt_handler" in expr:
        return (
            NATIVE,
            "PromptServer.add_on_prompt_handler",
            "install_output_saving resolves Comfy's server instance before installing the native prompt hook",
        )
    if file == "spatial_probe_registry.py" and "__module__" in expr:
        return (
            OTHER,
            "Python class.__module__",
            "Python class metadata used to identify a node provider",
        )
    if file == "artifact_metadata.py" and "custom_mimetype" in expr:
        return (
            OTHER,
            "Pillow image MIME metadata",
            "image_metadata probes the decoded image through Pillow",
        )
    if file == "host_registry.py" and expr == "registry.folder_names_and_paths.items":
        return (
            NATIVE,
            path,
            "The .items call iterates Comfy folder_paths.folder_names_and_paths",
        )
    if file == "model_output_preview.py" and kind == "dynamic attribute":
        return (
            MIXED,
            "Node-supplied mesh or encoded model",
            "Shape belongs to the producing node. Comfy's GLB writer is identifiable separately; see model-output-mesh",
        )
    if file == "ComfySettingsPages.ts" and expr in {"Comfy.", "LiteGraph."}:
        return (
            NATIVE,
            "native setting category",
            "ComfySettingsPages groups settings registered under these host names",
        )
    if kind == "typed host member":
        receiver, _, field = expr.partition(".")
        owner = RECEIVERS.get(receiver)
        if field in native.get(owner, {}) and native[owner][field] != "undefined":
            return (
                NATIVE,
                f"{owner}.{field}",
                f"typed receiver {receiver}; control native-members.json {owner}.{field} = {native[owner][field]}",
            )
        return (
            MIXED,
            expr,
            "Host type projection; verify receiver and optional form on the installed host",
        )
    if kind == "host member" and decl:
        module, number, _ = decl.rsplit(":", 2)
        if module.startswith("lib.") and module.endswith(".d.ts"):
            return OTHER, decl, "TypeScript resolved the member to " + decl
        if module == "frontend/comfyui/ui/types/graph.ts":
            text = "\n".join(lines(module)[: int(number)])
            interfaces = re.findall(r"^export interface (\w+)", text, re.M)
            owner = RECEIVERS.get(interfaces[-1]) if interfaces else None
            field = re.split(r"[?.]", expr)[-1]
            if field in native.get(owner, {}) and native[owner][field] != "undefined":
                return (
                    NATIVE,
                    f"{owner}.{field}",
                    f"{decl}; control native-members.json {owner}.{field} = {native[owner][field]}",
                )
        if (SUGAR / module).is_file():
            line = lines(module)[int(number) - 1].strip()
            if re.search(r"\)\s*(?::[^{;]+)?\{\s*$", line) and "=>" not in line:
                return LOCAL, decl, "Member implementation in SugarCubes: " + line
        return (
            MIXED,
            decl,
            "Receiver declaration at " + decl + "; follow its runtime supplier",
        )
    if kind == "CSS custom property":
        bundled = scope["bundled_theme_properties"].get(expr, [])
        if bundled:
            entry = bundled[0]
            return (
                OTHER,
                expr,
                f"Bundled style library {entry['module']} at {entry['asset']}:{entry['line']} ({entry['use']}); host cascade is a separate outcome",
            )
        line = lines(path)[site["line"] - 1].strip()
        if re.search(re.escape(expr) + r"\s*:", line):
            return (
                LOCAL,
                expr,
                "SugarCubes writes this style token at the cited source; trace its recipient separately",
            )
    if kind in (
        "DOM probe",
        "DOM lookup",
        "host selector or token",
        "scoped native DOM probe",
        "DOM selector declaration",
    ):
        selector = expr.replace('\\"', '"')
        keys = [
            "testid:" + v
            for v in re.findall(r"""data-testid=["']([^"']+)["']""", selector)
        ]
        keys += re.findall(r"[.#][\w-]+", selector)
        for key in keys:
            if key in markup:
                return (
                    MARKUP,
                    key,
                    "Native markup anchor at "
                    + markup[key]
                    + "; descendant geometry and lifecycle need their own assertion",
                )
        if kind in ("DOM lookup", "DOM probe") and re.fullmatch(
            r"""['"]?\.(?:sugarcubes-|sc-)[\w-]+['"]?""", expr
        ):
            return (
                LOCAL,
                expr.strip("'\u0022"),
                "SugarCubes-namespaced element; the containing mount is a separate dependency",
            )
    if kind == "extension request path":
        route = expr.partition(" ")[2].split("?")[0]
        if route in routes:
            return (
                LOCAL,
                route,
                "SugarCubes registers "
                + ", ".join(routes[route])
                + "; verify Comfy transport separately",
            )
    if kind == "host transport":
        if expr.startswith("fetchApi "):
            return (
                NATIVE,
                "api.fetchApi",
                "Native api.fetchApi transport; the addressed SugarCubes handler has a separate owner",
            )
        if file.endswith(".ts") and expr.split(" ")[-1] in {
            "execution_error",
            "execution_interrupted",
            "execution_start",
            "execution_success",
            "reconnected",
            "status",
        }:
            return (
                NATIVE,
                "api event " + expr.split()[-1],
                "Native event dispatcher and listener at the cited call site",
            )
    if kind in (
        "dynamic attribute",
        "computed Python attribute",
        "host protocol",
        "node schema member",
    ):
        if file in {"identity.py", "sdk.py", "plugin.py"} and path.startswith(
            "integrations/gimp/native/"
        ):
            return OTHER, path, "GIMP/GObject or Windows process API at the cited call"
        if file in {
            "contained_files.py",
            "artifact_files.py",
            "filesystem.py",
            "repository_network.py",
            "native_preview_tensor.py",
            "request_parsers.py",
        }:
            return OTHER, path, "OS, torch or HTTP request object at the cited call"
        if file in {
            "native_workflow_normalization.py",
            "workflow_analysis.py",
            "boundary_projection.py",
            "cube_load_service.py",
            "cube_revision_loader.py",
            "catalog_database.py",
            "prepared_input_values.py",
            "queue_lifecycle.py",
        }:
            return (
                LOCAL,
                path,
                "SugarCubes document, operation or lifecycle protocol at the cited call",
            )
        if file in {
            "media_directories.py",
            "queue_methods.py",
            "comfy_roots.py",
            "host_registry.py",
            "node_schema.py",
        }:
            return (
                NATIVE,
                path,
                "Comfy folder registry, prompt queue or node schema supplied to this boundary",
            )
        if file == "comfy_node_registry.py" and "'__file__'" in expr:
            return (
                OTHER,
                "module.__file__",
                "Python module origin used to distinguish the pack module from the upstream registry",
            )
    if kind == "module, endpoint or setting" and expr in {
        "/prompt",
        "/system_stats",
        "LiteGraph.createNode",
    }:
        return NATIVE, expr, "Native endpoint or graph factory called at the cited site"
    if kind == "dynamic member" and file in {
        "TauriPanelTransport.ts",
        "TauriInvocation.ts",
    }:
        return OTHER, path, "Desktop shell invocation path"
    return (
        MIXED,
        path + " - " + (site["intent"] or kind),
        "Inspect enclosing operation and supplying instance or DOM root",
    )


def specs(suite):
    yield from suite.get("specs", [])
    for child in suite.get("suites", []):
        yield from specs(child)


class RecordedExpectations:
    """Resolve stack coordinates against the exact sources bundled with each real run."""

    def __init__(self):
        self.sources = {}
        self.steps = []

    def capture(self, archive, source_cache, frame, step):
        file = frame["file"]
        if file not in source_cache:
            # Playwright keys the source entry by the SHA-1 of the original absolute path.
            key = hashlib.sha1(file.encode()).hexdigest()
            try:
                content = archive.read(f"src/{key}{Path(file).suffix}")
            except KeyError:
                source_cache[file] = None
            else:
                digest = hashlib.sha256(content).hexdigest()
                self.sources.setdefault(digest, content.decode("utf-8-sig"))
                source_cache[file] = digest
        self.steps.append((step, source_cache[file], frame.get("column")))

    def resolve(self):
        locations = {}
        if self.sources:
            locations = json.loads(
                subprocess.check_output(
                    [
                        "node",
                        str(Path(__file__).with_name("audit_assertions.mjs")),
                        "--trace-sources",
                    ],
                    cwd=SUGAR,
                    input=json.dumps(self.sources).encode(),
                )
            )
        for step, digest, column in self.steps:
            step["source_sha256"] = digest
            step["column"] = column
            step["expression"] = locations.get(digest, {}).get(
                f"{step['line']}:{column}"
            )


def trace_expectations(path, recorded=None):
    with zipfile.ZipFile(path) as archive:
        pending = {}
        source_cache = {}
        for line in archive.open("test.trace"):
            e = json.loads(line)
            if e["type"] == "before" and e.get("method") == "expect":
                stack = e.get("stack") or []
                if not stack:
                    continue
                frame = stack[0]
                file = frame["file"].replace("\\", "/").partition("/Sugar/")[2]
                if file:
                    pending[e["callId"]] = {
                        "file": file,
                        "line": frame["line"],
                        "parent_step": e.get("parentId"),
                        "scenario_calls": [
                            f"{Path(f['file']).name}:{f['line']}"
                            for f in stack
                            if f["file"].endswith(".live.ts")
                        ],
                        "assertion": e.get("title"),
                        "result": "started",
                    }
                    if recorded is not None:
                        recorded.capture(
                            archive, source_cache, frame, pending[e["callId"]]
                        )
            elif e["type"] == "after" and e["callId"] in pending:
                pending[e["callId"]]["result"] = (
                    "failed" if e.get("error") else "passed"
                )
    return list(pending.values())


def write_provider_worklist(observations, out):
    """Group remaining receiver questions by shared evidence needed for a decision."""
    groups = defaultdict(list)
    for site in observations:
        if site["provider_status"] not in {MIXED, MARKUP}:
            continue
        kind = site["kind"]
        if site["provider_status"] == MARKUP:
            group = "Compare the caller's DOM root with the pinned markup producer"
        elif kind in {
            "DOM lookup",
            "DOM probe",
            "host selector or token",
            "DOM selector declaration",
            "ARIA landmark",
            "scoped native DOM probe",
        }:
            group = "Trace the query root and the nearest element producer"
        elif kind in {
            "host member",
            "typed host member",
            "dynamic member",
            "host adapter member",
        } and not site["source"].endswith(".py"):
            group = "Trace receiver creation, injection and replacements"
        elif site["source"].endswith(".py"):
            group = "Identify the node, runtime or library supplying the Python value"
        else:
            group = "Inspect the bundle or CSS declaration and fallback"
        groups[group].append(site)
    text = [
        "# Outstanding provider decisions",
        "",
        "Two recognizers can report the same expression. The span count here uses source, line and start column. Each group calls for a different kind of evidence.",
        "",
        "| Investigation | Source observations | Distinct start locations | Files |",
        "| --- | ---: | ---: | ---: |",
    ]
    for group, sites in groups.items():
        starts = {(x["source"], x["line"], x["column"]) for x in sites}
        text.append(
            f"| {group} | {len(sites)} | {len(starts)} | {len({s[0] for s in starts})} |"
        )
    for group, sites in groups.items():
        text.extend(
            [
                "",
                "## " + group,
                "",
                "| Provider lead and first consumer | Observations | Other consumers in JSON |",
                "| --- | ---: | ---: |",
            ]
        )
        leads = defaultdict(list)
        for site in sites:
            leads[site["investigation_key"]].append(site)
        for key, items in sorted(
            leads.items(), key=lambda pair: (-len(pair[1]), pair[0])
        ):
            first = items[0]
            cell = key.replace("|", "\\|").replace("\n", " ")
            consumers = len({(i["source"], i["line"], i["column"]) for i in items})
            text.append(
                f"| {cell} Â· {first['source']}:{first['line']} | {len(items)} | {consumers - 1} |"
            )
    (out / "provider-worklist.md").write_text("\n".join(text) + "\n", encoding="utf8")


def planning_table(interfaces, cases, observations, out):
    policy = read(Path(__file__).with_name("planning-decisions.json"))
    decisions = policy["interfaces"]
    by_name = {row["interface"]: row for row in decisions}
    indirect = {
        row["name"] for row in interfaces if not row["explicit_scenario_matches"]
    }
    if set(by_name) != indirect or len(decisions) != len(by_name):
        raise ValueError(
            "Reconcile the planning decisions with the current fixture and scenario inventory"
        )
    blocks = defaultdict(list)
    for interface in interfaces:
        row = by_name.get(interface["name"])
        if not row:
            continue
        related = {n: s for n, s in cases.items() if s["contract"] == row["contract"]}
        if row["action"] != "external" and not related:
            raise ValueError(row)
        if row["action"] == "reuse":
            if not any(
                any(
                    a["line"] == row["assertion_line"]
                    for a in s["current_assertion_sites"]
                )
                for s in related.values()
            ):
                raise ValueError(f"Check the named assertion for {row['interface']}")
        interface["planning_decision"] = row
        scope = []
        for name, case in related.items():
            line = row.get("assertion_line", case["current_scenario_line"])
            label = f"{case['source']}:{line}"
            if label not in scope:
                scope.append(label)
        blocks[row["batch"]].append((row, interface, scope))
    text = [
        "# Planning decisions for interfaces without a named installed fixture",
        "",
        "Each row concerns the stated checkpoint. Reusing one installed assertion credits that outcome only. "
        "The detailed JSON retains every historical fixture and named candidate scenario. "
        "Current assertion locations and as-run receipt locations are recorded separately in scenario-receipts.json.",
        "",
    ]
    contract_ids = {s["contract"] for s in cases.values()}
    families = {
        key: family for family in policy["provider_families"] for key in family["keys"]
    }
    native_keys = {
        site["investigation_key"]
        for site in observations
        if site["provider_status"] == NATIVE
    }
    if native_keys != families.keys():
        raise ValueError(
            f"Reconcile native evidence families: {native_keys ^ families.keys()}"
        )
    for site in observations:
        if site["provider_status"] == NATIVE:
            family = families[site["investigation_key"]]
            site["outcome_family"] = family["family"]
            site["family_scenarios"] = family["contracts"]
    text.extend(
        [
            "## Native providers found in the pending source observations",
            "",
            "| Host interface family | Source observations | Existing installed scenarios | Decision |",
            "| --- | ---: | --- | --- |",
        ]
    )
    for family in policy["provider_families"]:
        if not set(family["contracts"]) <= contract_ids:
            raise ValueError(family)
        n = sum(s.get("outcome_family") == family["family"] for s in observations)
        text.append(
            f"| {family['family']} | {n} | {', '.join(family['contracts'])} | {family['decision']} |"
        )
    text.extend(
        [
            "",
            "## Registration and optional capabilities",
            "",
            "| Outcome | Producer entry points | Existing setup | Checkpoint |",
            "| --- | --- | --- | --- |",
        ]
    )
    for entry in policy["registration_and_optional_features"]:
        if entry["contract"] not in contract_ids:
            raise ValueError(entry)
        text.append(
            f"| {entry['outcome']} | {', '.join(entry['entries'])} | {entry['contract']} | {entry['checkpoint']} |"
        )
    text.append("")
    for batch, items in blocks.items():
        text.extend(
            [
                "## " + batch,
                "",
                "| Interface and owner | Decision | Checkpoint | Existing installed scenario or assertion |",
                "| --- | --- | --- | --- |",
            ]
        )
        for row, interface, scope in items:
            text.append(
                "| "
                + " | ".join(
                    [
                        interface["name"]
                        + " ÃƒÆ’Ã†â€™ÃƒÂ¢Ã¢â€šÂ¬Ã…Â¡ÃƒÆ’Ã¢â‚¬Å¡Ãƒâ€šÃ‚Â· "
                        + interface["owner"],
                        row["action"],
                        row["checkpoint"],
                        "<br>".join(scope) or "External editor fixture",
                    ]
                )
                + " |"
            )
        text.append("")
    (out / "interface-plan.md").write_text("\n".join(text), encoding="utf8")


def qualified_source_observations(base, checkout, pending, scope):
    """Read source fragments while the checkout still matches its qualification."""
    control = next(
        x for x in read(base / "matrix.json")["include"] if x["name"] == "control"
    )
    markup, members = frontend_landmarks(checkout, "v" + control["frontend"])
    native = read(SUPPORT / "reference-images/chromium/native-members.json")
    routes = defaultdict(list)
    for module, handlers in read(SUPPORT / "registered-route-handlers.json").items():
        for verb in handlers:
            routes[verb.split(" ", 1)[1]].append(module + " " + verb)
    observations = []
    for a in pending:
        category, key, evidence = provider(a, scope, native, markup, members, routes)
        observations.append(
            {
                "provider_status": category,
                "investigation_key": key,
                "evidence": evidence,
                "batch": feature(a["path"], a["area"]),
                "source": a["path"],
                "line": a["line"],
                "column": a["column"],
                "expression": a["assumption"],
                "kind": a["kind"],
                "intent": a["intent"],
                "consumer_source": lines(a["path"])[a["line"] - 1].strip(),
                "neighboring_contracts": a["contracts"],
            }
        )
    return observations


def attach_source_assertions(cases):
    """Read the assertion sites from the qualification checkout at collection time."""
    definitions = json.loads(
        subprocess.check_output(
            ["node", str(Path(__file__).with_name("audit_assertions.mjs"))], cwd=SUGAR
        )
    )
    for case in cases.values():
        candidates = [
            entry
            for entry in definitions
            if entry["file"] == case["source"] and entry["line"] == case["line"]
        ]
        if len(candidates) != 1:
            raise ValueError(
                f"Current source no longer matches receipt: {case['source']}:{case['line']}"
            )
        definition = candidates[0]
        case["current_assertion_sites"] = definition["assertions"]
        case["current_scenario_line"] = definition["line"]
        case["current_source_title"] = definition["title"]


def verify_observation_spans(observations, pending):
    """Require the exact original observations, including duplicate recognizers at one span."""
    measured = Counter(
        (x["source"], x["line"], x["column"], x["kind"], x["expression"])
        for x in observations
    )
    expected = Counter(
        (x["path"], x["line"], x["column"], x["kind"], x["assumption"]) for x in pending
    )
    if measured != expected or any("reviewed_outcome" in x for x in observations):
        raise ValueError(
            "Retained source evidence must match the original inventory before reconciliation"
        )


def focused_receipts(directories, recorded):
    """Index actual assertion events independently of the frozen qualification's source lines."""
    runs = []
    rules = load_contracts()
    for directory in directories:
        versions = read(directory / "versions.json")
        fingerprints = read(directory / "pack-source.json")
        for spec in specs(read(directory / "checks.json")):
            rule = contract_for_case(rules, spec["title"])
            if not rule:
                raise ValueError(f"Unmapped focused scenario {spec['title']}")
            for project in spec["tests"]:
                result = project["results"][-1]
                receipt = {
                    "directory": str(directory.resolve()),
                    "contract": rule["id"],
                    "scenario": spec["title"],
                    "source": "tests/comfy_contract/integration/"
                    + Path(spec["file"]).name,
                    "browser": project["projectName"],
                    "status": result["status"],
                    "core": versions["core"],
                    "frontend": versions["frontend"],
                    "override": versions.get("frontend_override_index_sha256"),
                    "product": fingerprints["product"],
                    "suite": fingerprints["suite"],
                }
                for attachment in result["attachments"]:
                    if attachment["name"] == "trace":
                        path = Path(attachment["path"])
                        trace = directory / "artifacts" / path.parent.name / path.name
                        receipt["trace"] = str(trace.relative_to(directory))
                        receipt["assertions"] = trace_expectations(trace, recorded)
                runs.append(receipt)
    return runs


def checkpoint_setup_evidence(outcomes, interfaces, ledger, cases, control_shards):
    """Locate reusable setups using actual control execution without granting assertion coverage."""
    proposals = [
        interface
        for interface in interfaces
        if interface.get("planning_decision", {}).get("action") in {"extend", "new"}
    ]
    owners = {interface["owner"] for interface in proposals}
    open_outcomes = {
        name: sorted(outcome["consumers"])
        for name, outcome in outcomes.items()
        if outcome.get("gap")
    }
    for sources in open_outcomes.values():
        owners.update(sources)
    fixtures = defaultdict(set)
    for site in ledger:
        if site["path"] in owners:
            fixtures[site["path"]].update(site.get("direct_local_test_imports", ()))
    executed = defaultdict(dict)
    for shard in control_shards:
        for (scenario, browser, runtime), sources in execution_samples(
            shard, owners
        ).items():
            if browser != "chromium":
                raise ValueError(f"Unexpected {browser} measurement in {shard.name}")
            receipt = cases[scenario]["runs"].get(browser + "/control")
            if not receipt or receipt["shard"] != shard.name:
                raise ValueError(
                    f"Unpaired control measurement: {scenario} in {shard.name}"
                )
            for source, calls_or_lines in sources.items():
                executed[source].setdefault(scenario, {})[runtime] = sorted(
                    calls_or_lines
                )
    return {
        "owners": {
            owner: {
                "local_tests_importing_owner": sorted(fixtures[owner]),
                "measured_control_setups": {
                    title: {
                        "contract": cases[title]["contract"],
                        "control_result": cases[title]["runs"]["chromium/control"][
                            "status"
                        ],
                        "executed": calls,
                    }
                    for title, calls in sorted(executed[owner].items())
                },
            }
            for owner in sorted(owners)
        },
        "open_outcomes": open_outcomes,
        "original_proposals": [
            {
                **interface["planning_decision"],
                "owner": interface["owner"],
                "open_outcomes_sharing_owner": [
                    name
                    for name, sources in open_outcomes.items()
                    if interface["owner"] in sources
                ],
            }
            for interface in proposals
        ],
    }


def run(base, checkout, out, retained=None, focused=()):
    inv = base / "inventory"
    ledger, scope, interfaces = (
        read(inv / (n + ".json"))
        for n in ("touch-points", "ownership-review", "host-interfaces")
    )
    keys = {
        (p, o["kind"], o["expression"], line)
        for o in scope["review"]
        for p, ls in o["sites"].items()
        for line in ls
    }
    pending = [
        a for a in ledger if (a["path"], a["kind"], a["assumption"], a["line"]) in keys
    ]
    assert len(pending) == scope["remaining_observations_for_review"]
    retained_cases = None
    if retained is None:
        observations = qualified_source_observations(base, checkout, pending, scope)
    else:
        if out.resolve() == retained.resolve():
            raise ValueError(
                "Write the reconciliation separately from the retained evidence"
            )
        observations = read(retained / "source-observations.json")
        verify_observation_spans(observations, pending)
        for site in observations:
            if (
                site["evidence"]
                == "Inspect enclosing operation and supplying instance or DOM root"
            ):
                site["investigation_key"] = (
                    site["source"] + " - " + (site["intent"] or site["kind"])
                )
        retained_cases = read(retained / "scenario-receipts.json")
    rules = load_contracts()
    cases = {}
    recorded_expectations = RecordedExpectations()
    for shard in sorted((base / "raw").glob("*-shard-*")):
        browser, host = shard.name.split("-shard-")[0].split("-", 1)
        for spec in specs(read(shard / "checks.json")):
            name = spec["title"]
            rule = contract_for_case(rules, name)
            if not rule:
                raise ValueError(f"Unmapped scenario {name}")
            file = "tests/comfy_contract/integration/" + Path(spec["file"]).name
            case = cases.setdefault(
                name,
                {
                    "contract": rule["id"],
                    "intent": rule["assumption"],
                    "owners": rule["owners"],
                    "source": file,
                    "line": spec["line"],
                    "runs": {},
                },
            )
            result = spec["tests"][0]["results"][-1]
            key = browser + "/" + host
            if key in case["runs"]:
                raise ValueError((name, key))
            receipt = {"status": result["status"], "shard": shard.name}
            for a in result["attachments"]:
                if a["name"] == "trace":
                    path = Path(a["path"])
                    if not path.is_file():
                        path = shard / "artifacts" / path.parent.name / path.name
                    receipt["reached_assertions"] = trace_expectations(
                        path, recorded_expectations
                    )
                    receipt["trace"] = str(path.relative_to(shard))
            case["runs"][key] = receipt
    if retained_cases is None:
        attach_source_assertions(cases)
    else:
        if cases.keys() != retained_cases.keys():
            raise ValueError("Scenario inventory differs from the retained audit")
        for name, case in cases.items():
            recorded = retained_cases[name]
            if any(case[key] != recorded[key] for key in ("source", "line", "runs")):
                raise ValueError(f"Qualification receipts changed for {name}")
            for key in (
                "current_assertion_sites",
                "current_scenario_line",
                "current_source_title",
            ):
                case[key] = recorded[key]
    for name, case in cases.items():
        if len(case["runs"]) != 2 * len(read(base / "matrix.json")["include"]):
            raise ValueError(name)
    for interface in interfaces:
        linked = set()
        for fixture in interface["fixtures"]:
            if ".live.ts::" not in fixture:
                continue
            path, title = fixture.split("::", 1)
            linked.update(
                n for n, s in cases.items() if s["source"] == path and title in n
            )
        interface["explicit_scenario_matches"] = sorted(linked)
    out.mkdir(parents=True, exist_ok=True)
    planning_table(interfaces, cases, observations, out)
    focused_runs = focused_receipts(focused, recorded_expectations)
    recorded_expectations.resolve()
    outcomes = reconcile_providers(
        read(Path(__file__).with_name("planning-decisions.json"))["reviewed_providers"],
        observations,
        cases,
        {MIXED, MARKUP},
        focused_runs,
    )
    write_provider_worklist(observations, out)
    chunks = {
        "source-observations": observations,
        "provider-outcomes": outcomes,
        "scenario-receipts": cases,
        "focused-receipts": focused_runs,
        "interface-evidence": interfaces,
        "checkpoint-setups": checkpoint_setup_evidence(
            outcomes,
            interfaces,
            ledger,
            cases,
            sorted((base / "raw").glob("chromium-control-shard-*")),
        ),
    }
    for name, body in chunks.items():
        (out / (name + ".json")).write_text(
            json.dumps(body, indent=2, ensure_ascii=False) + "\n", encoding="utf-8"
        )
    print("Source classifications", Counter(i["provider_status"] for i in observations))
    print(
        "Unresolved investigation keys",
        len(
            {
                i["investigation_key"]
                for i in observations
                if i["provider_status"] == MIXED
            }
        ),
    )
    print(
        "Named interface matches",
        sum(bool(i["explicit_scenario_matches"]) for i in interfaces),
        "of",
        len(interfaces),
    )
    print("Cases", len(cases), "receipts", sum(len(s["runs"]) for s in cases.values()))


if __name__ == "__main__":
    cli = argparse.ArgumentParser(description=__doc__)
    cli.add_argument("qualification", type=Path)
    cli.add_argument("frontend_checkout", type=Path)
    cli.add_argument("output", type=Path)
    cli.add_argument(
        "--focused",
        action="append",
        type=Path,
        default=[],
        help="Additional host run with Playwright receipts; repeat for each host or deliberate fault",
    )
    cli.add_argument(
        "--retained",
        type=Path,
        help="Original coverage audit captured with this qualification's production and test source",
    )
    args = cli.parse_args()
    run(
        args.qualification,
        args.frontend_checkout,
        args.output,
        args.retained,
        args.focused,
    )
