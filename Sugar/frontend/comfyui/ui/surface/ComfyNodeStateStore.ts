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
import { mountedVueApplication, vueMountById } from '../core/ComfyVueMount.js';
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

/**
 * Capture the mounted card owner once. A warm check reads only the mount, its application and
 * the current Pinia entry, including an in-place replacement of the store's lookup function.
 */
export function currentComfyNodeHost(document: Document): () => boolean {
  const root = vueMountById(document);
  const app = root && mountedVueApplication(root);
  const store = mountedComfyStore(root, 'nodeData');
  const lookup = isRecord(store) ? store.getGraphNodesFor : null;
  return () =>
    vueMountById(document) === root &&
    (root && mountedVueApplication(root)) === app &&
    mountedComfyStore(root, 'nodeData') === store &&
    (!isRecord(store) || store.getGraphNodesFor === lookup);
}

/** The id of the root graph the mounted canvas shows, as Comfy's own canvas store states it. */
export function comfyRootGraphId(document: Document): unknown {
  const store = mountedComfyStore(vueMountById(document), 'canvas');
  return isRecord(store) ? (store.rootGraphId ?? null) : null;
}

/** Resolve the mounted application's lookup, or null when this Comfy keeps no node data store. */
export function comfyNodeStateLookup(document: Document): ComfyNodeStateLookup | null {
  const store = mountedComfyStore(vueMountById(document), 'nodeData');
  if (!isRecord(store) || typeof store.getGraphNodesFor !== 'function') return null;
  const lookup = store.getGraphNodesFor;
  return (rootGraphId, owningGraphId) =>
    Reflect.apply(lookup, store, [rootGraphId, owningGraphId]) as unknown;
}

const DETACHED_GRAPH = 'sugarcubes-presentation';
const detachedStates = new WeakMap<UnknownRecord, UnknownRecord>();

/**
 * The same node state under a graph Comfy cannot find.
 *
 * Comfy's field list draws only the stored fields that are in the live node's field list, and
 * draws stored fields as they are when it finds no live node. A field SugarCubes presents on a
 * card without adding it to the graph node is stored but not in that list, so its list is given
 * the node's state under a graph id that resolves to no graph.
 */
export function detachedComfyNodeState(state: UnknownRecord): UnknownRecord {
  let copy = detachedStates.get(state);
  if (!copy) {
    const detached: UnknownRecord = {};
    for (const key of Object.keys(state)) {
      if (key === 'graphId') continue;
      Object.defineProperty(detached, key, { enumerable: true, get: () => state[key] });
    }
    Object.defineProperty(detached, 'graphId', { enumerable: true, value: DETACHED_GRAPH });
    detachedStates.set(state, detached);
    copy = detached;
  }
  return copy;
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
