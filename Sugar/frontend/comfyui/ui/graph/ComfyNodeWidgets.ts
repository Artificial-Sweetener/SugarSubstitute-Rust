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
/** Access the live widget list Comfy exposes on a graph node. */
import { isRecord, type UnknownRecord } from '../types/common.js';
import type { ComfyNode, ComfyWidget } from '../types/graph.js';

interface ComfyNamedWidget {
  name?: unknown;
}

interface ComfyNodeWidgetOwner {
  widgets?: unknown;
}

/** Read the host field name exactly as supplied so each feature retains its comparison and serialization rules. */
export function comfyWidgetName<Widget extends ComfyNamedWidget>(widget: Widget): Widget['name'] {
  return widget.name;
}

/** Read an optional field in sparse widget collections. */
export function optionalComfyWidgetName<Widget extends ComfyNamedWidget>(
  widget: Widget | null | undefined,
): Widget['name'] | undefined {
  return widget == null ? undefined : comfyWidgetName(widget);
}

/** Preserve an absent, inherited or accessor-backed widget list without copying it. */
export function comfyNodeWidgets<Node extends ComfyNodeWidgetOwner>(node: Node): Node['widgets'] {
  return node.widgets;
}

/** Read the same list when a native lookup can return no node. */
export function optionalComfyNodeWidgets<Node extends ComfyNodeWidgetOwner>(
  node: Node | null | undefined,
): Node['widgets'] | undefined {
  return node?.widgets;
}

/** Check the native property before using it as an array. The next read can see a replacement. */
export function hasComfyNodeWidgets<Node extends ComfyNodeWidgetOwner>(
  node: Node,
): node is Node & { widgets: NonNullable<Node['widgets']> & unknown[] } {
  return Array.isArray(node.widgets);
}

/** Return the host's validated widget list, supplying an empty list when it has no array. */
export function checkedComfyNodeWidgets<Node extends ComfyNodeWidgetOwner>(
  node: Node,
): (NonNullable<Node['widgets']> & unknown[]) | [] {
  return hasComfyNodeWidgets(node) ? comfyNodeWidgets(node) : [];
}

/** Find the first matching field in host order, resolving a projected name as each field is inspected. */
export function findComfyNodeWidget(
  node: ComfyNode,
  name: string | (() => unknown),
): ComfyWidget | undefined {
  return comfyNodeWidgets(node)?.find(
    (widget) => comfyWidgetName(widget) === (typeof name === 'function' ? name() : name),
  );
}

/** Locate a named record in a validated native list, skipping entries that cannot own a field. */
export function findComfyWidgetRecord(
  node: UnknownRecord,
  name: string,
): UnknownRecord | undefined {
  if (!hasComfyNodeWidgets(node)) return undefined;
  return comfyNodeWidgets(node).find(
    (entry): entry is UnknownRecord => isRecord(entry) && comfyWidgetName(entry) === name,
  );
}

/**
 * Comfy 1.57 exposes `widgets` as an accessor over its widget store: assigning a list, or
 * mutating the one it returns, rewrites the node's stored field order. A presentation list is
 * therefore shown by shadowing that accessor, which is kept here until the original list returns.
 */
const shadowedWidgetViews = new WeakMap<ComfyNode, PropertyDescriptor>();

function comfyWidgetView(node: ComfyNode): PropertyDescriptor | undefined {
  const shadowed = shadowedWidgetViews.get(node);
  if (shadowed) return shadowed;
  const current = Object.getOwnPropertyDescriptor(node, 'widgets');
  return typeof current?.set === 'function' ? current : undefined;
}

function restoreComfyWidgetView(node: ComfyNode, view: PropertyDescriptor): void {
  Object.defineProperty(node, 'widgets', view);
  shadowedWidgetViews.delete(node);
}

/** Assign through Comfy's widget setter, including setters which splice the previous list. */
export function setComfyNodeWidgets(node: ComfyNode, widgets: ComfyWidget[]): void {
  const view = comfyWidgetView(node);
  if (!view) {
    node.widgets = widgets;
    return;
  }
  if (view.get?.call(node) === widgets) {
    restoreComfyWidgetView(node, view);
    return;
  }
  shadowedWidgetViews.set(node, view);
  Object.defineProperty(node, 'widgets', {
    value: widgets,
    writable: true,
    configurable: true,
    enumerable: true,
  });
}

/** Remove a temporary own widget list and expose inherited state. */
export function deleteComfyNodeWidgets(node: ComfyNode): void {
  const view = comfyWidgetView(node);
  if (view) restoreComfyWidgetView(node, view);
  else delete node.widgets;
}

/** Whether a list still holds exactly the captured items, so writing them back would change nothing. */
function holdsSameWidgets(list: readonly unknown[], items: readonly unknown[]): boolean {
  return list.length === items.length && list.every((item, index) => item === items[index]);
}

/** Capture the descriptor that the current native extractor installed on this node. */
export function comfyNodeWidgetDescriptor(node: ComfyNode): PropertyDescriptor | undefined {
  return Object.getOwnPropertyDescriptor(node, 'widgets');
}

/** Reinstate the exact previous descriptor before running the native Vue extractor again. */
export function restoreComfyNodeWidgetDescriptor(
  node: ComfyNode,
  descriptor: PropertyDescriptor | undefined,
): void {
  if (descriptor) Object.defineProperty(node, 'widgets', descriptor);
  else if (!Reflect.deleteProperty(node, 'widgets'))
    throw new TypeError('Cannot restore native widget ownership before extraction.');
}

/** Capture whether assigning presentation widgets will shadow the native prototype. */
export function ownsComfyNodeWidgets(node: ComfyNode): boolean {
  return Object.hasOwn(node, 'widgets');
}

/** Restore items in place before invoking the host setter with its original array. */
export function restoreComfyNodeWidgets(
  node: ComfyNode,
  previous: ComfyWidget[] | undefined,
  items: readonly ComfyWidget[] | null,
): void {
  if (previous && items && !holdsSameWidgets(previous, items))
    previous.splice(0, previous.length, ...items);
  if (previous) setComfyNodeWidgets(node, previous);
  else deleteComfyNodeWidgets(node);
}

/** Capture the widget property mixed into Comfy's reversible face overrides, including inherited values. */
export function rememberComfyNodeWidgetProperty(node: ComfyNode): () => void {
  const owned = ownsComfyNodeWidgets(node);
  const value = comfyNodeWidgets(node);
  const items = hasComfyNodeWidgets(node) ? [...comfyNodeWidgets(node)] : undefined;
  return () => {
    if (items && Array.isArray(value) && !holdsSameWidgets(value, items))
      value.splice(0, value.length, ...items);
    if (Array.isArray(value)) setComfyNodeWidgets(node, value);
    else if (comfyWidgetView(node)) deleteComfyNodeWidgets(node);
    else Reflect.set(node, 'widgets', value);
    if (!owned) Reflect.deleteProperty(node, 'widgets');
  };
}
