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
/** Derive the left-to-right order of connected Cubes from their links and proximity matches. */

import { comfyLinkOriginId, comfyLinkTargetId } from '../graph/ComfyLinkEndpoints.js';
import { optionalComfyNodeId } from '../graph/ComfyNodeIdentity.js';
import { cubeMarkerKind } from '../graph/CubeMarkers.js';
import { buildLinkIndex } from '../graph/GraphQuery.js';
import type { ComfyGraph, GraphId } from '../types/graph.js';
import { normalizeLayoutBounds, type LayoutEntry } from './CubeLayoutEntries.js';

export interface LayoutIndex {
  instances?: LayoutEntry[];
  instanceByMarkerId?: ReadonlyMap<string, LayoutEntry>;
  graph?: ComfyGraph | null;
}

export interface ProximityMatch {
  outputId?: GraphId | null | undefined;
  inputId?: GraphId | null | undefined;
}

export interface ChainOrderStrategy {
  graph?: ComfyGraph | null;
  proximityMatches?: readonly ProximityMatch[] | null;
  anchorInstanceId?: GraphId | null;
}

interface EdgeIndex {
  outgoing: Map<string, Set<string>>;
  incoming: Map<string, Set<string>>;
}

interface EdgeIndexOptions {
  graph?: ComfyGraph | null | undefined;
  instanceByMarkerId?: ReadonlyMap<string, LayoutEntry> | undefined;
  proximityMatches?: readonly ProximityMatch[] | null | undefined;
}

function addDirectedEdge(
  outgoing: Map<string, Set<string>>,
  incoming: Map<string, Set<string>>,
  fromId: string,
  toId: string,
): void {
  if (!fromId || !toId || fromId === toId) {
    return;
  }
  const outSet = outgoing.get(fromId) ?? new Set();
  outSet.add(toId);
  outgoing.set(fromId, outSet);
  const inSet = incoming.get(toId) ?? new Set();
  inSet.add(fromId);
  incoming.set(toId, inSet);
}

function buildEdgeIndex({
  graph,
  instanceByMarkerId,
  proximityMatches,
}: EdgeIndexOptions): EdgeIndex {
  const outgoing = new Map<string, Set<string>>();
  const incoming = new Map<string, Set<string>>();
  if (!instanceByMarkerId) {
    return { outgoing, incoming };
  }
  if (graph) {
    const { links } = buildLinkIndex(graph);
    for (const link of links) {
      const originId = comfyLinkOriginId(link);
      const targetId = comfyLinkTargetId(link);
      if (originId == null || targetId == null) {
        continue;
      }
      const originInstance = instanceByMarkerId.get(String(originId));
      const targetInstance = instanceByMarkerId.get(String(targetId));
      if (!originInstance || !targetInstance) {
        continue;
      }
      const originMarker = originInstance.markers?.find(
        (marker) => String(optionalComfyNodeId(marker)) === String(originId),
      );
      const targetMarker = targetInstance.markers?.find(
        (marker) => String(optionalComfyNodeId(marker)) === String(targetId),
      );
      if (!originMarker || !targetMarker || cubeMarkerKind(originMarker) !== 'output') {
        continue;
      }
      const targetKind: string = cubeMarkerKind(targetMarker) || '';
      if (targetKind !== 'input' && targetKind !== 'inherit') {
        continue;
      }
      addDirectedEdge(outgoing, incoming, originInstance.instanceId, targetInstance.instanceId);
    }
  }
  const virtualMatches = Array.isArray(proximityMatches) ? proximityMatches : [];
  for (const match of virtualMatches) {
    const outputMarkerId = match?.outputId;
    const inputMarkerId = match?.inputId;
    if (outputMarkerId == null || inputMarkerId == null) {
      continue;
    }
    const outputInstance = instanceByMarkerId.get(String(outputMarkerId));
    const inputInstance = instanceByMarkerId.get(String(inputMarkerId));
    if (!outputInstance || !inputInstance) {
      continue;
    }
    addDirectedEdge(outgoing, incoming, outputInstance.instanceId, inputInstance.instanceId);
  }
  return { outgoing, incoming };
}

function isLinearChain(
  instances: readonly LayoutEntry[],
  outgoing: ReadonlyMap<string, ReadonlySet<string>>,
  incoming: ReadonlyMap<string, ReadonlySet<string>>,
): { ok: boolean; head: string | null } {
  const ids = instances.map((entry) => entry.instanceId).filter(Boolean);
  if (!ids.length) {
    return { ok: false, head: null };
  }
  let head: string | null = null;
  for (const id of ids) {
    const outCount = outgoing.get(id)?.size ?? 0;
    const inCount = incoming.get(id)?.size ?? 0;
    if (outCount > 1 || inCount > 1) {
      return { ok: false, head: null };
    }
    if (inCount === 0) {
      if (head && head !== id) {
        return { ok: false, head: null };
      }
      head = id;
    }
  }
  if (!head) {
    return { ok: false, head: null };
  }

  const visited = new Set<string>();
  let cursor: string | null = head;
  while (cursor) {
    if (visited.has(cursor)) {
      return { ok: false, head: null };
    }
    visited.add(cursor);
    const out = outgoing.get(cursor);
    if (!out || !out.size) {
      break;
    }
    if (out.size > 1) {
      return { ok: false, head: null };
    }
    cursor = Array.from(out)[0] ?? null;
  }
  if (visited.size !== ids.length) {
    return { ok: false, head: null };
  }
  return { ok: true, head };
}

function sortBySpatial(instances: readonly LayoutEntry[]): LayoutEntry[] {
  return [...instances].sort((a, b) => {
    const boundsA = normalizeLayoutBounds(a.bounds);
    const boundsB = normalizeLayoutBounds(b.bounds);
    const ax = boundsA ? boundsA.x : Number.POSITIVE_INFINITY;
    const bx = boundsB ? boundsB.x : Number.POSITIVE_INFINITY;
    if (ax !== bx) {
      return ax - bx;
    }
    const ay = boundsA ? boundsA.y : Number.POSITIVE_INFINITY;
    const by = boundsB ? boundsB.y : Number.POSITIVE_INFINITY;
    if (ay !== by) {
      return ay - by;
    }
    return String(a.instanceId).localeCompare(String(b.instanceId));
  });
}

function collectConnectedComponent(
  instances: readonly LayoutEntry[],
  outgoing: ReadonlyMap<string, ReadonlySet<string>>,
  incoming: ReadonlyMap<string, ReadonlySet<string>>,
  anchorInstanceId: GraphId | null | undefined,
): Set<string> | null {
  const anchorId =
    typeof anchorInstanceId === 'string' || typeof anchorInstanceId === 'number'
      ? String(anchorInstanceId).trim()
      : '';
  if (!anchorId) {
    return null;
  }
  const validIds = new Set(
    instances
      .map((entry) => (entry?.instanceId ? String(entry.instanceId).trim() : ''))
      .filter(Boolean),
  );
  if (!validIds.has(anchorId)) {
    return null;
  }
  const visited = new Set<string>();
  const queue = [anchorId];
  while (queue.length) {
    const current = queue.shift();
    if (!current || visited.has(current)) {
      continue;
    }
    visited.add(current);
    const outgoingNeighbors = outgoing.get(current);
    const incomingNeighbors = incoming.get(current);
    const neighbors = [
      ...(outgoingNeighbors ? Array.from(outgoingNeighbors) : []),
      ...(incomingNeighbors ? Array.from(incomingNeighbors) : []),
    ];
    for (const neighbor of neighbors) {
      if (!validIds.has(neighbor) || visited.has(neighbor)) {
        continue;
      }
      queue.push(neighbor);
    }
  }
  return visited;
}

/**
 * Derive chain order.
 */
export function deriveChainOrder(
  index: LayoutIndex | null | undefined,
  strategy: ChainOrderStrategy = {},
): LayoutEntry[] {
  const sourceInstances = Array.isArray(index?.instances) ? index.instances : [];
  if (!sourceInstances.length) {
    return [];
  }
  const graph = strategy?.graph || index?.graph || null;
  const { outgoing, incoming } = buildEdgeIndex({
    graph,
    instanceByMarkerId: index?.instanceByMarkerId,
    proximityMatches: strategy?.proximityMatches,
  });
  const connectedIds = collectConnectedComponent(
    sourceInstances,
    outgoing,
    incoming,
    strategy?.anchorInstanceId,
  );
  const instances = connectedIds
    ? sourceInstances.filter((entry) => connectedIds.has(entry?.instanceId))
    : sourceInstances;
  if (!instances.length) {
    return [];
  }
  const linear = isLinearChain(instances, outgoing, incoming);
  if (!linear.ok) {
    return sortBySpatial(instances);
  }
  const order: LayoutEntry[] = [];
  let cursor = linear.head;
  const byId = new Map(instances.map((entry) => [entry.instanceId, entry]));
  while (cursor) {
    const entry = byId.get(cursor);
    if (!entry) {
      break;
    }
    order.push(entry);
    const out = outgoing.get(cursor);
    if (!out || !out.size) {
      break;
    }
    cursor = Array.from(out)[0] ?? null;
  }
  if (order.length !== instances.length) {
    return sortBySpatial(instances);
  }
  return order;
}
