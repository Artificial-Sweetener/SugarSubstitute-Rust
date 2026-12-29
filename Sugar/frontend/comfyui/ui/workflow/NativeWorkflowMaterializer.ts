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
/** Materialize host-neutral workflow plans as native connected Cubes. */

import { comfyNodeTitle } from '../graph/ComfyNodeTitle.js';
import { setComfyNodeMode, comfyExecutionMode } from '../graph/ComfyNodeExecutionMode.js';
import {
  comfySubgraphInputs,
  comfySubgraphOutputs,
  comfySubgraphPortName,
} from '../graph/ComfySubgraphPorts.js';
import { writeNativeCubePosition } from '../graph/ComfyNodePosition.js';
import { comfyNodeSize } from '../graph/ComfyNodeSize.js';
import { comfyNodeId } from '../graph/ComfyNodeIdentity.js';
import type { CubePlacementService, PlacedCube } from '../cube/CubePlacementService.js';
import type {
  AddedCubeDefinitions,
  CubeEmbeddedDefinitionStager,
} from '../cube/graph/CubeEmbeddedDefinitionStager.js';
import { readCubeBoundaryDefinitions } from '../cube/CubeBoundaryDefinitions.js';
import type { ImportPayload } from '../import/PlacementPayload.js';
import { isRecord, type Vec2 } from '../types/common.js';
import type {
  SugarScriptNativeConnection,
  SugarScriptNativeInstance,
  SugarScriptNativeWorkflowPlan,
} from '../sugarscript/SugarScriptAuthoringModels.js';
import { SugarScriptWorkflowCompanion } from '../sugarscript/SugarScriptWorkflowCompanion.js';
import { planChain } from '../cube/chain/CubeChainPlacement.js';
import { readNativeCubePosition } from '../cube/graph/NativeCubePositions.js';
import type { ComfyGraphExtraOwner } from '../types/graph.js';

export interface NativeWorkflowMaterializationResult {
  semanticHash: string;
  instanceIds: readonly string[];
  warnings: readonly string[];
}

interface MaterializedCube {
  placed: PlacedCube;
  payload: ImportPayload;
}

/** Own atomic placement, bypass projection, Cube connections, and companions. */
export class NativeWorkflowMaterializer {
  readonly #placement: CubePlacementService;
  readonly #companion: SugarScriptWorkflowCompanion;
  readonly #definitions: Pick<CubeEmbeddedDefinitionStager, 'add' | 'discard'>;

  /** Bind normal Cube placement and authoritative workflow metadata owners. */
  constructor(
    placement: CubePlacementService,
    graph: ComfyGraphExtraOwner,
    definitions: Pick<CubeEmbeddedDefinitionStager, 'add' | 'discard'>,
  ) {
    this.#placement = placement;
    this.#companion = new SugarScriptWorkflowCompanion(graph);
    this.#definitions = definitions;
  }

  /** Create one native SugarScript workflow and attach its source companion. */
  materializeSugarScript(
    plan: SugarScriptNativeWorkflowPlan,
    source: string,
    origin: Vec2,
  ): NativeWorkflowMaterializationResult {
    return this.#materialize(plan, origin, () => this.#companion.attach(source, plan.semanticHash));
  }

  /** Create one native workflow from an already reconciled persisted artifact. */
  materializeWorkflow(
    plan: SugarScriptNativeWorkflowPlan,
    origin: Vec2,
  ): NativeWorkflowMaterializationResult {
    return this.#materialize(plan, origin, () => undefined);
  }

  /** Create one native batch or restore graph and companion state on failure. */
  #materialize(
    plan: SugarScriptNativeWorkflowPlan,
    origin: Vec2,
    attachCompanion: () => void,
  ): NativeWorkflowMaterializationResult {
    const snapshot = this.#companion.capture();
    const cubes: { instance: SugarScriptNativeInstance; definitions: AddedCubeDefinitions }[] = [];
    try {
      for (const instance of plan.instances)
        cubes.push({ instance, definitions: this.#definitions.add(instance.payload) });
      const placed = this.#placement.placeBatch(
        cubes.map(({ instance, definitions }) => ({
          payload: definitions.payload,
          options: {
            instanceAlias: instance.alias,
            instanceId: instance.instanceId,
            position: origin,
          },
        })),
        (items) => {
          // The imported Cubes form one chain from the drop point, laid out at their real sizes.
          const positions = planChain(
            [],
            items.map((item, index) => ({
              id: plan.instances[index]?.instanceId ?? String(index),
              existing: false as const,
              size: readNativeCubePosition(comfyNodeSize(item.node)),
            })),
            origin,
          );
          for (const [index, item] of items.entries()) {
            const position = positions.get(plan.instances[index]?.instanceId ?? String(index));
            if (position) writeNativeCubePosition(item.node, position);
          }
          const byId = new Map<string, MaterializedCube>();
          for (const [index, { instance, definitions }] of cubes.entries()) {
            const placed = items[index];
            if (!placed) throw new Error(`Workflow Cube '${instance.alias}' was not placed.`);
            byId.set(instance.instanceId, { placed, payload: definitions.payload });
            if (instance.bypassed) setComfyNodeMode(placed.node, comfyExecutionMode.bypass);
          }
          refuseUnavailableNodes(byId.values());
          for (const connection of plan.connections) connectCubes(connection, byId);
          attachCompanion();
        },
      );
      return {
        semanticHash: plan.semanticHash,
        instanceIds: plan.instances.map((instance) => instance.instanceId),
        warnings: [
          ...cubes.flatMap(({ definitions }) => definitions.warnings),
          ...placed.flatMap((item) => item.warnings),
        ],
      };
    } catch (error: unknown) {
      for (const { definitions } of cubes) this.#definitions.discard(definitions);
      this.#companion.restore(snapshot);
      throw error;
    }
  }
}

/**
 * Refuse a workflow whose Cubes use nodes this ComfyUI does not have.
 *
 * Such a Cube is built without those nodes, so it has no inputs or outputs to connect and
 * would run nothing; the person is told which nodes are missing and which node packs the Cube
 * names, instead of a connection failing later on a boundary that was never created.
 */
function refuseUnavailableNodes(cubes: Iterable<MaterializedCube>): void {
  const SHOWN = 4;
  const problems: string[] = [];
  for (const cube of cubes) {
    const missing = cube.placed.unavailableNodeTypes ?? [];
    if (missing.length === 0) continue;
    const title = String(comfyNodeTitle(cube.placed.node) ?? comfyNodeId(cube.placed.node));
    const more = missing.length > SHOWN ? ` and ${missing.length - SHOWN} more` : '';
    const packs = readNodePackRequirements(cube.payload);
    problems.push(
      `Cube '${title}' uses nodes that are not installed: ` +
        `${missing.slice(0, SHOWN).join(', ')}${more}.` +
        (packs.length > 0 ? ` It needs ${packs.join(', ')}.` : ''),
    );
  }
  if (problems.length > 0) throw new Error(problems.join(' '));
}

/** Read the node packs a Cube says it needs, as `name version`. */
function readNodePackRequirements(payload: MaterializedCube['payload']): string[] {
  const cube: unknown = payload.cube;
  const metadata = isRecord(cube) ? cube.metadata : null;
  const requirements = isRecord(metadata) ? metadata.node_pack_requirements : null;
  if (!Array.isArray(requirements)) return [];
  const packs = new Set<string>();
  for (const requirement of requirements) {
    const properties: unknown = isRecord(requirement) ? requirement.properties : null;
    if (!isRecord(properties) || typeof properties.cnr_id !== 'string') continue;
    const version = typeof properties.ver === 'string' ? ` ${properties.ver}` : '';
    packs.add(`${properties.cnr_id}${version}`);
  }
  return [...packs];
}

/** Connect one exact public Cube boundary pair. */
function connectCubes(
  connection: SugarScriptNativeConnection,
  placed: ReadonlyMap<string, MaterializedCube>,
): void {
  const source = placed.get(connection.sourceInstanceId);
  const target = placed.get(connection.targetInstanceId);
  if (!source || !target) throw new Error('Workflow connection references a missing Cube.');
  const outputSlot = canonicalBoundarySlot(source, 'output', connection.sourceBinding);
  const inputSlot = canonicalBoundarySlot(target, 'input', connection.targetBinding);
  source.placed.node.connect(outputSlot, target.placed.node, inputSlot);
}

/** Resolve canonical Sugar identities to the native slot order created from that contract. */
function canonicalBoundarySlot(
  cube: MaterializedCube,
  direction: 'input' | 'output',
  name: string,
): number {
  const title = String(comfyNodeTitle(cube.placed.node) ?? comfyNodeId(cube.placed.node));
  const nativeBoundaries =
    direction === 'input'
      ? comfySubgraphInputs(cube.placed.subgraph)
      : comfySubgraphOutputs(cube.placed.subgraph);
  const contract = readCubeBoundaryDefinitions(cube.payload.boundaries);
  if (!contract) {
    if (cube.payload.boundaries !== undefined) {
      throw new Error(`Cube '${title}' has an invalid canonical boundary contract.`);
    }
    return uniqueBoundarySlot(nativeBoundaries, name, title);
  }
  const definitions = direction === 'input' ? contract.inputs : contract.outputs;
  const matches = definitions.flatMap((boundary, index) => (boundary.name === name ? [index] : []));
  if (matches.length !== 1) {
    throw new Error(`Cube '${title}' does not expose one boundary named '${name}'.`);
  }
  const slot = matches[0];
  if (slot === undefined || nativeBoundaries[slot] === undefined) {
    throw new Error(`Cube '${title}' boundary '${name}' is unavailable.`);
  }
  return slot;
}

/** Resolve a unique canonical boundary name without suffix guessing. */
function uniqueBoundarySlot(
  boundaries: readonly { name: string }[],
  name: string,
  cubeTitle: string,
): number {
  const matches = boundaries.flatMap((boundary, index) =>
    comfySubgraphPortName(boundary) === name ? [index] : [],
  );
  if (matches.length !== 1) {
    throw new Error(`Cube '${cubeTitle}' does not expose one boundary named '${name}'.`);
  }
  const slot = matches[0];
  if (slot === undefined) throw new Error(`Cube '${cubeTitle}' boundary '${name}' is unavailable.`);
  return slot;
}
