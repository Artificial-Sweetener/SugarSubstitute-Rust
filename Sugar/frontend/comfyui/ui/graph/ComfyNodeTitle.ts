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
/** Keep the graph-local label separate from shared definitions and instance metadata. */
import type { ComfyNode } from '../types/graph.js';

/** Preserve absence, empty text and the native getter's exact value. */
export function comfyNodeTitle(node: ComfyNode): string | undefined {
  return node.title;
}

/** Assign through the native title setter, including when restoring an empty label. */
export function setComfyNodeTitle(node: ComfyNode, title: string): void {
  node.title = title;
}

/** Roll back a failed rename without creating a label on a previously untitled node. */
export function restoreComfyNodeTitle(node: ComfyNode, previous: string | undefined): void {
  if (previous === undefined) delete node.title;
  else setComfyNodeTitle(node, previous);
}

/** Dirty snapshots preserve the two native reads for string titles. */
export function snapshotComfyNodeTitle(node: ComfyNode): string {
  return typeof node.title === 'string' ? node.title : '';
}
