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
/** Read and assign Comfy's graph-local node identifier without coercing its storage type. */
import type { ComfyNode, GraphId } from '../types/graph.js';

/** Return the ID of the supplied native node or serialized node in its original representation. */
export function comfyNodeId<Node extends { id?: unknown }>(node: Node): Node['id'] {
  return node.id;
}

/** Preserve optional traversal when the host has no corresponding node. */
export function optionalComfyNodeId<Node extends { id?: unknown }>(
  node: Node | null | undefined,
): Node['id'] | undefined {
  return node?.id;
}

/** Authoring distinguishes absent IDs from inherited and deliberately empty ID properties. */
export function hasComfyNodeIdProperty<Node extends object>(
  node: Node,
): node is Node & { id: unknown } {
  return 'id' in node;
}

/** Narrow a known graph node while allowing the subsequent ID read to observe a replacement. */
export function hasComfyNodeId<Node extends { id?: unknown }>(
  node: Node,
): node is Node & { id: NonNullable<Node['id']> } {
  return comfyNodeId(node) != null;
}

/** String keys on mounted cards read once and use the empty string for a missing ID. */
export function comfyNodeIdText(node: ComfyNode): string {
  return String(comfyNodeId(node) ?? '');
}

/** Layout metadata accepts a missing node and re-reads a present ID before converting it. */
export function liveNodeIdText<Node extends { id?: unknown }>(
  node: Node | null | undefined,
): string {
  return node != null && hasComfyNodeId(node) ? String(comfyNodeId(node)) : '';
}

/** Assign the graph-local ID through the native setter during creation or cloning. */
export function setComfyNodeId(node: ComfyNode, id: GraphId): void {
  node.id = id;
}
