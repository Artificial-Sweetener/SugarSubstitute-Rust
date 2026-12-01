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
/** Access the live property record shared by LiteGraph nodes and native subgraph wrappers. */
import type { UnknownRecord } from '../types/common.js';
import type { ComfyNode } from '../types/graph.js';

/** Read a required node and retain nullish or replaced contents for this operation. */
export function comfyNodeProperties(node: ComfyNode): UnknownRecord | undefined {
  return node.properties;
}

/** Tolerate an absent node only on paths where the original access was optional. */
export function optionalComfyNodeProperties(
  node: ComfyNode | null | undefined,
): UnknownRecord | undefined {
  return node?.properties;
}

/** Re-read the record after validation or assignment, including a replacement installed by a native setter. */
export function establishedComfyNodeProperties(node: ComfyNode): UnknownRecord {
  return (node as Required<Pick<ComfyNode, 'properties'>>).properties;
}

/** Re-read a field whose live value the caller has just checked, including any host getter replacement. */
export function rereadComfyNodeText(node: ComfyNode, key: string): string {
  return establishedComfyNodeProperties(node)[key] as string;
}

/** Replace the entire native record, retaining the supplied object identity. */
export function replaceComfyNodeProperties(node: ComfyNode, properties: UnknownRecord): void {
  node.properties = properties;
}
