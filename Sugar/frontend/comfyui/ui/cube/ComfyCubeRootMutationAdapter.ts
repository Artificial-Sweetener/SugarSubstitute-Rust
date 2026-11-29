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
/** Adapt Comfy's root graph to the shared native Cube mutation contract. */

import { requireGraphLinkReader } from '../graph/GraphQuery.js';
import { bindNativeGraphTopology } from '../graph/ComfyGraphTopology.js';
import { requireLiveGraphMethod } from '../graph/ComfyGraphMethod.js';
import type { UnknownRecord } from '../types/common.js';
import type { ComfyLink, GraphId } from '../types/graph.js';
import type { CubeNode } from './node/ComfyCubeNodeFactory.js';

/** Centralize validated root insertion, removal, node lookup, and link lookup. */
export class ComfyCubeRootMutationAdapter {
  readonly #add: (...args: unknown[]) => unknown;
  readonly #remove: (...args: unknown[]) => unknown;
  readonly #getNodeById: (...args: unknown[]) => unknown;
  readonly #getLink: (id: GraphId) => ComfyLink | null;

  /** Bind one graph while allowing its native lifecycle hooks to attach and retire. */
  constructor(graph: UnknownRecord) {
    const topology = bindNativeGraphTopology(graph);
    this.#add = topology.add;
    this.#remove = topology.remove;
    this.#getNodeById = requireLiveGraphMethod(graph, 'getNodeById');
    this.#getLink = requireGraphLinkReader(graph);
  }

  /** Insert one native Cube node into the authoritative root graph. */
  add(node: CubeNode): void {
    this.#add(node);
  }

  /** Remove one native Cube node from the authoritative root graph. */
  remove(node: CubeNode): void {
    this.#remove(node);
  }

  /** Return a root node without imposing Cube identity on the lookup result. */
  getNodeById(id: GraphId): unknown {
    return this.#getNodeById(id);
  }

  /** Return one normalized Comfy link record. */
  getLink(id: GraphId): ComfyLink | null {
    return this.#getLink(id);
  }
}
