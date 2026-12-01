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
/** Read LiteGraph node socket collections with their original identity and host access timing. */
import type { ComfyNode } from '../types/graph.js';

interface NativeNodeSockets {
  inputs?: unknown;
  outputs?: unknown;
}

/** Read the live ordered input slots, preserving the host's declared collection shape. */
export function comfyNodeInputs<Node extends NativeNodeSockets>(node: Node): Node['inputs'] {
  return node.inputs;
}

/** Read the live ordered output slots, including an absent or replaced collection. */
export function comfyNodeOutputs<Node extends NativeNodeSockets>(node: Node): Node['outputs'] {
  return node.outputs;
}

/** Resolve input slots after a node lookup that may miss. */
export function optionalComfyNodeInputs<Node extends NativeNodeSockets>(
  node: Node | null | undefined,
): Node['inputs'] | undefined {
  return node?.inputs;
}

/** Resolve output slots after a node lookup that may miss. */
export function optionalComfyNodeOutputs<Node extends NativeNodeSockets>(
  node: Node | null | undefined,
): Node['outputs'] | undefined {
  return node?.outputs;
}

/** Validate native inputs before a consumer reads the live getter again. */
export function hasComfyNodeInputs<Node extends NativeNodeSockets>(
  node: Node,
): node is Node & { inputs: NonNullable<Node['inputs']> & unknown[] } {
  return Array.isArray(comfyNodeInputs(node));
}

/** Validate native outputs before a consumer reads the live getter again. */
export function hasComfyNodeOutputs<Node extends NativeNodeSockets>(
  node: Node,
): node is Node & { outputs: NonNullable<Node['outputs']> & unknown[] } {
  return Array.isArray(comfyNodeOutputs(node));
}

/** A live connectable node exposes inputs before outputs. Stop at the first unusable list. */
export function hasComfyNodeSockets(node: NativeNodeSockets): boolean {
  return hasComfyNodeInputs(node) && hasComfyNodeOutputs(node);
}

/** An unsupported input collection supplies an empty array. Read a valid getter again for its current slots. */
export function checkedComfyNodeInputs(node: ComfyNode) {
  return hasComfyNodeInputs(node) ? comfyNodeInputs(node) : [];
}

/** A native virtual override node starts with two fresh socket lists assigned in order. */
export function clearComfyNodeSockets(node: ComfyNode): void {
  node.inputs = [];
  node.outputs = [];
}
