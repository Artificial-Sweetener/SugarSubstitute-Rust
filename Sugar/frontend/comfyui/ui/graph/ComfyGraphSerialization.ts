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
/** Serialize the workflow through the method belonging to the graph selected for this request. */
import type { ComfyGraph } from '../types/graph.js';

/** Native relation projection can run before a document is ready. */
export function optionalComfyGraphSnapshot(graph: ComfyGraph | null | undefined): unknown {
  return graph?.serialize?.();
}

/** A direct queue request requires serialization before assembling its stack and payload. */
export function requireComfyGraphSerializer(graph: ComfyGraph): () => unknown {
  const serialize = graph.serialize;
  if (typeof serialize !== 'function')
    throw new TypeError('The active Comfy graph cannot be serialized.');
  return () => serialize.call(graph);
}
