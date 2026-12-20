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
/** Read the mutation capabilities required by native graph observation and Cube construction. */
import { requireLiveGraphMethod } from './ComfyGraphMethod.js';
import { capturedNativeSubgraphMatch, nativeNodeSubgraph } from './ComfyNodeSubgraph.js';
import { nativeGraphNodes } from './GraphQuery.js';
import { isRecord, type UnknownRecord } from '../types/common.js';

interface NativeTopologyMethods {
  add?: unknown;
  remove?: unknown;
}

/** Probe insertion first. A missing insertion method leaves the removal getter untouched. */
export function hasNativeGraphTopology(graph: NativeTopologyMethods | UnknownRecord): boolean {
  return typeof graph.add === 'function' && typeof graph.remove === 'function';
}

/** Recognize the truthy topology surface accepted by the native Overrides placement. */
export function exposesNativeGraphPlacement<T extends NativeTopologyMethods>(
  graph: T | null | undefined,
): graph is T & { add: NonNullable<T['add']>; remove: NonNullable<T['remove']> } {
  return Boolean(graph?.add && graph.remove);
}

/** Check only the insertion capability when authoring a draft. */
export function supportsNativeGraphInsertion<T extends NativeTopologyMethods | UnknownRecord>(
  graph: T | undefined,
): graph is T & { add: (...args: never[]) => unknown } {
  return typeof graph?.add === 'function';
}

/** Check removal independently before clearing the active Cube. */
export function supportsNativeGraphRemoval(graph: NativeTopologyMethods): boolean {
  return typeof graph.remove === 'function';
}

interface InsertableGraph<Item> {
  add?(item: Item): unknown;
}

interface RemovableGraph<Item> {
  remove?(item: Item): unknown;
}

/** Invoke the current insertion method on its graph, preserving a missing-method failure. */
export function insertNativeGraphItem<Item>(
  graph: Required<InsertableGraph<Item>>,
  item: Item,
): void {
  graph.add(item);
}

/** Insert a managed group if the graph supplies its native method. */
export function optionallyInsertNativeGraphItem<Item>(
  graph: InsertableGraph<Item>,
  item: Item,
): void {
  graph.add?.(item);
}

/** Invoke the current removal method on its graph, preserving a missing-method failure. */
export function removeNativeGraphItem<Item>(
  graph: Required<RemovableGraph<Item>>,
  item: Item,
): void {
  graph.remove(item);
}

/** Remove a stale node or group if the graph still supplies its native method. */
export function optionallyRemoveNativeGraphItem<Item>(
  graph: RemovableGraph<Item>,
  item: Item,
): void {
  graph.remove?.(item);
}

/** Validate both root methods on binding and resolve each again when its hook chain is invoked. */
export function bindNativeGraphTopology(graph: UnknownRecord) {
  return {
    add: requireLiveGraphMethod(graph, 'add'),
    remove: requireLiveGraphMethod(graph, 'remove'),
  };
}

/** Comfy's removal option that keeps the subgraph definitions a removed node references. */
const RETAINED_DEFINITIONS = Object.freeze({ preserveSubgraphDefinitions: true });

/** Older hosts drop the last reference during removal, even when retention is requested. */
export function captureDefinitionForRollback(graph: UnknownRecord, node: object) {
  const registry = graph.subgraphs;
  if (!(registry instanceof Map)) return null;
  const definition = nodeDefinition(node);
  if (!definition || registry.get(definition.id) !== definition) return null;
  const id = definition.id;
  return () => {
    if (graph.subgraphs !== registry || (registry.has(id) && registry.get(id) !== definition))
      throw new Error('The removed Cube definition has been replaced.');
    if (!registry.has(id)) registry.set(id, definition);
  };
}

/**
 * Remove a node while keeping the subgraph definitions it references.
 *
 * Comfy releases a definition, and unregisters the state of every node inside it, when its last
 * instance leaves the graph. A removal its transaction may still roll back keeps them, or the
 * restored node returns with a definition whose nodes Comfy no longer renders. Hosts without the
 * option ignore it.
 */
export function removeNativeNodeRetainingDefinitions(
  remove: (...args: unknown[]) => unknown,
  node: object,
): void {
  remove(node, RETAINED_DEFINITIONS);
}

/**
 * Release the definitions that finally removed nodes left without a live instance.
 *
 * This is the release Comfy performs inside its own removal: a removed node's definition, and the
 * definitions nested in it, go unless a node still in the root graph's tree uses them. Hosts that
 * release definitions during removal itself offer no release method and need nothing more.
 */
export function releaseUnusedNativeDefinitions(
  graph: UnknownRecord,
  removed: readonly object[],
): void {
  const release: unknown = graph.releaseSubgraphs;
  const registered: unknown = graph.subgraphs;
  if (typeof release !== 'function' || !(registered instanceof Map)) return;
  const live = liveDefinitionIds(graph);
  const visited = new Set<unknown>();
  const removedTree: UnknownRecord[] = [];
  for (const node of removed) {
    const definition = nodeDefinition(node);
    if (definition) collectDefinitionsPostOrder(definition, visited, removedTree);
  }
  const unused = removedTree.filter(
    (definition) => !live.has(definition.id) && registered.get(definition.id) === definition,
  );
  if (unused.length) Reflect.apply(release, graph, [unused]);
}

/** Read the definition a subgraph node instantiates. */
function nodeDefinition(node: object): UnknownRecord | null {
  if (!capturedNativeSubgraphMatch(node)) return null;
  const definition: unknown = nativeNodeSubgraph(node as { subgraph?: unknown });
  return isRecord(definition) ? definition : null;
}

/** Collect the ids of every definition a node in the root graph's tree instantiates. */
function liveDefinitionIds(root: UnknownRecord): Set<unknown> {
  const live = new Set<unknown>();
  const pending: UnknownRecord[] = [root];
  for (let graph = pending.shift(); graph; graph = pending.shift()) {
    const nodes: unknown = nativeGraphNodes(graph as { _nodes?: unknown });
    for (const node of Array.isArray(nodes) ? nodes : []) {
      const definition = isRecord(node) ? nodeDefinition(node) : null;
      if (!definition || live.has(definition.id)) continue;
      live.add(definition.id);
      pending.push(definition);
    }
  }
  return live;
}

/** List a definition after the definitions nested in it, as Comfy releases them. */
function collectDefinitionsPostOrder(
  definition: UnknownRecord,
  visited: Set<unknown>,
  result: UnknownRecord[],
): void {
  if (visited.has(definition.id)) return;
  visited.add(definition.id);
  const nodes: unknown = nativeGraphNodes(definition as { _nodes?: unknown });
  for (const node of Array.isArray(nodes) ? nodes : []) {
    const nested = isRecord(node) ? nodeDefinition(node) : null;
    if (nested) collectDefinitionsPostOrder(nested, visited, result);
  }
  result.push(definition);
}

/** Read the current insertion callable for reflective host invocation after node construction. */
export function nativeGraphInsertion(graph: { add: (...args: never[]) => unknown }) {
  return graph.add;
}
