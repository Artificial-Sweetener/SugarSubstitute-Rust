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
/** Resolve validated workflow-embedded definitions without consulting a catalog. */

import { serializedWorkflowSubgraphs } from '../graph/ComfyWorkflowDefinitions.js';
import { hasComfyGraphExtra, comfyGraphExtra } from '../graph/ComfyGraphExtra.js';
import { isCubeKind, isNativeBlueprintType } from '../cube/CubeKind.js';
import { buildCubeDefinitionKey, normalizeRevisionRef } from '../core/CubeDefinitionKey.js';
import { parseCanonicalCubeId } from '../core/CubeId.js';
import { hashText, stableStringify } from '../graph/DirtyHasher.js';
import { isRecord } from '../types/common.js';
import type { UnknownRecord } from '../types/common.js';

export interface ResolvedEmbeddedCubeDefinition {
  cubeId: string;
  cubeVersion: string;
  revisionRef: string;
  definitionKey: string;
  definitionId: string;
  contentFingerprint: string;
  payload: UnknownRecord;
}

/** Own strict recognition of persisted Cube markers and their embedded definitions. */
export class EmbeddedCubeDefinitionResolver {
  /** Resolve every persisted Cube definition used by the native workflow. */
  resolve(workflow: unknown): ResolvedEmbeddedCubeDefinition[] {
    if (!isRecord(workflow)) return [];
    const definitions = serializedWorkflowSubgraphs(workflow);
    const nodes = Array.isArray(workflow.nodes) ? workflow.nodes : [];
    if (!Array.isArray(definitions)) {
      requireNoPersistedCubeInstances(nodes, new Map());
      return [];
    }
    const byDefinitionId = new Map<string, DefinitionIdentity>();
    const published: ResolvedEmbeddedCubeDefinition[] = [];
    for (const [index, candidate] of definitions.entries()) {
      if (!isRecord(candidate) || !hasComfyGraphExtra(candidate)) continue;
      if (!isCubeKind(comfyGraphExtra(candidate).sugarcubes_kind)) continue;
      const path = `definitions.subgraphs[${String(index)}]`;
      const definitionId = requireString(candidate.id, `${path}.id`);
      if (byDefinitionId.has(definitionId)) {
        throw new TypeError(`Duplicate embedded Cube definition '${definitionId}'.`);
      }
      const identity = requireRecord(
        comfyGraphExtra(candidate).sugarcubes_cube,
        `${path}.extra.sugarcubes_cube`,
      );
      const draft = comfyGraphExtra(candidate).sugarcubes_kind === 'cube_draft';
      if (draft && emptyIdentity(identity.cube_id) && emptyIdentity(identity.cube_version)) {
        byDefinitionId.set(definitionId, { draft, cubeId: '', cubeVersion: '' });
        continue;
      }
      const cubeId = requireString(identity.cube_id, `${path}.extra.sugarcubes_cube.cube_id`);
      try {
        parseCanonicalCubeId(cubeId);
      } catch (error: unknown) {
        throw new TypeError(
          `Workflow value '${path}.extra.sugarcubes_cube.cube_id' must be a canonical Cube id.`,
          {
            cause: error,
          },
        );
      }
      const cubeVersion = requireString(
        identity.cube_version,
        `${path}.extra.sugarcubes_cube.cube_version`,
      );
      const serialized = stableStringify(candidate);
      if (!serialized)
        throw new TypeError(`Embedded Cube definition '${definitionId}' is invalid.`);
      const revisionRef = normalizeRevisionRef(identity.cube_revision_ref);
      byDefinitionId.set(definitionId, { draft, cubeId, cubeVersion });
      published.push({
        cubeId,
        cubeVersion,
        revisionRef,
        definitionKey: buildCubeDefinitionKey(cubeId, cubeVersion),
        definitionId,
        contentFingerprint: `embedded:${hashText(serialized)}`,
        payload: cloneRecord(candidate),
      });
    }
    requireNoPersistedCubeInstances(nodes, byDefinitionId);
    return published.sort((left, right) => left.definitionId.localeCompare(right.definitionId));
  }
}

interface DefinitionIdentity {
  draft: boolean;
  cubeId: string;
  cubeVersion: string;
}

/** Unsaved native drafts omit both fields or use empty strings. */
function emptyIdentity(value: unknown): boolean {
  return value === undefined || (typeof value === 'string' && !value.trim());
}

/** Validate every persisted instance against its workflow-owned definition. */
function requireNoPersistedCubeInstances(
  nodes: unknown[],
  definitions: ReadonlyMap<string, DefinitionIdentity>,
): void {
  const instanceIds = new Set<string>();
  for (const [index, candidate] of nodes.entries()) {
    if (!isRecord(candidate) || !isRecord(candidate.properties)) continue;
    if (!isCubeKind(candidate.properties.sugarcubes_kind)) continue;
    const path = `nodes[${String(index)}]`;
    const definitionId = requireString(candidate.type, `${path}.type`);
    const definition = definitions.get(definitionId);
    if (!definition && isNativeBlueprintType(definitionId)) continue;
    if (!definition) {
      throw new TypeError(
        `Cube node at '${path}' is missing embedded definition '${definitionId}'.`,
      );
    }
    const identity = requireRecord(
      candidate.properties.sugarcubes_cube,
      `${path}.properties.sugarcubes_cube`,
    );
    const instanceId = requireString(
      identity.instance_id,
      `${path}.properties.sugarcubes_cube.instance_id`,
    );
    if (instanceIds.has(instanceId))
      throw new TypeError(`Duplicate Cube instance '${instanceId}'.`);
    instanceIds.add(instanceId);
    const cubeId = readString(identity.cube_id) || definition.cubeId;
    const cubeVersion = readString(identity.cube_version) || definition.cubeVersion;
    if (
      (candidate.properties.sugarcubes_kind === 'cube_draft') !== definition.draft ||
      [identity.cube_id, identity.cube_version].some(
        (value) => value !== undefined && typeof value !== 'string',
      ) ||
      cubeId !== definition.cubeId ||
      cubeVersion !== definition.cubeVersion
    ) {
      throw new TypeError(`Cube instance '${instanceId}' disagrees with its embedded definition.`);
    }
  }
}

/** Require one dynamic value to be a record. */
function requireRecord(value: unknown, path: string): UnknownRecord {
  if (!isRecord(value)) throw new TypeError(`Workflow value '${path}' must be an object.`);
  return value;
}

/** Require one dynamic value to be non-empty text. */
function requireString(value: unknown, path: string): string {
  const normalized = readString(value);
  if (!normalized) throw new TypeError(`Workflow value '${path}' must be a non-empty string.`);
  return normalized;
}

/** Read optional normalized text. */
function readString(value: unknown): string {
  return typeof value === 'string' ? value.trim() : '';
}

/** Clone one JSON-domain definition before assigning cache ownership. */
function cloneRecord(value: UnknownRecord): UnknownRecord {
  const cloned: unknown = JSON.parse(JSON.stringify(value));
  return isRecord(cloned) ? cloned : {};
}
