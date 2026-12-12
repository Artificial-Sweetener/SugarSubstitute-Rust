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
/** Project native Cube output boundaries into Comfy's prompt-only history sink. */

import { skipsComfyNodeExecution } from '../../graph/ComfyNodeExecutionMode.js';
import { establishedComfyNodeProperties } from '../../graph/ComfyNodeProperties.js';
import {
  comfySubgraphOutputs,
  optionalComfySubgraphPortName,
} from '../../graph/ComfySubgraphPorts.js';
import { comfyNodeId } from '../../graph/ComfyNodeIdentity.js';
import { nativeNodeSubgraph } from '../../graph/ComfyNodeSubgraph.js';
import { isRecord } from '../../types/common.js';
import type { UnknownRecord } from '../../types/common.js';
import type { CubeNode } from '../node/ComfyCubeNodeFactory.js';
import { requireCubeIdentity } from '../node/ComfyCubeNodeFactory.js';
import type { NativeSubgraphBoundaryResolver } from '../graph/NativeSubgraphBoundaryResolver.js';
import { cubeOutputEnabled } from './CubeOutputChoices.js';
import { buildCubeOutputExecutionId } from './CubeOutputExecutionIdentity.js';

export interface CubeOutputPromptAdapterOptions {
  getCubes(): readonly CubeNode[];
  boundaryResolver: NativeSubgraphBoundaryResolver;
}

interface CubeExecutionIdentity {
  cubeId: string;
  defaultAlias: string;
  instanceAlias: string;
  instanceId: string;
}

/** Own runtime-only projection of native output boundaries into prompt sinks. */
export class CubeOutputPromptAdapter {
  readonly #getCubes: () => readonly CubeNode[];
  readonly #boundaryResolver: NativeSubgraphBoundaryResolver;

  /** Bind the current native Cube inventory and shared boundary resolver. */
  constructor(options: CubeOutputPromptAdapterOptions) {
    this.#getCubes = options.getCubes;
    this.#boundaryResolver = options.boundaryResolver;
  }

  /** Add one non-persisted history sink for every loaded output boundary. */
  apply(payloadValue: unknown): unknown {
    if (!isRecord(payloadValue) || !isRecord(payloadValue.output)) return payloadValue;
    const additions = new Map<string, UnknownRecord>();
    for (const cube of this.#getCubes()) {
      if (comfyNodeId(cube) == null || skipsComfyNodeExecution(cube)) continue;
      if (!cubeOutputEnabled(establishedComfyNodeProperties(cube), 'publish')) continue;
      const identity = readExecutionIdentity(cube);
      for (let slot = 0; slot < comfySubgraphOutputs(nativeNodeSubgraph(cube)).length; slot += 1) {
        const source = this.#boundaryResolver.resolveOutput(cube, slot);
        if (!source) {
          throw new Error(
            `Cube '${String(comfyNodeId(cube))}' output ${String(slot)} has no executable source.`,
          );
        }
        const executionId = buildCubeOutputExecutionId(comfyNodeId(cube), slot);
        if (executionId in payloadValue.output || additions.has(executionId)) {
          throw new Error(`Cube output execution id '${executionId}' collides with a prompt node.`);
        }
        const output = comfySubgraphOutputs(nativeNodeSubgraph(cube))[slot];
        additions.set(executionId, {
          inputs: {
            value: [String(source.nodeId), source.slot],
            cube_id: identity.cubeId,
            default_alias: identity.defaultAlias,
            instance_alias: identity.instanceAlias,
            instance_id: identity.instanceId,
            save_outputs: cubeOutputEnabled(establishedComfyNodeProperties(cube), 'save'),
          },
          class_type: 'SugarCubes.CubeOutput',
          _meta: { title: readOutputName(optionalComfySubgraphPortName(output), slot) },
        });
      }
    }
    if (additions.size === 0) return payloadValue;
    return {
      ...payloadValue,
      output: {
        ...payloadValue.output,
        ...Object.fromEntries(additions),
      },
    };
  }
}

/** Require marker metadata that existing `.cube` files already provide at placement. */
function readExecutionIdentity(cube: CubeNode): CubeExecutionIdentity {
  const identity = requireCubeIdentity(cube);
  const cubeId = requireString(identity.cube_id, 'cube_id', cube);
  const defaultAlias = requireString(identity.default_alias, 'default_alias', cube);
  const instanceId = requireString(identity.instance_id, 'instance_id', cube);
  const instanceAlias = readString(identity.instance_alias) || defaultAlias;
  return { cubeId, defaultAlias, instanceAlias, instanceId };
}

/** Require one non-empty persisted Cube identity field. */
function requireString(value: unknown, field: string, cube: CubeNode): string {
  const result = readString(value);
  if (!result) {
    throw new TypeError(
      `Cube '${String(comfyNodeId(cube))}' is missing required '${field}' metadata.`,
    );
  }
  return result;
}

/** Read one non-empty external string. */
function readString(value: unknown): string {
  return typeof value === 'string' ? value.trim() : '';
}

/** Preserve saved output order while supplying a stable diagnostic fallback. */
function readOutputName(value: unknown, slot: number): string {
  return readString(value) || `output.${String(slot)}`;
}
