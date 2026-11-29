//    SugarCubes - composable workflow units for ComfyUI
//    Copyright (C) 2026  Artificial Sweetener and contributors
//
//    This program is free software: you can redistribute it and/or modify
//    it under the terms of the GNU Affero General Public License as published by
//    the Free Software Foundation, either version 3 of the License, or
//    (at your option) any later version.
//
//    This program is distributed in the hope that it will be useful,
//    but WITHOUT ANY WARRANTY; without even the implied warranty of
//    MERCHANTABILITY or FITNESS FOR A PARTICULAR PURPOSE.  See the
//    GNU Affero General Public License for more details.
//
//    You should have received a copy of the GNU Affero General Public License
//    along with this program.  If not, see <https://www.gnu.org/licenses/>.
/** Read and write live widget values while preserving historical storage precedence. */
import type { UnknownRecord } from '../types/common.js';
import type { ComfyWidget } from '../types/graph.js';

/** Return the first available live, previous or option value, preserving identity and getter order. */
export function comfyWidgetValue(widget: ComfyWidget | null | undefined): unknown {
  return widget?.value ?? widget?.last_value ?? widget?.options?.value;
}

/** Assign the native field once, allowing its installed setter to normalize or reject the value. */
export function assignComfyWidgetValue(widget: ComfyWidget | UnknownRecord, value: unknown): void {
  widget.value = value;
}
