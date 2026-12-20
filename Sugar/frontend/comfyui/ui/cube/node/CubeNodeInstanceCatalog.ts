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
/** Read save identities from graph-owned Cube nodes. */

import { comfyNodeTitle } from '../../graph/ComfyNodeTitle.js';
import { comfyGraphExtra } from '../../graph/ComfyGraphExtra.js';
import { comfyNodeSize } from '../../graph/ComfyNodeSize.js';
import { comfyNodeId } from '../../graph/ComfyNodeIdentity.js';
import { nativeNodeSubgraph } from '../../graph/ComfyNodeSubgraph.js';
import { isRecord } from '../../types/common.js';
import type { UnknownRecord, Vec2 } from '../../types/common.js';
import { requireCubeIdentity, requireCubeSurface, type CubeNode } from './ComfyCubeNodeFactory.js';
import { readInstanceId } from './CubeNodeCatalog.js';
import { decodeModelRequirement, type ModelRequirement } from '../ModelRequirement.js';

export interface CubeNodeInstance {
  nodeId: string;
  definitionId: string;
  cubeId: string;
  defaultAlias: string;
  instanceId: string;
  cubeVersion: string;
  cubeRevisionRef: string;
  cubeDefinitionKey: string;
  targetModel: string;
  supportedModels: string[];
  description: string | null;
  surfaceSize: Vec2;
  surfaceState: UnknownRecord;
  modelRequirements?: ModelRequirement | null;
}

/** Read the explicit family through the same instance-first identity owner used by persistence. */
export function readCubeTargetModel(node: CubeNode): string {
  return readString(readNodeMetadata(node).target_model);
}

/** Retain canonical-document requirements until an instance receives an explicit assignment. */
export function readCubeModelRequirement(node: CubeNode): ModelRequirement | null {
  const document = hasDefinitionRecord(node, 'sugarcubes_document')
    ? comfyGraphExtra(nativeNodeSubgraph(node)).sugarcubes_document
    : {};
  const metadata = isRecord(document.metadata) ? document.metadata : {};
  return decodeModelRequirement(
    readNodeMetadata(node).model_requirements ?? metadata.model_requirements,
  );
}

/** Return every persistable Cube node from the live native catalog. */
export function listCubeNodeInstances(nodes: readonly CubeNode[]): CubeNodeInstance[] {
  const instances: CubeNodeInstance[] = [];
  for (const node of nodes) {
    const metadata = readNodeMetadata(node);
    const cubeId = readString(metadata.cube_id);
    const definitionId = readString(nativeNodeSubgraph(node).id);
    if (!cubeId || !definitionId) continue;
    instances.push({
      nodeId: String(comfyNodeId(node)),
      definitionId,
      cubeId,
      defaultAlias: readString(metadata.default_alias) || comfyNodeTitle(node) || cubeId,
      instanceId: readInstanceId(node),
      cubeVersion: readString(metadata.cube_version),
      cubeRevisionRef: readString(metadata.cube_revision_ref),
      cubeDefinitionKey: readString(metadata.cube_definition_key),
      targetModel: readString(metadata.target_model),
      supportedModels: readStrings(metadata.supported_models),
      description: readOptionalString(metadata, 'description'),
      surfaceSize: [Number(comfyNodeSize(node)[0]), Number(comfyNodeSize(node)[1])],
      surfaceState: cloneRecord(requireCubeSurface(node)),
      modelRequirements: readCubeModelRequirement(node),
    });
  }
  return instances;
}

/** Narrow metadata on the attached definition while respecting a subsequent native getter read. */
function hasDefinitionRecord<Key extends string>(
  node: CubeNode,
  key: Key,
): node is CubeNode & {
  subgraph: { extra: Record<Key, UnknownRecord> };
} {
  return isRecord(comfyGraphExtra(nativeNodeSubgraph(node))?.[key]);
}

/** Prefer instance-owned metadata while retaining definition fallback metadata. */
function readNodeMetadata(node: CubeNode): UnknownRecord {
  const identity = requireCubeIdentity(node);
  if (Object.keys(identity).length) return identity;
  return hasDefinitionRecord(node, 'sugarcubes_cube')
    ? comfyGraphExtra(nativeNodeSubgraph(node)).sugarcubes_cube
    : {};
}

/** Read unique non-empty strings from an untrusted metadata value. */
function readStrings(value: unknown): string[] {
  if (!Array.isArray(value)) return [];
  return Array.from(new Set(value.map(readString).filter(Boolean)));
}

/** Read one trimmed string. */
function readString(value: unknown): string {
  return typeof value === 'string' ? value.trim() : '';
}

/** Preserve an intentionally empty description while omitting unavailable legacy metadata. */
function readOptionalString(metadata: UnknownRecord, key: string): string | null {
  if (!Object.prototype.hasOwnProperty.call(metadata, key)) return null;
  return readString(metadata[key]);
}

/** Clone JSON-safe face state before crossing into save orchestration. */
function cloneRecord(value: unknown): UnknownRecord {
  if (!isRecord(value)) return {};
  const parsed: unknown = JSON.parse(JSON.stringify(value));
  return isRecord(parsed) ? parsed : {};
}
