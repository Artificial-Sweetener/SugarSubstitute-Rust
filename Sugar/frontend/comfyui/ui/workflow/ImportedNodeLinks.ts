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
/** Read the node links a workflow saved by the Python application records for its Cubes. */
import { importedRelationNode, readCubeRelationNode } from '../relations/domain/RelationKeys.js';
import { pageRelationState } from '../relations/infrastructure/RelationWorkflowMetadata.js';
import { importedComposition } from './infrastructure/ComfyWorkflowComposition.js';
import { isRecord } from '../types/common.js';

/** One recorded link between relation node identities: the follower and the node it follows. */
export interface ImportedNodeLink {
  readonly target: string;
  readonly source: string;
}

/**
 * Return the links the workflow records, or `null` for a workflow that records none of its own.
 * A workflow with a composition and no link in it records that every node is independent.
 */
export function readImportedNodeLinks(
  workflow: Record<string, unknown>,
): readonly ImportedNodeLink[] | null {
  const page = pageRelationState(workflow);
  if (page)
    return Object.entries(page.nodeLinks).flatMap(([target, source]) =>
      source && target !== source && readCubeRelationNode(target) && readCubeRelationNode(source)
        ? [{ target, source }]
        : [],
    );
  const composition = importedComposition(workflow);
  if (!composition) return null;
  const relations = Array.isArray(composition.value_relations) ? composition.value_relations : [];
  const links = new Map<string, string>();
  for (const relation of relations) {
    if (!isRecord(relation) || relation.kind !== 'field_link') continue;
    const source = importedRelationNode(relation.source);
    if (!source || !Array.isArray(relation.targets)) continue;
    for (const endpoint of relation.targets) {
      const target = importedRelationNode(endpoint);
      if (target && target !== source) links.set(target, source);
    }
  }
  return [...links].map(([target, source]) => ({ target, source }));
}
