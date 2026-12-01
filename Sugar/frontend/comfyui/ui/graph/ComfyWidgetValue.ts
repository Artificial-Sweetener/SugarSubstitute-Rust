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
import { optionalComfyWidgetOptions } from './ComfyWidgetOptions.js';
import type { UnknownRecord } from '../types/common.js';
import type { ComfyWidget } from '../types/graph.js';

interface NativeWidgetCurrentValue {
  value?: unknown;
}

/** Read the current value independently of the persisted previous and option defaults. */
export function currentComfyWidgetValue<W extends NativeWidgetCurrentValue>(widget: W): W['value'] {
  return widget.value;
}

/** Editing and model matching admit text by inspecting the current widget getter. */
export function hasCurrentComfyWidgetText<W extends NativeWidgetCurrentValue>(
  widget: W,
): widget is W & { value: string } {
  return typeof widget.value === 'string';
}

/** A missing or nontext value displays as empty text. Read accepted text again, including the empty string. */
export function currentComfyWidgetText(widget: NativeWidgetCurrentValue): string {
  return hasCurrentComfyWidgetText(widget) ? currentComfyWidgetValue(widget) : '';
}

/** Return the first available live, previous or option value, preserving identity and getter order. */
export function comfyWidgetValue(widget: ComfyWidget | null | undefined): unknown {
  return widget?.value ?? widget?.last_value ?? optionalComfyWidgetOptions(widget)?.value;
}

/** Assign the native field once, allowing its installed setter to normalize or reject the value. */
export function assignComfyWidgetValue(widget: ComfyWidget | UnknownRecord, value: unknown): void {
  widget.value = value;
}
