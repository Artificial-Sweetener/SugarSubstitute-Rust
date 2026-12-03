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
/** Scope native presentation widgets to projected cards without adding graph fields. */
import {
  comfyWidgetName,
  ownsComfyNodeWidgets,
  restoreComfyNodeWidgets,
  comfyNodeWidgets,
  setComfyNodeWidgets,
  deleteComfyNodeWidgets,
} from '../graph/ComfyNodeWidgets.js';
import type { ComfyNode, ComfyWidget } from '../types/graph.js';

const additions = new WeakMap<ComfyNode, Map<ComfyWidget, string | null>>();

/** Retain a presentation widget with optional placement before an existing graph field. */
export function registerNativePresentationWidget(
  node: ComfyNode,
  widget: ComfyWidget,
  beforeField: string | null = null,
): () => void {
  let widgets = additions.get(node);
  if (!widgets) {
    widgets = new Map();
    additions.set(node, widgets);
  }
  widgets.set(widget, beforeField);
  return () => {
    widgets.delete(widget);
    if (!widgets.size) additions.delete(node);
  };
}

/** Read actual graph fields even while a synchronous renderer temporarily borrows presentation additions. */
export function nativeGraphWidgets(node: ComfyNode): ComfyWidget[] {
  const presentation = additions.get(node);
  return (comfyNodeWidgets(node) ?? []).filter((widget) => !presentation?.has(widget));
}

/** Resolve presentation additions before their optional native field anchor without changing graph order. */
export function nativePresentationWidgets(node: ComfyNode): ComfyWidget[] {
  const widgets = [...new Set(nativeGraphWidgets(node))];
  for (const [widget, beforeField] of additions.get(node) ?? []) {
    const index = beforeField
      ? widgets.findIndex((item) => comfyWidgetName(item) === beforeField)
      : -1;
    if (index < 0) widgets.push(widget);
    else widgets.splice(index, 0, widget);
  }
  return widgets;
}

/** Expose additions synchronously to Comfy's extractor, then restore the exact live widget list. */
export function withNativePresentationWidgets<Result>(
  node: ComfyNode,
  operation: () => Result,
): Result {
  if (!additions.get(node)?.size) return operation();
  const owned = ownsComfyNodeWidgets(node),
    previous = comfyNodeWidgets(node),
    items = previous ? [...previous] : null;
  setComfyNodeWidgets(node, nativePresentationWidgets(node));
  try {
    return operation();
  } finally {
    restoreComfyNodeWidgets(node, previous, items);
    if (!owned) deleteComfyNodeWidgets(node);
  }
}

/** A node's presentation additions, each with the graph field it is placed before, in order. */
export function nativePresentationAdditions(
  node: ComfyNode,
): readonly { readonly widget: ComfyWidget; readonly beforeField: string | null }[] {
  return [...(additions.get(node) ?? [])].map(([widget, beforeField]) => ({ widget, beforeField }));
}
