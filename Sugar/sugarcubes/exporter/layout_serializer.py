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
"""Serialize reusable Comfy workflow layout metadata for cube exports."""

from __future__ import annotations

from dataclasses import dataclass
from typing import Any, Dict, List, Mapping, Optional, Sequence, Tuple

from .graph import CubeData, CubeMarker, Graph, GraphNode
from .layout_group_chrome import (
    normalize_layout_groups,
)
from .layout_values import (
    coerce_float,
    coerce_int_value,
    coerce_vec2,
    round_value,
)
from .ordering import natural_node_key

_DEFAULT_NODE_SIZE = [180.0, 60.0]
_DEFAULT_MARKER_SIZE = [140.0, 46.0]
_LAYOUT_STYLE_KEYS_STR = ("color", "bgcolor")


@dataclass
class WorkflowLayoutIndex:
    """Capture workflow layout data needed during cube serialization."""

    nodes: Dict[str, Mapping[str, Any]]
    ds: Dict[str, Any]
    groups: List[Dict[str, Any]]
    version: Optional[int]


def build_workflow_index(
    workflow: Optional[Mapping[str, Any]],
) -> Optional["WorkflowLayoutIndex"]:
    """Index workflow nodes and layout metadata for later layout serialization."""

    if workflow is None or not isinstance(workflow, Mapping):
        return None
    nodes: Dict[str, Mapping[str, Any]] = {}
    node_list = workflow.get("nodes")
    if isinstance(node_list, Sequence):
        for node in node_list:
            if not isinstance(node, Mapping):
                continue
            node_id = node.get("id")
            if node_id is None:
                continue
            nodes[str(node_id)] = node
    extra = workflow.get("extra")
    ds_value = extra.get("ds") if isinstance(extra, Mapping) else None
    ds = _coerce_layout_ds(ds_value)
    groups: List[Dict[str, Any]] = []
    group_list = workflow.get("groups")
    if isinstance(group_list, Sequence):
        for group in group_list:
            if isinstance(group, Mapping):
                groups.append(dict(group))
    version = coerce_int_value(workflow.get("version"))
    return WorkflowLayoutIndex(nodes=nodes, ds=ds, groups=groups, version=version)


def build_layout_payload(
    cube: CubeData,
    graph: Graph,
    symbols: Mapping[str, str],
    alias_lookup: Mapping[str, str],
    output_alias_lookup: Mapping[str, str],
    layout_ctx: Optional["WorkflowLayoutIndex"],
    workflow_version: Optional[int],
    *,
    canonical_cube_id: str,
    canonical_default_alias: str,
    canonical_version: str,
) -> Tuple[Optional[Dict[str, Any]], List[str]]:
    """Serialize workflow layout metadata for nodes, markers, and groups."""

    warnings: List[str] = []
    if layout_ctx is None:
        warnings.append(
            "Layout metadata unavailable; frontend did not provide workflow data"
        )
        return None, warnings

    marker_ids = cube.marker_ids()
    node_entries: Dict[str, Dict[str, Any]] = {}
    marker_entries: Dict[str, Dict[str, Any]] = {}
    positions: List[List[float]] = []

    for node_id in sorted(cube.subgraph_nodes, key=natural_node_key):
        if node_id in marker_ids:
            continue
        workflow_node = layout_ctx.nodes.get(node_id)
        if not isinstance(workflow_node, Mapping):
            warnings.append(f"Node '{node_id}' missing from workflow layout")
            continue
        pos = coerce_vec2(workflow_node.get("pos"))
        if pos is None:
            warnings.append(f"Node '{node_id}' missing position in workflow layout")
            continue
        graph_node = graph.nodes.get(node_id)
        if not graph_node:
            continue
        size = coerce_vec2(workflow_node.get("size"))
        if size is None:
            warnings.append(
                f"Node '{node_id}' missing size in workflow layout; using default"
            )
            size = list(_DEFAULT_NODE_SIZE)
        entry: Dict[str, Any] = {
            "id": node_id,
            "class_type": workflow_node.get("type") or graph_node.class_type,
            "pos": pos,
            "size": size,
        }
        title = _resolve_layout_title(workflow_node, graph_node)
        if title:
            entry["title"] = title
        flags = _extract_layout_flags(workflow_node)
        if flags:
            entry["flags"] = flags
        style = _extract_layout_style(workflow_node)
        if style:
            entry["style"] = style
        node_entries[symbols[node_id]] = entry
        positions.append(pos)

    def add_marker_entries(
        markers: Sequence[CubeMarker], alias_map: Mapping[str, str]
    ) -> None:
        for marker in markers:
            alias = alias_map.get(marker.node_id)
            if not alias:
                warnings.append(
                    f"Marker '{marker.node_id}' ({marker.kind}) missing binding alias; layout entry skipped"
                )
                continue
            workflow_node = layout_ctx.nodes.get(marker.node_id)
            if not isinstance(workflow_node, Mapping):
                warnings.append(
                    f"Marker '{marker.node_id}' missing from workflow layout"
                )
                continue
            pos = coerce_vec2(workflow_node.get("pos"))
            if pos is None:
                warnings.append(
                    f"Marker '{marker.node_id}' missing position in workflow layout"
                )
                continue
            graph_node = graph.nodes.get(marker.node_id)
            if not graph_node:
                continue
            size = coerce_vec2(workflow_node.get("size"))
            if size is None:
                warnings.append(
                    f"Marker '{marker.node_id}' missing size in workflow layout; using default"
                )
                size = list(_DEFAULT_MARKER_SIZE)
            entry: Dict[str, Any] = {
                "id": marker.node_id,
                "class_type": workflow_node.get("type") or graph_node.class_type,
                "kind": marker.kind,
                "pos": pos,
                "size": size,
            }
            title = _resolve_layout_title(workflow_node, graph_node)
            if title:
                entry["title"] = title
            flags = _extract_layout_flags(workflow_node)
            if flags:
                entry["flags"] = flags
            style = _extract_layout_style(workflow_node)
            if style:
                entry["style"] = style
            marker_entries[alias] = entry
            positions.append(pos)

    add_marker_entries(cube.inputs, alias_lookup)
    add_marker_entries(cube.outputs, output_alias_lookup)

    if not node_entries and not marker_entries:
        warnings.append(f"No layout entries recorded for cube '{cube.name}'")
        return None, warnings

    origin = _compute_layout_origin(positions)
    _normalize_entry_positions(node_entries, origin)
    _normalize_entry_positions(marker_entries, origin)
    groups = normalize_layout_groups(
        layout_ctx.groups,
        origin,
        node_entries,
        marker_entries,
        canonical_cube_id=canonical_cube_id,
        canonical_default_alias=canonical_default_alias,
        canonical_version=canonical_version,
        canonical_name_locked=cube.name_from_lookup,
    )

    effective_version = (
        workflow_version if workflow_version is not None else layout_ctx.version
    )
    if effective_version is None:
        effective_version = 0

    layout_payload: Dict[str, Any] = {
        "workflow_version": int(effective_version),
        "origin": origin,
        "ds": _copy_layout_ds(layout_ctx.ds),
        "nodes": node_entries,
    }
    if marker_entries:
        layout_payload["markers"] = marker_entries
    if groups:
        layout_payload["groups"] = groups

    return layout_payload, warnings


def _resolve_layout_title(
    workflow_node: Mapping[str, Any], graph_node: Optional[GraphNode]
) -> Optional[str]:
    """Resolve the title persisted for one layout entry."""

    title = workflow_node.get("title")
    if isinstance(title, str) and title.strip():
        return title
    if graph_node:
        meta_title = graph_node.meta.get("title")
        if isinstance(meta_title, str) and meta_title.strip():
            return meta_title
    return None


def resolve_node_label(
    symbol: str,
    workflow_node: Optional[Mapping[str, Any]],
    graph_node: GraphNode,
) -> str:
    """Resolve the script-facing node label stored in implementation nodes."""

    if isinstance(workflow_node, Mapping):
        title = workflow_node.get("title")
        if isinstance(title, str) and title.strip():
            return title.strip()
    meta_title = graph_node.meta.get("title")
    if isinstance(meta_title, str) and meta_title.strip():
        return meta_title.strip()
    return symbol


def _compute_layout_origin(positions: Sequence[Sequence[float]]) -> List[float]:
    """Compute the top-left origin used to normalize layout coordinates."""

    if not positions:
        return [round_value(0.0), round_value(0.0)]
    min_x = min(pos[0] for pos in positions)
    min_y = min(pos[1] for pos in positions)
    return [round_value(min_x), round_value(min_y)]


def _normalize_entry_positions(
    entries: Mapping[str, Dict[str, Any]], origin: Sequence[float]
) -> None:
    """Rewrite entry positions relative to the computed layout origin."""

    ox, oy = origin
    for entry in entries.values():
        pos = entry.get("pos")
        if pos is None:
            continue
        entry["pos"] = [round_value(pos[0] - ox), round_value(pos[1] - oy)]


def _copy_layout_ds(ds: Mapping[str, Any]) -> Dict[str, Any]:
    """Copy the workflow pan-and-zoom metadata into the persisted layout shape."""

    scale = coerce_float(ds.get("scale"), 1.0)
    offset = coerce_vec2(ds.get("offset")) or [0.0, 0.0]
    return {"scale": scale, "offset": offset}


def _extract_layout_flags(workflow_node: Mapping[str, Any]) -> Dict[str, Any]:
    """Extract supported layout flags from a workflow node payload."""

    flags = workflow_node.get("flags")
    if not isinstance(flags, Mapping):
        return {}
    result: Dict[str, Any] = {}
    collapsed = flags.get("collapsed")
    if isinstance(collapsed, bool):
        result["collapsed"] = collapsed
    return result


def _extract_layout_style(workflow_node: Mapping[str, Any]) -> Dict[str, Any]:
    """Extract stylistic overrides (color/bgcolor/shape) from the workflow node."""
    result: Dict[str, Any] = {}
    for key in _LAYOUT_STYLE_KEYS_STR:
        value = workflow_node.get(key)
        if isinstance(value, str):
            trimmed = value.strip()
            if trimmed:
                result[key] = trimmed
        elif isinstance(value, (int, float)):
            result[key] = value
    shape = workflow_node.get("shape")
    if isinstance(shape, (int, float)):
        result.setdefault("shape", shape)
    elif isinstance(shape, str):
        trimmed = shape.strip()
        if trimmed:
            result.setdefault("shape", trimmed)
    return result


def _coerce_layout_ds(value: Any) -> Dict[str, Any]:
    """Coerce workflow pan-and-zoom metadata into the persisted layout shape."""

    if isinstance(value, Mapping):
        return _copy_layout_ds(value)
    return {"scale": 1.0, "offset": [0.0, 0.0]}
