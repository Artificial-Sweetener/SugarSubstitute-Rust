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
/** Project native graph and subgraph slots into transient proximity endpoints. */

import { comfySocketType } from '../../graph/ComfySocketType.js';
import { comfyProximitySocketName } from '../../graph/ComfySocketName.js';
import { comfyNodeInputs, comfyNodeOutputs } from '../../graph/ComfyNodeSockets.js';
import {
  comfySocketLink,
  comfySocketLinks,
  hasComfySocketLinkArray,
} from '../../graph/ComfySocketLinks.js';
import { displayInstanceId } from '../node/CubeNodeCatalog.js';
import { comfyNodeId } from '../../graph/ComfyNodeIdentity.js';
import { nativeNodeSubgraph } from '../../graph/ComfyNodeSubgraph.js';
import { getGraphNodes } from '../../graph/GraphQuery.js';
import { ComfyGraphGeometry } from '../../overlays/proximity/ComfyGraphGeometry.js';
import type {
  ProximityEndpointSet,
  ProximityEndpointSource,
  ProximityInputEndpoint,
  ProximityOutputEndpoint,
} from '../../overlays/proximity/ProximityModel.js';
import { isRecord } from '../../types/common.js';
import type { ComfyGraph, ComfyInput, ComfyNode, ComfyOutput } from '../../types/graph.js';
import type { NativeSubgraphBoundaryResolver } from '../graph/NativeSubgraphBoundaryResolver.js';
import { isCubeNode, requireCubeIdentity, type CubeNode } from '../node/ComfyCubeNodeFactory.js';
import type { CubePortPresentationController } from './CubePortPresentationController.js';

interface EndpointIdentity {
  cube: string | null;
  instanceId: string;
}

/** Own endpoint discovery across native root nodes and recursively flattened subgraphs. */
export class NativeCubeProximityEndpointSource implements ProximityEndpointSource {
  readonly #geometry: ComfyGraphGeometry;
  readonly #logger: Pick<Console, 'debug' | 'warn'>;
  readonly #boundaryResolver: NativeSubgraphBoundaryResolver;
  readonly #portPresentation: CubePortPresentationController | null;
  #lastDiscoverySignature = '';

  /** Bind native graph geometry and actionable traversal diagnostics. */
  constructor(
    logger: Pick<Console, 'debug' | 'warn'>,
    boundaryResolver: NativeSubgraphBoundaryResolver,
    portPresentation: CubePortPresentationController | null = null,
  ) {
    this.#logger = logger;
    this.#geometry = new ComfyGraphGeometry(logger);
    this.#boundaryResolver = boundaryResolver;
    this.#portPresentation = portPresentation;
  }

  /** Discover every unlinked Cube boundary slot; only Cubes link by proximity. */
  discover(graphValue: unknown): ProximityEndpointSet {
    if (!isRecord(graphValue)) return { outputs: [], inputs: [] };
    const graph = graphValue as ComfyGraph;
    const outputs: ProximityOutputEndpoint[] = [];
    const inputs: ProximityInputEndpoint[] = [];
    for (const node of getGraphNodes(graph)) {
      if (comfyNodeId(node) == null || !isCubeNode(node)) continue;
      const identity = readEndpointIdentity(node);
      for (let slot = 0; slot < (comfyNodeOutputs(node)?.length ?? 0); slot += 1) {
        const output = comfyNodeOutputs(node)?.[slot];
        if (!output || hasLiveLink(output)) continue;
        const origin = this.#boundaryResolver.resolveOutput(node, slot);
        if (!origin) continue;
        const slotName = comfyProximitySocketName(output, slot, 'output');
        outputs.push({
          key: `${String(comfyNodeId(node))}:output:${slot}`,
          endpointId: comfyNodeId(node),
          node,
          slot,
          cube: identity.cube,
          instanceId: identity.instanceId,
          alias: readAlias(slotName),
          type: comfySocketType(output),
          slotPos: this.#resolveStablePosition(node, true, slot),
          slotName,
          originId: origin.nodeId,
          originSlot: origin.slot,
        });
      }
      for (let slot = 0; slot < (comfyNodeInputs(node)?.length ?? 0); slot += 1) {
        const input = comfyNodeInputs(node)?.[slot];
        if (!input || hasLiveLink(input)) continue;
        const promptTargets = this.#boundaryResolver.resolveInputTargets(node, slot);
        if (!promptTargets.length) continue;
        const slotName = comfyProximitySocketName(input, slot, 'input');
        inputs.push({
          key: `${String(comfyNodeId(node))}:input:${slot}`,
          endpointId: comfyNodeId(node),
          node,
          slot,
          cube: identity.cube,
          instanceId: identity.instanceId,
          alias: readAlias(slotName),
          type: comfySocketType(input),
          slotPos: this.#resolveStablePosition(node, false, slot),
          slotName,
          promptTargets,
        });
      }
    }
    this.#reportChangedInventory(outputs, inputs);
    return { outputs, inputs };
  }

  /** Match from settled targets so animation cannot feed back or detach during resize. */
  #resolveStablePosition(node: ComfyNode, isOutput: boolean, slot: number): [number, number] {
    const fallback = this.#geometry.slotPosition(node, isOutput, slot);
    return (
      this.#portPresentation?.resolveMatchingGraphPosition(
        node,
        isOutput ? 'output' : 'input',
        slot,
        fallback,
      ) ?? fallback
    );
  }

  /** Log endpoint ownership only when graph mutations change the inventory. */
  #reportChangedInventory(
    outputs: readonly ProximityOutputEndpoint[],
    inputs: readonly ProximityInputEndpoint[],
  ): void {
    const signature = [
      ...outputs.map((endpoint) => `${endpoint.key}->${String(endpoint.originId)}`),
      ...inputs.map((endpoint) => {
        const targets = endpoint.promptTargets.map((target) => String(target.nodeId)).join(',');
        return `${endpoint.key}->${targets}`;
      }),
    ].join('|');
    if (signature === this.#lastDiscoverySignature) return;
    this.#lastDiscoverySignature = signature;
    const positions = [
      ...outputs.map((endpoint) => `${endpoint.key}@${formatPoint(endpoint.slotPos)}`),
      ...inputs.map((endpoint) => `${endpoint.key}@${formatPoint(endpoint.slotPos)}`),
    ].join(';');
    this.#logger.debug(
      `SugarCubes discovered ${String(outputs.length)} output and ` +
        `${String(inputs.length)} input proximity endpoints` +
        `${positions ? ` at ${positions}` : ''}.`,
      { outputs: outputs.length, inputs: inputs.length },
    );
  }
}

/** Read one Cube's durable identity. */
function readEndpointIdentity(node: CubeNode): EndpointIdentity {
  const identity = requireCubeIdentity(node);
  const cube =
    readString(identity.cube_id) ??
    readString(identity.definition_id) ??
    readString(nativeNodeSubgraph(node).id);
  const instanceId = displayInstanceId(node);
  return { cube, instanceId };
}

/** Exclude slots already owned by ordinary persisted Comfy links. */
function hasLiveLink(slot: ComfyInput | ComfyOutput): boolean {
  const links = hasComfySocketLinkArray(slot) ? comfySocketLinks(slot) : [];
  return comfySocketLink(slot) != null || links.some((linkId) => linkId != null);
}

/** Normalize Cube boundary prefixes for stronger input/output alias matching. */
function readAlias(name: string): string {
  const segments = name.split('.').filter(Boolean);
  return (segments.at(-1) ?? name).trim().toLowerCase();
}

/** Read one non-empty external string. */
function readString(value: unknown): string | null {
  return typeof value === 'string' && value.trim() ? value.trim() : null;
}

/** Format one graph-space point for actionable endpoint diagnostics. */
function formatPoint(point: readonly number[]): string {
  return point.map((value) => String(Math.round(value))).join(',');
}
