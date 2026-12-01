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
/** Resolve the live graph containing a native node, including attachment changes on workflow reload. */
import { isRecord, type UnknownRecord } from '../types/common.js';
import type { ComfyNode } from '../types/graph.js';

/** Read once at the point of use. Detached nodes may expose null or omit the graph. */
export function comfyNodeGraph(node: ComfyNode): ComfyNode['graph'] {
  return node.graph;
}

/** A proximity match may be missing either endpoint while the graph is changing. */
export function optionalComfyNodeGraph(node: ComfyNode | null | undefined): ComfyNode['graph'] {
  return node == null ? undefined : comfyNodeGraph(node);
}

/** Seed editing validates the first lookup and consumes the graph currently installed on the second. */
export function checkedComfyNodeGraph(node: UnknownRecord): UnknownRecord {
  return isRecord(node.graph) ? node.graph : {};
}
