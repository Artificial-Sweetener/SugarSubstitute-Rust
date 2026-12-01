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
/** Read live LiteGraph subgraph registries used during traversal and widget restoration. */
import type { UnknownRecord } from '../types/common.js';

/** Read definitions held by the graph's native backing map. */
export function nativeSubgraphDefinitions(
  graph: UnknownRecord | null | undefined,
): ReadonlyMap<unknown, unknown> | null {
  const definitions = graph?._subgraphs;
  return definitions instanceof Map ? definitions : null;
}

/** Restore widgets from the public registry when supplied, including an empty registry. */
export function registeredSubgraphDefinitions(
  graph: UnknownRecord | null | undefined,
): ReadonlyMap<unknown, unknown> | null {
  const definitions = graph?.subgraphs ?? nativeSubgraphDefinitions(graph);
  return definitions instanceof Map ? definitions : null;
}
