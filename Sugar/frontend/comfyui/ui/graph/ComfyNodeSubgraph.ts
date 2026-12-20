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
/** Read or rebind the nested graph currently attached to a mounted Comfy node. */
import { hasComfySubgraphOutputs } from './ComfySubgraphPorts.js';
import { isRecord, type UnknownRecord } from '../types/common.js';
import type { ComfyNode } from '../types/graph.js';

/** Re-read the node property and retain the precise definition type of a known wrapper. */
export function nativeNodeSubgraph<Node extends { subgraph?: unknown }>(
  node: Node,
): Node['subgraph'] {
  return node.subgraph;
}

/** Narrow the mounted node while leaving the next read live for proxies and replaced definitions. */
export function hasNativeNodeSubgraph<Node extends { subgraph?: unknown }>(
  node: Node,
): node is Node & { subgraph: UnknownRecord } {
  return isRecord(nativeNodeSubgraph(node));
}

/** Inspect the current boundary outputs, retaining the live graph for the caller's next read. */
export function hasNativeSubgraphOutputs<Node extends { subgraph: UnknownRecord }>(
  node: Node,
): node is Node & { subgraph: { outputs: unknown[] } } {
  return hasComfySubgraphOutputs(nativeNodeSubgraph(node));
}

/** Legacy card measurement also recognizes an inherited or explicitly empty graph property. */
export function hasNativeSubgraphProperty(node: ComfyNode): boolean {
  return 'subgraph' in node;
}

/** Trigger the native definition setter before the wrapper rebinds its promoted slots. */
export function setNativeNodeSubgraph(node: ComfyNode, definition: object): void {
  node.subgraph = definition;
}

interface NativeSubgraphMethod {
  isSubgraphNode(): unknown;
}

/** Read the optional method exactly as Comfy presents it, including truthy non-boolean results. */
export function optionalNativeSubgraphFlag(node: ComfyNode): unknown {
  return node.isSubgraphNode?.();
}

/** Check availability without retaining a method the caller will read again after other validation. */
export function hasNativeSubgraphMethod(node: object): node is NativeSubgraphMethod {
  return typeof Reflect.get(node, 'isSubgraphNode') === 'function';
}

/** Invoke the freshly read required method using its own call property and the original node. */
export function callNativeSubgraphMethod(node: NativeSubgraphMethod): boolean {
  return node.isSubgraphNode.call(node) === true;
}

/** Placement and menu eligibility retain the first callable and require the literal true result. */
export function capturedNativeSubgraphMatch(node: object): boolean {
  const predicate: unknown = Reflect.get(node, 'isSubgraphNode');
  return typeof predicate === 'function' && predicate.call(node) === true;
}

/** A validated native predicate can change before invocation. Preserve direct and Function.call dispatch. */
export function recheckedNativeSubgraphMatch(node: object, invocation: 'direct' | 'call'): boolean {
  if (!hasNativeSubgraphMethod(node)) return false;
  return invocation === 'direct' ? node.isSubgraphNode() === true : callNativeSubgraphMethod(node);
}

/** Refresh the current native slot bindings after a copied definition is assigned or restored. */
export function rebindCopiedSubgraphSlots(node: ComfyNode): void {
  const rebind: unknown = Reflect.get(node, '_internalConfigureAfterSlots');
  if (typeof rebind === 'function') {
    rebind.call(node);
    return;
  }
  const rebuild: unknown = isRecord(node) ? node.rebuildInputWidgetBindings : undefined;
  if (typeof rebuild === 'function') rebuild.call(node);
}
