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
/** Read the identity Comfy gives a root workflow graph or a subgraph. */
import type { ComfyGraph } from '../types/graph.js';

/** Read once at the point of use; a graph that is still loading may not have an identity yet. */
export function comfyGraphId(graph: ComfyGraph): ComfyGraph['id'] {
  return graph.id;
}
/** Read the identity of a node's graph when the node may be detached. */
export function optionalComfyGraphId(graph: ComfyGraph | null | undefined): ComfyGraph['id'] {
  return graph == null ? undefined : comfyGraphId(graph);
}
