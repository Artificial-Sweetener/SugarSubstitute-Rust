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
/** Generated protocol validation; edit the authoritative canvas-renderer.schema.json. */
import type * as Contract from '../contracts/CanvasRendererProtocol.generated.js';
/** Narrow external records without allowing arrays. */
function isRecord(value: unknown): value is Record<string, unknown> {
  return !!value && typeof value === 'object' && !Array.isArray(value);
}
/** Validate a bounded CanvasRendererChoice payload before dispatch. */
export function isCanvasRendererChoice(value: unknown): value is Contract.CanvasRendererChoice {
  return (
    isRecord(value) &&
    Object.keys(value).length === 2 &&
    Object.hasOwn(value, 'value') &&
    typeof value['value'] === 'string' &&
    value['value'].length <= 64 &&
    Object.hasOwn(value, 'name') &&
    typeof value['name'] === 'string' &&
    value['name'].length <= 128
  );
}
/** Validate a bounded CanvasRendererStateMessage payload before dispatch. */
export function isCanvasRendererStateMessage(
  value: unknown,
): value is Contract.CanvasRendererStateMessage {
  return (
    isRecord(value) &&
    Object.keys(value).length === 8 &&
    Object.hasOwn(value, 'protocol') &&
    value['protocol'] === 'sugarcubes.canvas-renderer' &&
    Object.hasOwn(value, 'version') &&
    value['version'] === 1 &&
    Object.hasOwn(value, 'session') &&
    typeof value['session'] === 'string' &&
    value['session'].length <= 80 &&
    new RegExp('^[a-zA-Z0-9-]{16,80}$').test(value['session']) &&
    Object.hasOwn(value, 'type') &&
    value['type'] === 'state' &&
    Object.hasOwn(value, 'revision') &&
    typeof value['revision'] === 'number' &&
    Number.isSafeInteger(value['revision']) &&
    value['revision'] >= 0 &&
    value['revision'] <= 9007199254740991 &&
    Object.hasOwn(value, 'active') &&
    typeof value['active'] === 'string' &&
    value['active'].length <= 64 &&
    Object.hasOwn(value, 'fallback') &&
    typeof value['fallback'] === 'string' &&
    value['fallback'].length <= 64 &&
    Object.hasOwn(value, 'choices') &&
    Array.isArray(value['choices']) &&
    value['choices'].length <= 33 &&
    value['choices'].every((item: unknown) => isCanvasRendererChoice(item))
  );
}
/** Validate a bounded CanvasRendererWatchMessage payload before dispatch. */
export function isCanvasRendererWatchMessage(
  value: unknown,
): value is Contract.CanvasRendererWatchMessage {
  return (
    isRecord(value) &&
    Object.keys(value).length === 4 &&
    Object.hasOwn(value, 'protocol') &&
    value['protocol'] === 'sugarcubes.canvas-renderer' &&
    Object.hasOwn(value, 'version') &&
    value['version'] === 1 &&
    Object.hasOwn(value, 'session') &&
    typeof value['session'] === 'string' &&
    value['session'].length <= 80 &&
    new RegExp('^[a-zA-Z0-9-]{16,80}$').test(value['session']) &&
    Object.hasOwn(value, 'type') &&
    value['type'] === 'watch'
  );
}
/** Validate a bounded CanvasRendererPreferenceMessage payload before dispatch. */
export function isCanvasRendererPreferenceMessage(
  value: unknown,
): value is Contract.CanvasRendererPreferenceMessage {
  return (
    isRecord(value) &&
    Object.keys(value).length === 5 &&
    Object.hasOwn(value, 'protocol') &&
    value['protocol'] === 'sugarcubes.canvas-renderer' &&
    Object.hasOwn(value, 'version') &&
    value['version'] === 1 &&
    Object.hasOwn(value, 'session') &&
    typeof value['session'] === 'string' &&
    value['session'].length <= 80 &&
    new RegExp('^[a-zA-Z0-9-]{16,80}$').test(value['session']) &&
    Object.hasOwn(value, 'type') &&
    value['type'] === 'preference' &&
    Object.hasOwn(value, 'value') &&
    typeof value['value'] === 'string' &&
    value['value'].length <= 64
  );
}
/** Validate a bounded CanvasRendererClientMessage payload before dispatch. */
export function isCanvasRendererClientMessage(
  value: unknown,
): value is Contract.CanvasRendererClientMessage {
  return isCanvasRendererWatchMessage(value) || isCanvasRendererPreferenceMessage(value);
}
/** Validate a bounded CanvasRendererMessage payload before dispatch. */
export function isCanvasRendererMessage(value: unknown): value is Contract.CanvasRendererMessage {
  return (
    isCanvasRendererStateMessage(value) ||
    isCanvasRendererWatchMessage(value) ||
    isCanvasRendererPreferenceMessage(value)
  );
}
