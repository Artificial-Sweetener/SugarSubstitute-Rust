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
/** Read widget options at the point where the host or Vue exposes them. */
import { isRecord, type UnknownRecord } from '../types/common.js';

interface NativeWidgetOptions {
  options?: unknown;
}

/** Preserve the host's current object and any getter side effects. */
export function comfyWidgetOptions<W extends NativeWidgetOptions>(widget: W): W['options'] {
  return widget.options;
}

/** Read the options of a widget that may be absent. */
export function optionalComfyWidgetOptions<W extends NativeWidgetOptions>(
  widget: W | null | undefined,
): W['options'] | undefined {
  return widget?.options;
}

/** Projected fields accept object-valued options, including inherited records and arrays. */
export function hasComfyWidgetOptions<W extends NativeWidgetOptions>(
  widget: W,
): widget is W & { options: UnknownRecord } {
  return isRecord(comfyWidgetOptions(widget));
}

/** Re-read after the guard. A missing or primitive option record supplies a fresh empty object. */
export function checkedComfyWidgetOptions(
  widget: NativeWidgetOptions | UnknownRecord,
): UnknownRecord {
  return hasComfyWidgetOptions(widget) ? comfyWidgetOptions(widget) : {};
}

/** Mutating a presentation field uses the options object retained by Comfy's stores. */
export function updateComfyPresentationOptions(
  widget: NativeWidgetOptions,
  changes: UnknownRecord,
): void {
  if (!widget.options) throw new Error('Comfy native field options are unavailable.');
  Object.assign(widget.options, { serialize: false, ...changes });
}

/** Preserve the second native options read when search uses the option label as its fallback. */
export function hasTextComfyWidgetOptionLabel(widget: {
  options?: UnknownRecord;
}): widget is { options: UnknownRecord & { label: string } } {
  return typeof comfyWidgetOptions(widget)?.label === 'string';
}
