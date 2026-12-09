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
"""Validate authored control values against the node definitions a Cube exports with."""

from __future__ import annotations

from typing import (
    Any,
    Mapping,
    Optional,
    Sequence,
)

from ..cube_model.input_persistence import should_store_authored_value
from ..cube_model.picker_fields import (
    find_input_field_spec,
    is_picker_field_spec,
)
from .value_validation import (
    invalid_named_value_reason,
)

_SURFACE_VALUE_TYPES_BY_INPUT_TYPE = {
    "BOOLEAN": "boolean",
    "COMBO": "string",
    "FLOAT": "number",
    "INT": "number",
    "LIST": "string",
    "NUMBER": "number",
    "STRING": "string",
    "TEXT": "string",
}


def _field_type_name(field_spec: Any) -> Optional[str]:
    """Return the declared scalar input type for a field spec."""

    if isinstance(field_spec, str):
        return field_spec
    if not isinstance(field_spec, Sequence) or isinstance(field_spec, (str, bytes)):
        return None
    if not field_spec:
        return None
    first = field_spec[0]
    return first if isinstance(first, str) else None


def validate_authored_values_against_definitions(
    payload: Mapping[str, Any],
    definitions: Mapping[str, Any] | None = None,
) -> None:
    """Reject cube payloads with surface values that contradict definitions."""

    implementation = payload.get("implementation")
    surface = payload.get("surface")
    flavors = payload.get("flavors")
    if not (
        isinstance(implementation, Mapping)
        and isinstance(surface, Mapping)
        and isinstance(flavors, Mapping)
    ):
        return
    nodes = implementation.get("nodes")
    embedded_definitions = implementation.get("definitions")
    selected_definitions = (
        definitions if definitions is not None else embedded_definitions
    )
    controls = surface.get("controls")
    authored = flavors.get("authored")
    if not (
        isinstance(nodes, Mapping)
        and isinstance(selected_definitions, Mapping)
        and isinstance(controls, Sequence)
        and not isinstance(controls, (str, bytes))
        and isinstance(authored, Sequence)
        and not isinstance(authored, (str, bytes))
    ):
        return
    control_index: dict[str, Mapping[str, Any]] = {}
    for control in controls:
        if not isinstance(control, Mapping):
            continue
        control_id = control.get("control_id")
        if isinstance(control_id, str):
            control_index[control_id] = control
    for control in control_index.values():
        _validate_surface_control_type(payload, control, selected_definitions)
    for flavor in authored:
        if not isinstance(flavor, Mapping):
            continue
        values = flavor.get("values")
        if not isinstance(values, Mapping):
            continue
        flavor_id = str(flavor.get("id", ""))
        for control_id, value in values.items():
            if not isinstance(control_id, str):
                continue
            selected_control = control_index.get(control_id)
            if selected_control is None:
                continue
            _validate_authored_control_value(
                payload,
                selected_control,
                selected_definitions,
                flavor_id=flavor_id,
                value=value,
            )


def _validate_surface_control_type(
    payload: Mapping[str, Any],
    control: Mapping[str, Any],
    definitions: Mapping[str, Any],
) -> None:
    """Reject a surface control whose coarse value type mismatches its input."""

    field_spec = _control_field_spec(control, definitions)
    if field_spec is None:
        return
    class_type = control.get("class_type")
    input_name = control.get("input_name")
    if (
        isinstance(class_type, str)
        and isinstance(input_name, str)
        and not should_store_authored_value(
            class_type,
            input_name,
            field_spec=field_spec,
        )
    ):
        return
    expected_value_type = _expected_surface_value_type(field_spec)
    if expected_value_type is None:
        return
    actual_value_type = control.get("value_type")
    if actual_value_type != expected_value_type:
        _raise_authored_value_error(
            payload=payload,
            control=control,
            field_spec=field_spec,
            flavor_id="",
            value=actual_value_type,
            reason=(
                "surface control value_type does not match node definition "
                f"(expected {expected_value_type!r})"
            ),
        )


def _validate_authored_control_value(
    payload: Mapping[str, Any],
    control: Mapping[str, Any],
    definitions: Mapping[str, Any],
    *,
    flavor_id: str,
    value: Any,
) -> None:
    """Reject an authored value that cannot be applied to its definition field."""

    field_spec = _control_field_spec(control, definitions)
    if field_spec is None:
        return
    class_type = control.get("class_type")
    input_name = control.get("input_name")
    if (
        isinstance(class_type, str)
        and isinstance(input_name, str)
        and not should_store_authored_value(
            class_type,
            input_name,
            field_spec=field_spec,
        )
    ):
        return
    reason = invalid_named_value_reason(value, field_spec)
    if reason is None:
        return
    _raise_authored_value_error(
        payload=payload,
        control=control,
        field_spec=field_spec,
        flavor_id=flavor_id,
        value=value,
        reason=f"authored default does not match node definition ({reason})",
    )


def _control_field_spec(
    control: Mapping[str, Any],
    definitions: Mapping[str, Any],
) -> Any | None:
    """Return the embedded definition field spec for one surface control."""

    class_type = control.get("class_type")
    input_name = control.get("input_name")
    if not isinstance(class_type, str) or not isinstance(input_name, str):
        return None
    definition = definitions.get(class_type)
    if not isinstance(definition, Mapping):
        return None
    return find_input_field_spec(definition, input_name)


def _expected_surface_value_type(field_spec: Any) -> Optional[str]:
    """Return the coarse surface value type implied by a definition field."""

    if is_picker_field_spec(field_spec):
        return "string"
    input_type = _field_type_name(field_spec)
    if input_type is None:
        return None
    return _SURFACE_VALUE_TYPES_BY_INPUT_TYPE.get(input_type.upper())


def _raise_authored_value_error(
    *,
    payload: Mapping[str, Any],
    control: Mapping[str, Any],
    field_spec: Any,
    flavor_id: str,
    value: Any,
    reason: str,
) -> None:
    """Raise a diagnostic error for a self-inconsistent cube surface value."""

    cube_id = payload.get("cube_id", "")
    control_id = control.get("control_id", "")
    symbol = control.get("symbol", "")
    class_type = control.get("class_type", "")
    input_name = control.get("input_name", "")
    expected = _field_type_name(field_spec) or "unknown"
    raise ValueError(
        "Cube authored default does not match node definition: "
        f"{reason}; cube_id={cube_id}; flavor={flavor_id}; "
        f"control_id={control_id}; symbol={symbol}; class_type={class_type}; "
        f"input={input_name}; expected={expected}; "
        f"actual_type={type(value).__name__}; actual_value={value!r}"
    )
