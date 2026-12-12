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
/** Project resolved relation values into the existing outgoing Comfy queue candidate. */
import { comfyNodeInputs } from '../../graph/ComfyNodeSockets.js';
import { matchesComfyPromptInput } from '../../graph/ComfyInputWidget.js';
import { optionalNativeSubgraphFlag } from '../../graph/ComfyNodeSubgraph.js';
import { isRecord } from '../../types/common.js';
import { NativeSubgraphBoundaryResolver } from '../../cube/graph/NativeSubgraphBoundaryResolver.js';
import type { WorkflowRelations } from '../application/WorkflowRelations.js';
import { linkedFieldMembers } from '../domain/RelationResolver.js';
import type { SeedStep } from '../domain/SharedSeedAdvancement.js';
import { comfyValueControl } from './ComfyValueControl.js';
import type { NativeRelationInventory } from './NativeRelationInventory.js';

/** Resolve editable facades to exact native prompt fields without enrolling hidden leaves. */
export class NativeRelationExecution {
  readonly #boundary: NativeSubgraphBoundaryResolver;

  /** Share the live candidate inventory with execution and renderer-independent policy. */
  constructor(
    private readonly relations: WorkflowRelations,
    private readonly inventory: NativeRelationInventory,
    logger: Pick<Console, 'warn'>,
    private readonly getWorkflow: () => unknown = () => undefined,
    private readonly step: SeedStep = comfyValueControl(),
  ) {
    this.#boundary = new NativeSubgraphBoundaryResolver(logger);
  }

  /** Advance shared seeds once and rewrite only explicit eligible scalar prompt inputs. */
  prepare(payload: unknown): unknown {
    if (!isRecord(payload) || !isRecord(payload.output)) return payload;
    this.relations.advanceSeeds(this.step);
    const snapshot = this.relations.reconcile();
    const output = Object.fromEntries(
      Object.entries(payload.output).map(([id, node]) => [
        id,
        isRecord(node)
          ? { ...node, inputs: isRecord(node.inputs) ? { ...node.inputs } : {} }
          : node,
      ]),
    );
    for (const item of snapshot.resolved) {
      if (
        !item.override &&
        !item.source &&
        (item.field.semantic !== 'seed' ||
          linkedFieldMembers(item.field.id, snapshot.fields, snapshot.nodes, snapshot.state)
            .length < 2)
      )
        continue;
      this.inventory.prepareField(item.field.id, item.value);
      const owner = this.inventory.owners.get(item.field.id);
      if (!owner) continue;
      const slot =
        comfyNodeInputs(owner.face)?.findIndex((input) =>
          matchesComfyPromptInput(input, () => item.field.name),
        ) ?? -1;
      const subgraph = optionalNativeSubgraphFlag(owner.face) === true;
      const targets =
        subgraph && slot >= 0
          ? this.#boundary.resolveInputTargets(owner.face, slot).map((target) => ({
              id:
                owner.cubeId === null
                  ? String(target.nodeId)
                  : `${owner.executionId.split(':')[0]}:${String(target.nodeId)}`,
              name: target.inputName,
            }))
          : [{ id: owner.executionId, name: item.field.name }];
      for (const target of targets) {
        const node: unknown = output[target.id];
        if (isRecord(node) && isRecord(node.inputs) && !Array.isArray(node.inputs[target.name]))
          node.inputs[target.name] = item.value;
      }
    }
    const workflow = this.getWorkflow();
    return { ...payload, output, ...(workflow === undefined ? {} : { workflow }) };
  }
}
