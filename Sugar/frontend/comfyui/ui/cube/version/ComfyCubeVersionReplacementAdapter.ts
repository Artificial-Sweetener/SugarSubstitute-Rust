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
/** Replace one live Cube node while preserving compatible external graph connections. */

import { comfyNodeId } from '../../graph/ComfyNodeIdentity.js';
import { comfySocketName } from '../../graph/ComfySocketName.js';
import { comfyNodeInputs, comfyNodeOutputs } from '../../graph/ComfyNodeSockets.js';
import {
  hasCurrentComfySocketLink,
  comfySocketLink,
  comfySocketLinks,
} from '../../graph/ComfySocketLinks.js';
import type { ComfyCubeRootMutationAdapter } from '../ComfyCubeRootMutationAdapter.js';
import type { CubePlacementHistory } from '../CubePlacementService.js';
import type { CubeNode } from '../node/ComfyCubeNodeFactory.js';
import { readInstanceId, type CubeNodeCatalog } from '../node/CubeNodeCatalog.js';
import type { NativeCubeConnection } from '../graph/NativeCubeConnections.js';
import { readNativeCubeConnection } from '../graph/NativeCubeConnections.js';
import type { CubeVersionBoundaryMap } from './CubeVersionBoundaryMap.js';

export interface CubeReplacementSelection {
  replace(source: CubeNode, target: CubeNode): void;
}

export interface CubeVersionReplacementRequest {
  source: CubeNode;
  target: CubeNode;
  sourceBoundaries: CubeVersionBoundaryMap;
  targetBoundaries: CubeVersionBoundaryMap;
}

/** Own the single history boundary, rollback, catalog, selection, and reconnection mutation. */
export class ComfyCubeVersionReplacementAdapter {
  readonly #graph: ComfyCubeRootMutationAdapter;
  readonly #catalog: CubeNodeCatalog;
  readonly #history: CubePlacementHistory;
  readonly #selection: CubeReplacementSelection;
  readonly #logger: Pick<Console, 'error'>;

  /** Bind graph mutation collaborators without taking version or transfer policy. */
  constructor(options: {
    graph: ComfyCubeRootMutationAdapter;
    catalog: CubeNodeCatalog;
    history: CubePlacementHistory;
    selection: CubeReplacementSelection;
    logger: Pick<Console, 'error'>;
  }) {
    this.#graph = options.graph;
    this.#catalog = options.catalog;
    this.#history = options.history;
    this.#selection = options.selection;
    this.#logger = options.logger;
  }

  /** Reject a stale artifact response before staging and recheck before graph entry. */
  assertCurrent(source: CubeNode): void {
    this.#graph.assertReversibleTopology();
    if (this.#graph.getNodeById(comfyNodeId(source)) !== source)
      throw new Error('The Cube to replace is no longer in the current workflow.');
  }

  /** Atomically replace one Cube after proving all connected boundaries remain available. */
  replace(request: CubeVersionReplacementRequest): void {
    const { source, target } = request;
    this.assertCurrent(source);
    const connections = captureConnections(this.#graph, request);
    this.#history.beforeChange?.();
    try {
      this.assertCurrent(source);
      this.#commit(source, target, connections);
    } finally {
      this.#history.afterChange?.();
    }
  }

  /** Only compensate a mutation once the history entry has returned to the same source. */
  #commit(source: CubeNode, target: CubeNode, connections: CapturedConnections): void {
    let targetRegistered = false;
    try {
      this.#remove(source);
      this.#insert(target);
      targetRegistered = true;
      reconnectTarget(target, connections);
      this.#selection.replace(source, target);
      this.#history.setDirtyCanvas?.(true, true);
      this.#graph.releaseDefinitions([source]);
    } catch (error) {
      // A native listener may throw after the graph changed but before its method returned.
      try {
        const inserted = this.#graph.getNodeById(comfyNodeId(target)) === target;
        if (inserted) this.#remove(target);
        if (this.#graph.getNodeById(comfyNodeId(source)) !== source) {
          this.#insert(source);
          reconnectSource(source, connections);
          this.#selection.replace(target, source);
        }
        if (targetRegistered) this.#graph.releaseDefinitions([target]);
      } catch (rollbackError) {
        this.#logger.error('SugarCubes: Cube version rollback failed.', rollbackError);
      }
      throw error;
    }
  }

  /** Remove one graph node and make catalog cleanup idempotent with host lifecycle hooks. */
  #remove(node: CubeNode): void {
    this.#graph.remove(node);
    this.#catalog.remove(readInstanceId(node));
  }

  /** Insert one graph node and make catalog registration idempotent with host lifecycle hooks. */
  #insert(node: CubeNode): void {
    this.#graph.add(node);
    this.#catalog.add(node);
  }
}

interface InputConnection {
  outside: NativeCubeConnection['source'];
  outsideSlot: number;
  sourceSlot: number;
  targetSlot: number;
}

interface OutputConnection {
  outside: NativeCubeConnection['source'];
  outsideSlot: number;
  sourceSlot: number;
  targetSlot: number;
}

interface CapturedConnections {
  inputs: InputConnection[];
  outputs: OutputConnection[];
}

/** Capture and validate every live connection before graph mutation begins. */
function captureConnections(
  graph: ComfyCubeRootMutationAdapter,
  request: CubeVersionReplacementRequest,
): CapturedConnections {
  const inputs: InputConnection[] = [];
  comfyNodeInputs(request.source).forEach((input, sourceSlot) => {
    if (!hasCurrentComfySocketLink(input)) return;
    const boundaryId = request.sourceBoundaries.inputIdBySlot.get(sourceSlot);
    const targetSlot = boundaryId
      ? request.targetBoundaries.inputSlotById.get(boundaryId)
      : undefined;
    if (targetSlot == null) throw incompatibleBoundary('input', comfySocketName(input), boundaryId);
    const connection = readNativeCubeConnection(graph, comfySocketLink(input));
    if (connection.target !== request.source || connection.targetSlot !== sourceSlot)
      throw new Error('The input link does not belong to this Cube socket.');
    const outside = connection.source;
    inputs.push({
      outside,
      outsideSlot: connection.sourceSlot,
      sourceSlot,
      targetSlot,
    });
  });
  const outputs: OutputConnection[] = [];
  comfyNodeOutputs(request.source).forEach((output, sourceSlot) => {
    for (const linkId of comfySocketLinks(output) ?? []) {
      const boundaryId = request.sourceBoundaries.outputIdBySlot.get(sourceSlot);
      const targetSlot = boundaryId
        ? request.targetBoundaries.outputSlotById.get(boundaryId)
        : undefined;
      if (targetSlot == null)
        throw incompatibleBoundary('output', comfySocketName(output), boundaryId);
      const connection = readNativeCubeConnection(graph, linkId);
      if (connection.source !== request.source || connection.sourceSlot !== sourceSlot)
        throw new Error('The output link does not belong to this Cube socket.');
      const outside = connection.target;
      outputs.push({
        outside,
        outsideSlot: connection.targetSlot,
        sourceSlot,
        targetSlot,
      });
    }
  });
  return { inputs, outputs };
}

/** Reconnect compatible boundaries to the replacement node. */
function reconnectTarget(target: CubeNode, connections: CapturedConnections): void {
  for (const connection of connections.inputs) {
    connection.outside.connect(connection.outsideSlot, target, connection.targetSlot);
  }
  for (const connection of connections.outputs) {
    target.connect(connection.targetSlot, connection.outside, connection.outsideSlot);
  }
}

/** Restore original slot indices when a replacement mutation rolls back. */
function reconnectSource(source: CubeNode, connections: CapturedConnections): void {
  for (const connection of connections.inputs) {
    connection.outside.connect(connection.outsideSlot, source, connection.sourceSlot);
  }
  for (const connection of connections.outputs) {
    source.connect(connection.sourceSlot, connection.outside, connection.outsideSlot);
  }
}

/** Explain a fail-closed version switch without dropping a user's connection. */
function incompatibleBoundary(kind: string, name: unknown, id: string | undefined): Error {
  const label = typeof name === 'string' && name.trim() ? name.trim() : id || 'unknown';
  return new Error(`Cube version cannot preserve connected ${kind} '${label}'.`);
}
