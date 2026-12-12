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
"""Project legacy Cube marker bindings into durable native-boundary data."""

from __future__ import annotations

from collections.abc import Mapping, Sequence
from typing import Any, TypedDict

from ..cube_model.boundary_types import BoundaryTypeLookup


class CubeBoundaryEndpoint(TypedDict):
    """Describe one internal node endpoint owned by a Cube boundary."""

    symbol: str
    input: str


class CubeOutputBoundaryEndpoint(TypedDict):
    """Describe one internal output endpoint owned by a Cube boundary."""

    symbol: str
    slot: int


class CubeInputBoundary(TypedDict):
    """Describe one canonical Cube input boundary."""

    id: str
    name: str
    label: str
    type: str
    targets: list[CubeBoundaryEndpoint]


class CubeOutputBoundary(TypedDict):
    """Describe one canonical Cube output boundary."""

    id: str
    name: str
    label: str
    type: str
    source: CubeOutputBoundaryEndpoint


class CubeBoundaryProjection(TypedDict):
    """Carry a Cube's complete native boundary contract."""

    inputs: list[CubeInputBoundary]
    outputs: list[CubeOutputBoundary]


def empty_cube_boundary_projection() -> CubeBoundaryProjection:
    """Create the empty canonical boundary contract without widening its type."""

    return {"inputs": [], "outputs": []}


def project_cube_boundaries(
    *,
    nodes: Mapping[str, Any],
    inputs: Mapping[str, Any],
    outputs: Mapping[str, Any],
    definitions: Mapping[str, Any],
    subgraphs: Sequence[Mapping[str, Any]],
    marker_titles: Mapping[str, str],
    warnings: list[str],
) -> CubeBoundaryProjection:
    """Derive typed native boundaries from a legacy Cube without mutating it."""

    type_lookup = BoundaryTypeLookup(nodes, definitions, subgraphs)
    input_boundaries: list[CubeInputBoundary] = []
    output_boundaries: list[CubeOutputBoundary] = []

    for alias, spec in inputs.items():
        targets = _read_input_targets(spec)
        concrete_types = {
            port_type
            for target in targets
            if (port_type := type_lookup.input_type(target["symbol"], target["input"]))
        }
        boundary_type = _resolve_boundary_type(concrete_types, alias, "input", warnings)
        input_boundaries.append(
            {
                "id": alias,
                "name": alias,
                "label": marker_titles.get(alias) or alias,
                "type": boundary_type,
                "targets": targets,
            }
        )

    for alias, spec in outputs.items():
        source = _read_output_source(spec)
        boundary_type = type_lookup.output_type(source["symbol"], source["slot"])
        if not boundary_type:
            warnings.append(
                f"Cube output '{alias}' has no declared type; using wildcard boundary."
            )
            boundary_type = "*"
        output_boundaries.append(
            {
                "id": alias,
                "name": alias,
                "label": marker_titles.get(alias) or alias,
                "type": boundary_type,
                "source": source,
            }
        )

    return {"inputs": input_boundaries, "outputs": output_boundaries}


def _read_input_targets(spec: Any) -> list[CubeBoundaryEndpoint]:
    """Normalize one legacy input spec into explicit target endpoints."""

    raw_targets = getattr(spec, "targets", ())
    result: list[CubeBoundaryEndpoint] = []
    if not isinstance(raw_targets, Sequence):
        return result
    for target in raw_targets:
        if not isinstance(target, tuple) or len(target) != 2:
            continue
        symbol = _read_string(target[0])
        input_name = _read_string(target[1])
        if symbol and input_name:
            result.append({"symbol": symbol, "input": input_name})
    return result


def _read_output_source(spec: Any) -> CubeOutputBoundaryEndpoint:
    """Normalize one legacy output spec into its source endpoint."""

    symbol = _read_string(getattr(spec, "source_symbol", ""))
    raw_slot = getattr(spec, "source_slot", 0)
    slot = raw_slot if isinstance(raw_slot, int) and raw_slot >= 0 else 0
    return {"symbol": symbol, "slot": slot}


def _resolve_boundary_type(
    concrete_types: set[str],
    alias: str,
    direction: str,
    warnings: list[str],
) -> str:
    """Return one compatible type without widening a single known declaration."""

    if len(concrete_types) == 1:
        return next(iter(concrete_types))
    if len(concrete_types) > 1:
        warnings.append(
            f"Cube {direction} '{alias}' has incompatible declared types; using wildcard boundary."
        )
    else:
        warnings.append(
            f"Cube {direction} '{alias}' has no declared type; using wildcard boundary."
        )
    return "*"


def _read_string(value: Any) -> str:
    """Normalize one dynamic persisted string."""

    return value.strip() if isinstance(value, str) else ""
