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
import type { UnknownRecord } from '../types/common.js';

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

/** Read the current insertion callable for reflective host invocation after node construction. */
export function nativeGraphInsertion(graph: { add: (...args: never[]) => unknown }) {
  return graph.add;
}
