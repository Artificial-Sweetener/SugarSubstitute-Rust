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
/** Own the positional widget array in Comfy's serialized node format. */
import type { UnknownRecord } from '../types/common.js';

const ORDERED_VALUES = 'widgets_values';
/** The by-name copy newer hosts save beside the ordered values and can restore from. */
const NAMED_VALUES = 'widgets_values_named';

interface NodeWithOrderedValues extends UnknownRecord {
  [ORDERED_VALUES]: unknown[];
}

/** Inspect the current field before treating a serialized node as a source of values. */
export function hasOrderedWidgetValues(
  node: UnknownRecord | null | undefined,
): node is NodeWithOrderedValues {
  return Array.isArray(node?.[ORDERED_VALUES]);
}

/** Read again after validation because a host accessor may replace the array. */
export function orderedWidgetValues(node: NodeWithOrderedValues): unknown[] {
  return node[ORDERED_VALUES];
}

/** Install the caller's array directly on the saved node. */
export function setOrderedWidgetValues(node: UnknownRecord, values: unknown[]): void {
  node[ORDERED_VALUES] = values;
}

/** Identify the captured entry while traversing a workflow without reading it again. */
export function isOrderedWidgetEntry(key: string, value: unknown): value is unknown[] {
  return key === ORDERED_VALUES && Array.isArray(value);
}

/** Identify the host's by-name widget values while traversing a workflow. */
export function isNamedWidgetEntry(key: string, value: unknown): value is UnknownRecord {
  return (
    key === NAMED_VALUES && typeof value === 'object' && value !== null && !Array.isArray(value)
  );
}
