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
/** Notify native graph nodes of authoritative field edits and manage observed widget-change hooks. */
import { comfyWidgetName } from './ComfyNodeWidgets.js';
import type { UnknownRecord } from '../types/common.js';

/** Read once for observers that retain the previous listener or forward a settled widget value. */
export function currentComfyWidgetChange(node: UnknownRecord): unknown {
  return node.onWidgetChanged;
}

/** Resolve the live hook twice and retrieve the widget name only when the node is listening. */
export function notifyComfyWidgetChanged(
  node: UnknownRecord,
  widget: UnknownRecord,
  value: unknown,
  previous: unknown,
  readName?: () => unknown,
): void {
  if (typeof node.onWidgetChanged === 'function')
    node.onWidgetChanged.call(
      node,
      readName ? readName() : comfyWidgetName(widget),
      value,
      previous,
      widget,
    );
}

/** Restore the captured hook only while this observer still owns the node's current listener. */
export function installComfyWidgetChangeListener(
  node: UnknownRecord,
  listener: (...args: unknown[]) => unknown,
  previous: unknown,
): () => void {
  node.onWidgetChanged = listener;
  return () => {
    if (node.onWidgetChanged === listener) node.onWidgetChanged = previous;
  };
}
