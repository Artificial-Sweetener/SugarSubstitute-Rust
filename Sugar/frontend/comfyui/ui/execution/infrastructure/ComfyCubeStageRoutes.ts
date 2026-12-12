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
/** Decode explicit compiled Cube bindings into stable stage routes independent of renderer state. */

import { isPromptLink } from '../../graph/ExecutionLink.js';
import { isRecord, type UnknownRecord } from '../../types/common.js';
import { isCubeOutputExecutionId } from '../../cube/execution/CubeOutputExecutionIdentity.js';

interface CubeStageRoute {
  readonly outputPath: string;
  readonly boundPath: string;
  readonly instanceId: string;
}

/** Index only declared Cube sinks, refusing ambiguous shared-instance preview attribution. */
export class ComfyCubeStageRoutes {
  readonly #owners: readonly string[];
  readonly #routes: readonly CubeStageRoute[];

  /** Validate transport-owned values before indexing the explicitly bound image producer. */
  constructor(prompt: UnknownRecord) {
    const routes: CubeStageRoute[] = [];
    for (const [outputPath, node] of Object.entries(prompt)) {
      if (!isRecord(node) || node.class_type !== 'SugarCubes.CubeOutput') continue;
      const inputs = isRecord(node.inputs) ? node.inputs : null;
      const instanceId = inputs?.instance_id;
      const value = inputs?.value;
      if (
        !isCubeOutputExecutionId(outputPath) ||
        typeof instanceId !== 'string' ||
        !instanceId.trim() ||
        instanceId.length > 4096 ||
        !isPromptLink(value)
      )
        continue;
      routes.push({ outputPath, boundPath: value[0], instanceId });
    }
    this.#owners = [...new Set(routes.map((route) => route.instanceId))].sort(
      (a, b) => b.length - a.length,
    );
    this.#routes = routes.filter((route) => this.#owner(route.boundPath) === route.instanceId);
  }

  /** A nested producer belongs to the longest complete instance prefix. */
  #owner(path: string): string | undefined {
    return this.#owners.find((id) => path.startsWith(id + ':') && path.length > id.length + 1);
  }

  /** Select a unique exposed stage; multiple outputs require an exact bound producer. */
  resolve(executionPath: string): CubeStageRoute | null {
    const owner = this.#owner(executionPath);
    if (!owner) return null;
    const candidates = this.#routes.filter((route) => route.instanceId === owner);
    if (candidates.length === 1) return candidates[0] ?? null;
    const exact = candidates.filter((route) => route.boundPath === executionPath);
    return exact.length === 1 ? (exact[0] ?? null) : null;
  }
}
