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
"""Serialization utilities for SugarCubes exporter."""

from __future__ import annotations

import hashlib
from dataclasses import dataclass
from typing import (
    Any,
    Callable,
    Dict,
    List,
    Mapping,
    MutableMapping,
    Optional,
    Sequence,
    Tuple,
)

from ..comfy.node_execution_mode import copy_authored_mode
from ..cube_model import (
    CubeIdentityError,
    derive_route_from_cube_id,
    migrate_legacy_payload,
    sanitize_authored_defaults_payload,
)
from ..cube_model.widget_values import canonicalize_subgraph_widget_values
from ..instrumentation import log_event
from .authored_value_validation import (
    validate_authored_values_against_definitions,
)
from .boundary_bindings import build_input_bindings, build_output_bindings
from .graph import CubeAnalysis, CubeData, Graph, GraphNode
from .identifiers import sanitize_identifier
from .layout_serializer import (
    WorkflowLayoutIndex,
    build_layout_payload,
    build_workflow_index,
    resolve_node_label,
)
from .node_inputs import backfill_missing_widget_inputs
from .ordering import natural_node_key
from .subgraph_serializer import build_subgraph_index, collect_subgraphs
from .subgraph_wrapper_definitions import collect_cube_definitions
from .value_validation import (
    validate_named_node_inputs,
    validate_subgraph_widget_values,
)

BindingResolver = Callable[[str], Mapping[str, Any]]
BINDING_SENTINEL = "@binding"


@dataclass
class ExportedCube:
    """Represent one serialized cube plus export-time warnings."""

    default_alias: str
    cube: Dict[str, Any]
    warnings: List[str]
    version_auto: bool = False


def serialize(
    analysis: CubeAnalysis,
    *,
    workflow: Optional[Mapping[str, Any]] = None,
    workflow_version: Optional[int] = None,
    definition_resolver: Optional[BindingResolver] = None,
    cube_ids: Optional[Sequence[str]] = None,
) -> List[ExportedCube]:
    """Serialize analyzed cubes into `.cube` payloads."""

    results: List[ExportedCube] = []
    allowed_ids = {cube_id for cube_id in cube_ids if cube_id} if cube_ids else None
    workflow_ctx = build_workflow_index(workflow) if workflow is not None else None
    subgraph_defs = build_subgraph_index(workflow) if workflow else {}
    for cube in sorted(analysis.cubes.values(), key=lambda data: data.name):
        if allowed_ids is not None and cube.cube_id not in allowed_ids:
            continue
        results.append(
            _serialize_cube(
                analysis,
                cube,
                definition_resolver,
                workflow_ctx,
                workflow_version,
                subgraph_defs,
            )
        )
    return results


def _serialize_cube(
    analysis: CubeAnalysis,
    cube: CubeData,
    resolver: Optional[BindingResolver],
    layout_ctx: Optional["WorkflowLayoutIndex"],
    workflow_version: Optional[int],
    subgraph_defs: Mapping[str, Mapping[str, Any]],
) -> ExportedCube:
    """Serialize one analyzed cube into the persisted payload shape."""

    graph = analysis.graph
    symbols = _symbolize_nodes(cube, graph)
    subgraphs, subgraph_warnings = collect_subgraphs(cube, graph, subgraph_defs)
    definitions, validation_definitions, definition_warnings = collect_cube_definitions(
        symbols, graph, resolver, subgraphs
    )
    subgraphs = canonicalize_subgraph_widget_values(subgraphs, validation_definitions)
    validate_subgraph_widget_values(subgraphs, validation_definitions)
    inputs, alias_lookup, input_warnings = build_input_bindings(
        cube, graph, symbols, definitions
    )
    outputs, output_alias_lookup, output_warnings = build_output_bindings(
        cube, graph, symbols, definitions
    )
    nodes = _build_node_payloads(
        cube,
        graph,
        symbols,
        alias_lookup,
        layout_ctx,
        definitions,
        validation_definitions,
    )
    description, metadata = _describe_cube(cube)
    metadata, version_auto, cube_id, version = _ensure_metadata_defaults(
        cube, graph, metadata
    )
    default_alias = _derive_serialized_default_alias(cube, cube_id)
    metadata = _persist_default_alias_metadata(metadata, default_alias)
    layout_payload, layout_warnings = build_layout_payload(
        cube,
        graph,
        symbols,
        alias_lookup,
        output_alias_lookup,
        layout_ctx,
        workflow_version,
        canonical_cube_id=cube_id,
        canonical_default_alias=default_alias,
        canonical_version=version,
    )

    legacy_payload: Dict[str, Any] = {
        "cube_id": cube_id,
        "version": version,
        "description": description,
        "nodes": nodes,
        "inputs": inputs,
    }
    if outputs:
        legacy_payload["outputs"] = outputs
    legacy_payload["definitions"] = definitions
    if metadata:
        legacy_payload["metadata"] = metadata
    if layout_payload:
        legacy_payload["layout"] = layout_payload
    if subgraphs:
        legacy_payload["subgraphs"] = subgraphs

    payload = migrate_legacy_payload(legacy_payload).to_dict()
    sanitize_authored_defaults_payload(
        payload,
        definitions=validation_definitions,
    )
    validate_authored_values_against_definitions(payload, validation_definitions)

    warnings = (
        input_warnings
        + output_warnings
        + definition_warnings
        + subgraph_warnings
        + layout_warnings
    )

    implementation_layout = payload.get("implementation", {}).get("layout", {})
    if implementation_layout:
        layout_summary = {
            "present": True,
            "node_entries": len(implementation_layout.get("nodes", {})),
            "marker_entries": len(implementation_layout.get("markers", {})),
            "groups": len(implementation_layout.get("groups", [])),
        }
    else:
        layout_summary = {
            "present": False,
            "node_entries": 0,
            "marker_entries": 0,
            "groups": 0,
        }

    log_event(
        "exporter.phase2",
        "serialize_cube",
        {
            "cube": cube.name,
            "node_count": len(nodes),
            "marker_counts": {
                "inputs": len(cube.inputs),
                "outputs": len(cube.outputs),
            },
            "layout": layout_summary,
            "metadata_present": bool(metadata),
            "warnings": warnings,
        },
    )
    return ExportedCube(
        default_alias=cube.name,
        cube=payload,
        warnings=warnings,
        version_auto=version_auto,
    )


def _symbolize_nodes(cube: CubeData, graph: Graph) -> Dict[str, str]:
    """Assign stable symbol names to each executable node in the cube."""

    symbols: Dict[str, str] = {}
    used: Dict[str, int] = {}
    for node_id in sorted(cube.subgraph_nodes, key=natural_node_key):
        base = _symbol_base(graph.nodes[node_id])
        symbols[node_id] = _dedupe(base, used)
    return symbols


def _build_node_payloads(
    cube: CubeData,
    graph: Graph,
    symbols: Mapping[str, str],
    alias_lookup: Mapping[str, str],
    layout_ctx: Optional["WorkflowLayoutIndex"],
    definitions: Mapping[str, Any],
    validation_definitions: Mapping[str, Any],
) -> Dict[str, Any]:
    """Build the serialized node map with binding-aware input remapping."""

    nodes: Dict[str, Any] = {}
    for node_id in sorted(cube.subgraph_nodes, key=natural_node_key):
        node = graph.nodes[node_id]
        payload_inputs: Dict[str, Any] = {}
        for key, value in node.inputs.items():
            payload_inputs[key] = _remap_value(value, symbols, alias_lookup)
        definition = validation_definitions.get(node.class_type)
        backfill_missing_widget_inputs(
            payload_inputs,
            node,
            layout_ctx.nodes.get(node_id) if layout_ctx else None,
            definition if isinstance(definition, Mapping) else None,
        )
        if isinstance(definition, Mapping):
            validate_named_node_inputs(
                node_id=node.id,
                class_type=node.class_type,
                inputs=payload_inputs,
                definition=definition,
            )
        node_payload: Dict[str, Any] = {
            "class_type": node.class_type,
            "label": resolve_node_label(
                symbols[node_id],
                layout_ctx.nodes.get(node_id) if layout_ctx else None,
                node,
            ),
            "inputs": payload_inputs,
            "original_id": node_id,
        }
        workflow_node = layout_ctx.nodes.get(node_id) if layout_ctx else None
        copy_authored_mode(workflow_node if workflow_node else node.data, node_payload)
        nodes[symbols[node_id]] = node_payload
    return nodes


def _describe_cube(cube: CubeData) -> Tuple[str, Dict[str, Any]]:
    """Return default authored metadata for a newly exported cube."""

    return f"Auto-converted cube for {cube.name.lower()}", {}


def _ensure_metadata_defaults(
    cube: CubeData, graph: Graph, metadata: Dict[str, Any]
) -> Tuple[Dict[str, Any], bool, str, str]:
    """Apply default cube id and version values while validating overrides."""

    cube_id = cube.cube_id.strip() if isinstance(cube.cube_id, str) else ""
    if not cube_id:
        slug = sanitize_identifier(cube.name).replace("_", "-")
        fingerprint = _cube_fingerprint(cube, graph)
        suffix = _short_hash(fingerprint)
        cube_id = f"{slug}-{suffix}" if suffix else slug

    metadata_id = metadata.get("id")
    if isinstance(metadata_id, str) and metadata_id.strip():
        if metadata_id.strip() != cube_id:
            raise ValueError(
                f"Cube id mismatch for '{cube.name}': '{metadata_id.strip()}' vs '{cube_id}'"
            )
        metadata.pop("id", None)

    version_value = metadata.get("version")
    if isinstance(version_value, str) and version_value.strip():
        version = version_value.strip()
        version_auto = False
    else:
        version = "1.0.0"
        version_auto = True
    metadata.pop("version", None)
    return metadata, version_auto, cube_id, version


def _derive_serialized_default_alias(cube: CubeData, cube_id: str) -> str:
    """Return the route alias that should be persisted for one exported cube."""

    try:
        return derive_route_from_cube_id(cube_id)
    except CubeIdentityError:
        return cube.name.strip()


def _persist_default_alias_metadata(
    metadata: Dict[str, Any], default_alias: str
) -> Dict[str, Any]:
    """Persist the canonical cube default alias into serialized metadata."""

    if default_alias:
        metadata["default_alias"] = default_alias
    return metadata


def _cube_fingerprint(cube: CubeData, graph: Graph) -> str:
    """Build a stable fallback fingerprint for generated cube ids."""

    class_types: List[str] = []
    for node_id in cube.subgraph_nodes:
        node = graph.nodes.get(node_id)
        if not node:
            continue
        class_types.append(node.class_type)
    class_types.sort()
    return f"{cube.name}|{','.join(class_types)}"


def _short_hash(value: str) -> str:
    """Return a short deterministic hash suffix for generated identifiers."""

    if not value:
        return ""
    digest = hashlib.sha1(value.encode("utf-8")).hexdigest()
    return digest[:6]


def _remap_value(
    value: Any,
    symbols: Mapping[str, str],
    alias_lookup: Mapping[str, str],
) -> Any:
    """Rewrite node references into serialized symbols and binding aliases."""

    if isinstance(value, list):
        if len(value) == 2 and _looks_like_link(value):
            source = str(value[0])
            slot = value[1]
            if source in symbols:
                return [symbols[source], slot]
            if source in alias_lookup:
                return [BINDING_SENTINEL, alias_lookup[source]]
            return value
        return [_remap_value(item, symbols, alias_lookup) for item in value]
    if isinstance(value, dict):
        return {k: _remap_value(v, symbols, alias_lookup) for k, v in value.items()}
    return value


def _symbol_base(node: GraphNode) -> str:
    """Choose the human-readable base used for generated node symbols."""

    title = node.meta.get("title")
    if isinstance(title, str) and title.strip():
        return sanitize_identifier(title)
    class_type = node.class_type.split(".")[-1]
    return sanitize_identifier(class_type)


def _dedupe(base: str, used: MutableMapping[str, int]) -> str:
    """Append a numeric suffix when a generated identifier repeats."""

    count = used.get(base, 0)
    if count == 0:
        used[base] = 1
        return base
    count += 1
    used[base] = count
    return f"{base}_{count}"


def _looks_like_link(value: Sequence[Any]) -> bool:
    """Return whether the value matches ComfyUI's serialized link shape."""

    if len(value) != 2:
        return False
    node_id, slot = value
    return isinstance(node_id, (str, int)) and isinstance(slot, int)
