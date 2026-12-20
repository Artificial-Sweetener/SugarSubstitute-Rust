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
/** Preserve the native node type and registered class names used throughout the extension. */
import type { ComfyNode } from '../types/graph.js';

interface ComfyNodeClassFields {
  type?: unknown;
  class_type?: unknown;
}

/** Read only the workflow type, retaining an absent, empty or accessor-backed value. */
export function comfyNodeType<Node extends ComfyNodeClassFields>(node: Node): Node['type'] {
  return node.type;
}

/** Read the registered class independently when both names participate in matching. */
export function comfyNodeClassType<Node extends ComfyNodeClassFields>(
  node: Node,
): Node['class_type'] {
  return node.class_type;
}

/** Resolve the workflow type first, including a deliberately empty string. */
export function comfyWorkflowNodeType(node: ComfyNode): string | undefined {
  return node.type ?? node.class_type;
}

/** A missing type renders as an empty key in search results and loader catalogs. */
export function comfyWorkflowTypeName(node: ComfyNode): string {
  return comfyWorkflowNodeType(node) ?? '';
}

/** Native class semantics prefer the registered class even when the workflow type is present. */
export function registeredComfyClassName(node: ComfyNode): string {
  return node.class_type ?? node.type ?? '';
}

/** Return the registered class used by visual and prompt policies. */
export function trimmedComfyClassName(node: ComfyNode): string {
  return registeredComfyClassName(node).trim();
}

/** Only a truthy native workflow type can identify a Cube marker. */
export function hasComfyNodeType(
  node: ComfyNode | null | undefined,
): node is ComfyNode & { type: string } {
  return Boolean(node?.type);
}

/** Creation and visible titles fall back to the registered class for an empty workflow type. */
export function firstNonemptyComfyNodeType(node: ComfyNode): string | undefined {
  return node.type || node.class_type;
}

/** Surface inference skips whitespace-only names and re-reads a validated getter before trimming. */
export function surfaceComfyNodeClass(node: ComfyNode | null | undefined): string {
  if (typeof node?.type === 'string' && node.type.trim()) return node.type.trim();
  if (typeof node?.class_type === 'string' && node.class_type.trim()) return node.class_type.trim();
  return '';
}

/** Native control boundaries re-read a string workflow type and preserve its whitespace. */
export function comfyNodeTypeText(node: ComfyNode): string {
  return typeof node.type === 'string' ? node.type : '';
}

/** Preserve native type setters during subgraph cloning and node registration. */
export function setComfyNodeType(node: ComfyNode, type: string): void {
  node.type = type;
}

/** Capture the native value and ownership before a copied node takes its new definition type. */
export function captureNodeTypeRestoration(node: ComfyNode): () => void {
  const original = Object.getOwnPropertyDescriptor(node, 'type');
  const value = node.type;
  return () => {
    if (original && 'value' in original) {
      Object.defineProperty(node, 'type', original);
    } else if (!original && Object.hasOwn(node, 'type')) {
      delete node.type;
    } else if (node.type !== value) {
      if (!Reflect.set(node, 'type', value))
        throw new TypeError('Could not restore the native node type.');
    }
  };
}
