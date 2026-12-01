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
import { comfyNodeGraph } from './ComfyNodeGraph.js';
import { assignComfyWidgetValue } from './ComfyWidgetValue.js';
import { comfyWidgetName } from './ComfyNodeWidgets.js';
import type { UnknownRecord } from '../types/common.js';
import type { ComfyNode, ComfyWidget } from '../types/graph.js';

/** Read once for observers that retain the previous listener or forward a settled widget value. */
export function currentComfyWidgetChange(node: UnknownRecord): unknown {
  return node.onWidgetChanged;
}

/** Resolve the live hook twice and retrieve the widget name only when the node is listening. */
function notifyComfyWidgetChanged(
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

interface WidgetWithCallback {
  callback: NonNullable<ComfyWidget['callback']>;
}

/** Check capability before the caller's own normalization, write, or error-handling boundary. */
export function hasComfyWidgetCallback(
  widget: UnknownRecord,
): widget is UnknownRecord & WidgetWithCallback {
  return typeof widget.callback === 'function';
}

/** Invoke the current one-argument callback with the widget as the receiver. */
export function invokeComfyWidgetValueCallback(widget: WidgetWithCallback, value: unknown): void {
  widget.callback(value);
}

/** Resolve a pending value only when a mounted widget still has a callback. */
export function notifyComfyWidgetValue(widget: ComfyWidget, readValue: () => unknown): void {
  widget.callback?.(readValue());
}

/** Observe the call before forwarding its original receiver, arguments and result. */
export function observeComfyWidgetCallback(
  widget: ComfyWidget | undefined | null,
  before: () => void,
): (() => void) | undefined {
  const callback = widget?.callback;
  if (!widget || !callback) return undefined;
  const wrapped = function (this: unknown, ...args: unknown[]) {
    before();
    return callback.apply(this, args);
  };
  widget.callback = wrapped;
  return () => {
    if (widget.callback === wrapped) widget.callback = callback;
  };
}

/** Commit an edit using the argument form expected by this native widget and then notify its node. */
export function commitComfyWidgetEdit(
  node: ComfyNode,
  widget: ComfyWidget,
  value: unknown,
  previous: unknown,
  context: 'value' | 'canvas',
): void {
  assignComfyWidgetValue(widget, value);
  if (context === 'canvas')
    widget.callback?.call(widget, value, node, comfyNodeGraph(node)?.canvas);
  else notifyComfyWidgetValue(widget, () => value);
  notifyComfyWidgetChanged(node, widget, value, previous);
}

/** Apply a model or seed edit to a discovered record whose callback may be absent or non-callable. */
export function commitComfyRecordWidgetEdit(
  node: UnknownRecord,
  widget: UnknownRecord,
  value: unknown,
  context: 'value' | 'node',
  readName?: () => unknown,
): void {
  const previous = widget.value;
  assignComfyWidgetValue(widget, value);
  if (hasComfyWidgetCallback(widget)) {
    if (context === 'node') widget.callback.call(widget, value, node);
    else widget.callback.call(widget, value);
  }
  notifyComfyWidgetChanged(node, widget, value, previous, readName);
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
