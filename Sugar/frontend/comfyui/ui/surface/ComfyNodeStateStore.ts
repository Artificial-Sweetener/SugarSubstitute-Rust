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
import { captureGraphNodeReader } from '../graph/GraphQuery.js';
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
export interface ComfyNodeStateLookup {
  (rootGraphId: unknown, owningGraphId: unknown): unknown;
  current(): boolean;
}

/**
 * Capture the mounted card owner once. A warm check reads only the mount, its application and
 * the current Pinia entry, including an in-place replacement of the store's lookup function.
 */
export function currentComfyNodeHost(document: Document): () => boolean {
  const root = vueMountById(document);
  const app = root && mountedVueApplication(root);
  const store = mountedComfyStore(root, 'nodeData');
  const lookup = isRecord(store) ? store.getGraphNodesFor : null;
  const values = mountedComfyStore(root, 'widgetValue');
  return () =>
    vueMountById(document) === root &&
    (root && mountedVueApplication(root)) === app &&
    mountedComfyStore(root, 'nodeData') === store &&
    mountedComfyStore(root, 'widgetValue') === values &&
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
  if (store == null) return null;
  const current = currentComfyNodeHost(document);
  const installed = () =>
    isRecord(store) &&
    store.$id === 'nodeData' &&
    typeof store.ownsNode === 'function' &&
    typeof store.getGraphNodesFor === 'function';
  // An invalid registered store cannot authorize a search for a legacy extraction function.
  if (!installed() || !isRecord(store) || typeof store.getGraphNodesFor !== 'function')
    return Object.assign(() => null, { current: () => false });
  const lookup = store.getGraphNodesFor;
  const valid = () => current() && installed();
  return Object.assign(
    (rootGraphId: unknown, owningGraphId: unknown): unknown =>
      valid() ? Reflect.apply(lookup, store, [rootGraphId, owningGraphId]) : null,
    { current: valid },
  );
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
  const owner = comfyGraphId(graph);
  const workflow = isRecord(root) ? comfyGraphId(root) : owner;
  const id = comfyNodeId(node);
  if (owner == null || workflow == null || id == null || !lookup.current()) return null;
  const read = captureGraphNodeReader(graph);
  if (!read || read(id) !== node) return null;
  const states = lookup(workflow, owner);
  if (!Array.isArray(states)) return null;
  let result: UnknownRecord | null = null;
  for (const state of states) {
    if (!isRecord(state) || state.id !== id) continue;
    if (state.graphId !== owner || (result && result !== state)) return null;
    result = state;
  }
  return lookup.current() &&
    comfyNodeGraph(node) === graph &&
    comfyNodeId(node) === id &&
    captureGraphNodeReader(graph)?.(id) === node
    ? result
    : null;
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
