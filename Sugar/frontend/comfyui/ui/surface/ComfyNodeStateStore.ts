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
import { mountedComfyStore } from '../core/ComfyPiniaStores.js';
import { vueMountById } from '../core/ComfyVueMount.js';
import { comfyNodeGraph } from '../graph/ComfyNodeGraph.js';
import { isRecord, type UnknownRecord } from '../types/common.js';
import type { ComfyNode } from '../types/graph.js';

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
  const states = lookup(isRecord(root) ? root.id : graph.id, graph.id);
  if (!Array.isArray(states)) return null;
  return (
    states.find((state): state is UnknownRecord => isRecord(state) && state.id === node.id) ?? null
  );
}
