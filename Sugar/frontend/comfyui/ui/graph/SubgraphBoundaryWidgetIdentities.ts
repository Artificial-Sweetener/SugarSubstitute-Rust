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
/** Identify widget fields supplied by a serialized subgraph input boundary. */

import { readSerializedLinkTuple } from './ComfyLinkTuple.js';
import { comfySocketName } from './ComfySocketName.js';
import { comfyNodeInputs } from './ComfyNodeSockets.js';
import { comfyInputWidgetName } from './ComfyInputWidget.js';
import { comfySocketLink } from './ComfySocketLinks.js';
import {
  comfyLinkTargetSlot,
  comfyLinkId,
  comfyLinkOriginId,
  comfyLinkTargetId,
} from './ComfyLinkEndpoints.js';
import { comfyNodeId } from './ComfyNodeIdentity.js';
import type { ComfyLink, ComfyNode } from '../types/graph.js';

const SUBGRAPH_INPUT_NODE_ID = '-10';

export interface SubgraphBoundarySource {
  links?: ComfyLink[];
  nodes?: ComfyNode[];
}

/** Index boundary-supplied widget names by their target node identity. */
export function indexSubgraphBoundaryWidgetNames(
  subgraph: SubgraphBoundarySource,
): ReadonlyMap<string, ReadonlySet<string>> {
  const boundaryTargets = boundaryLinkTargets(subgraph.links);
  const indexed = new Map<string, ReadonlySet<string>>();
  const seenNodes = new Set<string>();
  const usedLinks = new Set<string>();
  for (const node of subgraph.nodes ?? []) {
    const nodeId = graphIdKey(comfyNodeId(node));
    if (!nodeId) continue;
    if (seenNodes.has(nodeId)) throw new Error('Ambiguous subgraph node ID ' + nodeId);
    seenNodes.add(nodeId);
    const names = new Set<string>();
    for (const [slot, input] of (comfyNodeInputs(node) ?? []).entries()) {
      const linkId = graphIdKey(comfySocketLink(input));
      const name = readWidgetName(input);
      const target = boundaryTargets.get(linkId);
      if (!target) continue;
      if (
        usedLinks.has(linkId) ||
        target.id !== nodeId ||
        (target.slot != null && String(target.slot) !== String(slot))
      ) {
        throw new Error('Conflicting subgraph boundary for link ' + linkId);
      }
      usedLinks.add(linkId);
      if (name) names.add(name);
    }
    if (names.size > 0) indexed.set(nodeId, names);
  }
  return indexed;
}

/** Map subgraph-input link identities to their exact target nodes. */
function boundaryLinkTargets(links: readonly ComfyLink[] | undefined) {
  const targets = new Map<string, { id: string; slot: unknown }>();
  const seen = new Set<string>();
  for (const link of links ?? []) {
    const tuple = Array.isArray(link) ? readSerializedLinkTuple(link) : null;
    const originId = graphIdKey(tuple ? tuple.originId : comfyLinkOriginId(link));
    const linkId = graphIdKey(tuple ? tuple.id : comfyLinkId(link));
    const targetId = graphIdKey(tuple ? tuple.targetId : comfyLinkTargetId(link));
    if (!linkId) continue;
    if (seen.has(linkId) && (originId === SUBGRAPH_INPUT_NODE_ID || targets.has(linkId)))
      throw new Error('Ambiguous subgraph boundary link ' + linkId);
    seen.add(linkId);
    if (originId === SUBGRAPH_INPUT_NODE_ID && targetId) {
      targets.set(linkId, {
        id: targetId,
        slot: tuple ? tuple.targetSlot : comfyLinkTargetSlot(link),
      });
    }
  }
  return targets;
}

/** Read one widget's stable identity from its adjacent serialized input. */
function readWidgetName(input: NonNullable<ComfyNode['inputs']>[number]): string {
  const widgetName = comfyInputWidgetName(input);
  const rawName = typeof widgetName === 'string' ? widgetName : comfySocketName(input);
  return typeof rawName === 'string' ? rawName.trim() : '';
}

/** Normalize Comfy's supported number-or-string graph identity for lookup. */
function graphIdKey(value: unknown): string {
  return typeof value === 'string' || typeof value === 'number' ? String(value) : '';
}
