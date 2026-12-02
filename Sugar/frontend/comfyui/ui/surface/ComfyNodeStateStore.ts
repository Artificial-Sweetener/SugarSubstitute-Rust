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
/** Read a node's render state from the store Comfy's Nodes 2.0 renderer draws from. */
import { comfyGraphId } from '../graph/ComfyGraphIdentity.js';
import { comfyWidgetType } from '../graph/ComfyWidgetType.js';
import { mountedComfyStore } from '../core/ComfyPiniaStores.js';
import { vueMountById } from '../core/ComfyVueMount.js';
import { comfyNodeGraph } from '../graph/ComfyNodeGraph.js';
import { comfyNodeId } from '../graph/ComfyNodeIdentity.js';
import { notifyComfyWidgetValue } from '../graph/ComfyWidgetChange.js';
import { comfyNodeWidgets, comfyWidgetName } from '../graph/ComfyNodeWidgets.js';
import { comfyWidgetOptions } from '../graph/ComfyWidgetOptions.js';
import { assignComfyWidgetValue, comfyWidgetValue } from '../graph/ComfyWidgetValue.js';
import { isRecord, type UnknownRecord } from '../types/common.js';
import type { ComfyNode, ComfyWidget } from '../types/graph.js';

/** List the states one owning graph registered under its root workflow. */
export type ComfyNodeStateLookup = (rootGraphId: unknown, owningGraphId: unknown) => unknown;

/** Resolve the mounted application's lookup, or null when this Comfy keeps no node data store. */
export function comfyNodeStateLookup(document: Document): ComfyNodeStateLookup | null {
  const store = mountedComfyStore(vueMountById(document), 'nodeData');
  if (!isRecord(store) || typeof store.getGraphNodesFor !== 'function') return null;
  const lookup = store.getGraphNodesFor;
  return (rootGraphId, owningGraphId) =>
    Reflect.apply(lookup, store, [rootGraphId, owningGraphId]) as unknown;
}

/** Return the state Comfy registered for this exact node in its owning graph. */
export function registeredComfyNodeState(
  lookup: ComfyNodeStateLookup,
  node: ComfyNode,
): UnknownRecord | null {
  const graph = comfyNodeGraph(node);
  if (!graph) return null;
  const root: unknown = Reflect.get(graph, 'rootGraph');
  const states = lookup(
    isRecord(root) ? comfyGraphId(root) : comfyGraphId(graph),
    comfyGraphId(graph),
  );
  if (!Array.isArray(states)) return null;
  return (
    states.find(
      (state): state is UnknownRecord => isRecord(state) && state.id === comfyNodeId(node),
    ) ?? null
  );
}

/**
 * Describe a node's live fields as plain records.
 *
 * Comfy's store-backed fields keep their name, type and value on a prototype, so copying one
 * loses them. SugarCubes' card readers identify, order and annotate fields from own properties.
 */
export function comfyNodeFieldRecords(node: ComfyNode): UnknownRecord[] {
  return (comfyNodeWidgets(node) ?? []).map((widget) => comfyFieldRecord(widget));
}

/** Keep a field whose name survives copying as it is; describe a store-backed one as a plain record. */
export function copyableComfyField(widget: ComfyWidget): UnknownRecord {
  return Object.prototype.propertyIsEnumerable.call(widget, 'name')
    ? widget
    : comfyFieldRecord(widget);
}

function comfyFieldRecord(widget: ComfyWidget): UnknownRecord {
  return {
    name: comfyWidgetName(widget),
    type: comfyWidgetType(widget),
    value: comfyWidgetValue(widget),
    options: comfyWidgetOptions(widget),
    /** Write through the live field, then notify Comfy as its own controls do. */
    callback(value: unknown): void {
      assignComfyWidgetValue(widget, value);
      notifyComfyWidgetValue(widget, () => value);
    },
  };
}
