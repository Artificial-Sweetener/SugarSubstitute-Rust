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
/** Own native Cube copy registration, disposal and host type unregistration. */
import type { CubeRuntimeGraph } from '../ComfyCubeRuntimeGraphBoundary.js';
import type { UnknownRecord } from '../../types/common.js';

interface NativeTypeRegistry extends UnknownRecord {
  unregisterNodeType?: unknown;
}

/** Remove a stale catalog type with the callable supplied by the current registry. */
export function unregisterNativePickerType(
  registry: NativeTypeRegistry | null,
  type: string,
): void {
  const unregister = registry?.unregisterNodeType;
  if (typeof unregister === 'function') unregister.call(registry, type);
}

/** Remove an allocated native definition and its registered node type together. */
export function discardNativeCubeDefinition(
  graph: Pick<CubeRuntimeGraph, 'subgraphs'>,
  liteGraph: NativeTypeRegistry,
  id: string,
): void {
  graph.subgraphs.delete(id);
  if (typeof liteGraph.unregisterNodeType === 'function')
    liteGraph.unregisterNodeType.call(liteGraph, id);
}

/** Validate the current factory and reserve the new identity for rollback before dispatch. */
export function registerNativeCubeCopy(
  graph: object,
  prepare: () => UnknownRecord,
  createId: () => string,
  created: string[],
) {
  const registry: unknown = Reflect.get(graph, 'subgraphs');
  if (!(registry instanceof Map) || typeof Reflect.get(graph, 'createSubgraph') !== 'function')
    throw new TypeError('Comfy native definition isolation is unavailable for copied Cubes.');
  const data = prepare();
  const id = createId().trim();
  const create: unknown = Reflect.get(graph, 'createSubgraph');
  if (typeof create !== 'function' || Reflect.get(graph, 'subgraphs') !== registry)
    throw new TypeError('Comfy definition registration changed while preparing a copy.');
  if (!id || registry.has(id)) throw new Error('Copied Cube definition identity is unavailable.');
  data.id = id;
  created.push(id);
  const definition: unknown = create.call(graph, data);
  return { definition, data, id };
}
