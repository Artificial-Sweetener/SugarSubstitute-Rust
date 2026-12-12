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
/** Assign durable personal identities before Cube saves. */

import { comfyNodeId, hasComfyNodeId } from '../graph/ComfyNodeIdentity.js';
import { hasNativeGraphNodes, nativeGraphNodes } from '../graph/GraphQuery.js';
import { buildCubeDefinitionKey } from '../core/CubeDefinitionKey.js';
import { isCanonicalCubeId } from '../core/CubeId.js';
import {
  ANY_TARGET_MODEL,
  deriveTargetModelFromCubeId,
  normalizeTargetModel,
} from '../core/ModelTargets.js';
import {
  isCubeMarkerType,
  readCubeMarkerId,
  readCubeMarkerDefaultAlias,
  updateMarkersForIds,
} from '../graph/CubeMarkers.js';
import { InstanceBuilder, type CubeInstance } from '../graph/InstanceBuilder.js';
import { hasLegacyMarkers } from '../graph/LegacyMarkerWorkspace.js';

import { suggestPersonalCubeIdentity } from '../create/PersonalCubeIdentity.js';
import type {
  AssignedCubeId,
  SaveAdapter,
  SaveLibraryCatalog,
  LegacySaveOwners,
} from './CubeSaveContracts.js';
import type { ComfyGraph, GraphId } from '../types/graph.js';

interface CubeSaveIdentityAssignerOptions {
  adapter: SaveAdapter;

  libraryCatalog: SaveLibraryCatalog | null;
}

/** Own canonical identity assignment for unsaved Cube instances. */
export class CubeSaveIdentityAssigner {
  constructor(private readonly options: CubeSaveIdentityAssignerOptions) {}

  /** Assign marker identities once before building the save index. */
  async ensureCubeIds(
    graph: ComfyGraph | null,
    legacy: LegacySaveOwners | null = null,
  ): Promise<{
    markers: CubeInstance[] | null;
    assigned: AssignedCubeId[];
    replacements: Map<string, string>;
  }> {
    if (!graph || (!legacy && !hasLegacyMarkers(graph)))
      return { assigned: [], replacements: new Map(), markers: null };
    const builder =
      legacy?.instances?.instanceBuilder ||
      new InstanceBuilder({ logger: this.options.adapter.getConsole?.() ?? null });

    const assigned: AssignedCubeId[] = [];
    const replacements = new Map<string, string>();
    const assignedIds = new Set<string>();
    const reservedCubeIds = new Set(
      (this.options.libraryCatalog?.getCubes?.() || [])
        .map((cube) => (typeof cube.cube_id === 'string' ? cube.cube_id.trim() : ''))
        .filter(Boolean),
    );
    const nodes = hasNativeGraphNodes(graph) ? nativeGraphNodes(graph) : graph.nodes || [];
    const fallbackByName = new Map<
      string,
      { defaultAlias: string; cubeId: string; markerIds: GraphId[] }
    >();
    for (const node of nodes) {
      if (!isCubeMarkerType(node)) continue;
      const defaultAlias = readCubeMarkerDefaultAlias(node);
      if (!defaultAlias) continue;
      const cubeId = readCubeMarkerId(node);
      if (cubeId && isCanonicalCubeId(cubeId)) reservedCubeIds.add(cubeId);
      const entry = fallbackByName.get(defaultAlias) || {
        defaultAlias,
        cubeId: cubeId || '',
        markerIds: [],
      };
      if (cubeId && !entry.cubeId) entry.cubeId = cubeId;
      if (!cubeId && hasComfyNodeId(node)) entry.markerIds.push(comfyNodeId(node));
      fallbackByName.set(defaultAlias, entry);
    }
    for (const entry of fallbackByName.values()) {
      if (!entry.markerIds.length) continue;
      const cubeId =
        entry.cubeId ||
        suggestPersonalCubeIdentity(
          entry.defaultAlias,
          ANY_TARGET_MODEL,
          Array.from(reservedCubeIds),
        ).cubeId;
      reservedCubeIds.add(cubeId);
      if (updateMarkersForIds(graph, entry.markerIds, { cubeId }) && isCanonicalCubeId(cubeId))
        this.recordAssignment(assigned, assignedIds, cubeId);
    }
    // The marker builder requires a nonempty identity even for disconnected inputs.
    const instances = builder.build(graph);
    for (const instance of instances) {
      if (instance.cubeId && isCanonicalCubeId(instance.cubeId)) continue;
      const defaultAlias = instance.defaultAlias || 'SugarCube';
      const cubeId = suggestPersonalCubeIdentity(
        defaultAlias,
        this.resolveTargetModel(instance.targetModel, instance.cubeId),
        Array.from(reservedCubeIds),
      ).cubeId;
      reservedCubeIds.add(cubeId);
      if (instance.cubeId) replacements.set(instance.cubeId, cubeId);
      if (updateMarkersForIds(graph, instance.markerIds, { cubeId })) {
        instance.cubeId = cubeId;
        instance.cubeDefinitionKey = buildCubeDefinitionKey(cubeId, instance.cubeVersion);
        assigned.push({ cubeId, instanceId: instance.instanceId });
        assignedIds.add(cubeId);
      }
    }

    if (assigned.length) {
      legacy?.instances?.scheduleRefresh?.({ graph, reason: 'cube-id-assigned' });
      legacy?.dirty?.scheduleRefresh?.({ graph, reason: 'cube-id-assigned' });
    }
    return { assigned, replacements, markers: instances };
  }

  /** Resolve the first usable target model or the universal model. */
  resolveTargetModel(...candidates: unknown[]): string {
    for (const candidate of candidates) {
      try {
        const direct = normalizeTargetModel(candidate);
        if (direct) return direct;
      } catch (_error) {
        // A candidate Cube id is evaluated through its route below.
      }
      if (typeof candidate === 'string' && candidate.trim()) {
        try {
          const fromCubeId = normalizeTargetModel(deriveTargetModelFromCubeId(candidate));
          if (fromCubeId) return fromCubeId;
        } catch (_error) {
          // Continue to the next candidate.
        }
      }
    }
    return ANY_TARGET_MODEL;
  }

  private recordAssignment(
    assigned: AssignedCubeId[],
    assignedIds: Set<string>,
    cubeId: string,
  ): void {
    if (!assignedIds.has(cubeId)) {
      assigned.push({ cubeId, instanceId: null });
      assignedIds.add(cubeId);
    }
  }
}
