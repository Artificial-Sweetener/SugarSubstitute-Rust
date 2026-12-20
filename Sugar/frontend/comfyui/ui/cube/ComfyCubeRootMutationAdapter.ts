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

import { requireGraphLinkReader, requireGraphNodeReader } from '../graph/GraphQuery.js';
import {
  bindNativeGraphTopology,
  captureDefinitionForRollback,
  releaseUnusedNativeDefinitions,
  removeNativeNodeRetainingDefinitions,
} from '../graph/ComfyGraphTopology.js';
import type { UnknownRecord } from '../types/common.js';
import type { ComfyLink, GraphId } from '../types/graph.js';
import type { CubeNode } from './node/ComfyCubeNodeFactory.js';

/** Centralize validated root insertion, removal, node lookup, and link lookup. */
export class ComfyCubeRootMutationAdapter {
  readonly #add: (...args: unknown[]) => unknown;
  readonly #remove: (...args: unknown[]) => unknown;
  readonly #getNodeById: (id: GraphId) => unknown;
  readonly #getLink: (id: GraphId) => ComfyLink | null;
  readonly #graph: UnknownRecord;
  readonly #restore = new WeakMap<CubeNode, () => void>();
  #retired = false;

  /** Bind one graph while allowing its native lifecycle hooks to attach and retire. */
  constructor(
    graph: UnknownRecord,
    private readonly presentedGraph: () => unknown = () => graph,
  ) {
    const topology = bindNativeGraphTopology(graph);
    this.#add = topology.add;
    this.#remove = topology.remove;
    this.#getNodeById = requireGraphNodeReader(graph);
    this.#getLink = requireGraphLinkReader(graph);
    this.#graph = graph;
  }

  /**
   * Refuse every later lookup and change: the runtime that owned this graph was released, and the
   * graph may now be another open workflow's document or no document at all.
   */
  retire(): void {
    this.#retired = true;
  }

  /** Require the inverse operation as well as the forward one before opening a reversible edit. */
  assertReversibleTopology(): void {
    this.#requireCurrent();
    bindNativeGraphTopology(this.#graph);
    requireGraphNodeReader(this.#graph);
    requireGraphLinkReader(this.#graph);
  }

  /** Insert one native Cube node into the authoritative root graph. */
  add(node: CubeNode): void {
    this.#requireCurrent();
    this.#restore.get(node)?.();
    this.#restore.delete(node);
    this.#add(node);
  }

  /**
   * Remove one native Cube node from the authoritative root graph, keeping its definition.
   *
   * Every Cube removal belongs to a transaction that may restore the node, so the definition stays
   * until the transaction calls {@link releaseDefinitions} for the removals it made final.
   */
  remove(node: CubeNode): void {
    this.#requireCurrent();
    const restore = captureDefinitionForRollback(this.#graph, node);
    if (restore) this.#restore.set(node, restore);
    removeNativeNodeRetainingDefinitions(this.#remove, node);
  }

  /** Release the definitions that finally removed Cubes left without a live instance. */
  releaseDefinitions(nodes: readonly CubeNode[]): void {
    this.#requireCurrent();
    releaseUnusedNativeDefinitions(this.#graph, nodes);
    for (const node of nodes) this.#restore.delete(node);
  }

  /** Return a root node without imposing Cube identity on the lookup result. */
  getNodeById(id: GraphId): unknown {
    this.#requireCurrent();
    return this.#getNodeById(id);
  }

  /** Return one normalized Comfy link record. */
  getLink(id: GraphId): ComfyLink | null {
    this.#requireCurrent();
    return this.#getLink(id);
  }

  /** Throw before any graph contact once the adapter is retired. */
  #requireCurrent(): void {
    if (!this.#retired && this.presentedGraph() !== this.#graph) this.retire();
    if (this.#retired)
      throw new Error(
        'The Comfy root graph of this Cube runtime was replaced; the change was not made.',
      );
  }
}
