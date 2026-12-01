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
/**
 * Own the SugarCubes graph integration layer in `frontend/comfyui/ui/graph/GraphQuery.js`.
 */

import { optionalComfySocketType } from './ComfySocketType.js';
import {
  comfyNodeInputs,
  comfyNodeOutputs,
  hasComfyNodeInputs,
  hasComfyNodeOutputs,
} from './ComfyNodeSockets.js';
import { optionalComfySocketLink, preferredComfyOutputLinkIds } from './ComfySocketLinks.js';
import {
  canonicalLinkOriginId,
  comfyLinkOriginId,
  comfyLinkTargetId,
  setCanonicalLinkOriginId,
  setCanonicalLinkTargetId,
  comfyLinkOriginSlot,
  comfyLinkTargetSlot,
  setComfyLinkOriginSlot,
  setComfyLinkTargetSlot,
} from './ComfyLinkEndpoints.js';
import { comfyNodeId, hasComfyNodeId } from './ComfyNodeIdentity.js';
import { isRecord } from '../types/common.js';
import type { UnknownRecord } from '../types/common.js';
import { requireLiveGraphMethod } from './ComfyGraphMethod.js';
import type { ComfyGraph, ComfyGroup, ComfyLink, ComfyNode, GraphId } from '../types/graph.js';

/** Read Comfy's live node array, preserving the collection identity and missing-value result. */
export function nativeGraphNodes<T>(graph: { readonly _nodes: T }): T;
/** Preserve the missing-array result when a graph has only a public collection. */
export function nativeGraphNodes<T>(
  graph: { readonly _nodes?: T } | null | undefined,
): T | undefined;
/** Return the backing value without copying it or invoking graph serialization. */
export function nativeGraphNodes<T>(
  graph: { readonly _nodes?: T } | null | undefined,
): T | undefined {
  return graph?._nodes;
}

/** Check the private node array required by live native graph operations. */
export function hasNativeGraphNodes<G extends { readonly _nodes?: unknown }>(
  graph: G | null | undefined,
): graph is G & { _nodes: unknown[] } {
  return Array.isArray(nativeGraphNodes(graph));
}

/** Choose the private collection when supplied, including an explicitly empty array. */
export function preferredGraphNodes<T>(
  graph: { _nodes?: T; nodes?: T } | null | undefined,
): T | undefined {
  return nativeGraphNodes(graph) ?? graph?.nodes;
}

/**
 * Get graph nodes.
 */
export function getGraphNodes(graph: unknown): ComfyNode[] {
  if (!isRecord(graph)) return [];
  if (hasNativeGraphNodes(graph)) return nativeGraphNodes(graph) as ComfyNode[];
  if (Array.isArray(graph.nodes)) return graph.nodes as ComfyNode[];
  return [];
}

/** Bind a required root lookup, resolving the installed method again for every mutation. */
export function requireGraphNodeReader(graph: ComfyGraph): (id: GraphId) => unknown {
  return requireLiveGraphMethod(graph, 'getNodeById');
}

/** Read a native node by its supplied identity, then search the live collection in order. */
export function findComfyGraphNode(
  graph: ComfyGraph,
  id: GraphId | null | undefined,
  methodRead: 'capture' | 'recheck',
): ComfyNode | null {
  if (id == null) return null;
  const captured = graph.getNodeById;
  if (typeof captured === 'function') {
    // Boundary traversal checks the descriptor, then invokes the current value, including a replacement.
    const current = methodRead === 'recheck' ? (graph.getNodeById as typeof captured) : captured;
    const found: unknown = current.call(graph, id);
    if (isRecord(found)) return found as ComfyNode;
  }
  return getGraphNodes(graph).find((node) => String(comfyNodeId(node)) === String(id)) ?? null;
}

/** Capture the page graph's optional reader, preserving its receiver and opaque lookup result. */
export function captureGraphNodeReader(
  graph: ComfyGraph | null,
): ((id: GraphId) => unknown) | null {
  const find = graph?.getNodeById;
  return typeof find === 'function' ? (id) => Reflect.apply(find, graph, [id]) : null;
}

/** Read Comfy's live group array first and otherwise return its public collection as supplied. */
export function graphGroupCollection<T>(
  graph: { _groups?: T; groups?: T } | null | undefined,
): T | undefined {
  return Array.isArray(graph?._groups) ? graph._groups : graph?.groups;
}

/** Read the native or public group array from an untrusted host value. */
export function getGraphGroups(graph: unknown): ComfyGroup[] {
  if (!isRecord(graph)) return [];
  const groups = graphGroupCollection<unknown>(graph);
  return Array.isArray(groups) ? groups : [];
}

export interface LinkIndex {
  outgoing: Map<string, ComfyLink[]>;
  incoming: Map<string, ComfyLink[]>;
  links: ComfyLink[];
}

function normalizeLinkId(value: unknown): string {
  if (typeof value === 'number' && Number.isFinite(value)) {
    return String(value);
  }
  if (typeof value === 'string') {
    const trimmed = value.trim();
    return trimmed ? trimmed : '';
  }
  if (value == null) {
    return '';
  }
  return String(value);
}

function coerceLinkId(value: unknown): GraphId | null {
  const normalized = normalizeLinkId(value);
  if (!normalized) {
    return null;
  }
  const asNumber = Number(normalized);
  if (Number.isFinite(asNumber) && String(asNumber) === normalized) {
    return asNumber;
  }
  return normalized;
}

function collectLinksFromContainer(container: unknown): ComfyLink[] {
  if (!container) {
    return [];
  }
  const links: ComfyLink[] = [];
  const append = (value: unknown): void => {
    if (isRecord(value)) {
      links.push(value as ComfyLink);
    }
  };
  if (Array.isArray(container)) {
    container.forEach(append);
    return links;
  }
  if (container instanceof Map) {
    container.forEach(append);
    return links;
  }
  if (typeof container === 'object') {
    for (const value of Object.values(container)) {
      append(value);
    }
  }
  return links;
}

function buildLinkKey(link: ComfyLink | null | undefined): string {
  if (!link || typeof link !== 'object') {
    return '';
  }
  const id = normalizeLinkId(link.id);
  if (id) {
    return `id:${id}`;
  }
  const origin = normalizeLinkId(comfyLinkOriginId(link));
  const originSlot = normalizeLinkId(comfyLinkOriginSlot(link));
  const target = normalizeLinkId(comfyLinkTargetId(link));
  const targetSlot = normalizeLinkId(comfyLinkTargetSlot(link));
  if (!origin || !target) {
    return '';
  }
  return `${origin}:${originSlot}->${target}:${targetSlot}`;
}

function dedupeLinks(links: readonly ComfyLink[]): ComfyLink[] {
  const deduped: ComfyLink[] = [];
  const seen = new Set<string>();
  for (const link of links) {
    const key = buildLinkKey(link);
    if (key && seen.has(key)) {
      continue;
    }
    if (key) {
      seen.add(key);
    }
    deduped.push(link);
  }
  return deduped;
}

function collectLinksFromSlots(graph: ComfyGraph): ComfyLink[] {
  const nodes = getGraphNodes(graph);
  if (!nodes.length) {
    return [];
  }

  const inputsByLinkId = new Map<
    string,
    Array<{ targetNodeId: GraphId; targetSlot: number; type: unknown }>
  >();
  for (const node of nodes) {
    if (node == null || !hasComfyNodeId(node) || !hasComfyNodeInputs(node)) {
      continue;
    }
    for (let slotIndex = 0; slotIndex < comfyNodeInputs(node).length; slotIndex += 1) {
      const input = comfyNodeInputs(node)[slotIndex];
      const key = normalizeLinkId(optionalComfySocketLink(input));
      if (!key) {
        continue;
      }
      if (!inputsByLinkId.has(key)) {
        inputsByLinkId.set(key, []);
      }
      inputsByLinkId.get(key)?.push({
        targetNodeId: comfyNodeId(node),
        targetSlot: slotIndex,
        type: optionalComfySocketType(input) ?? null,
      });
    }
  }

  const linksById = new Map<string, ComfyLink>();
  for (const node of nodes) {
    if (node == null || !hasComfyNodeId(node) || !hasComfyNodeOutputs(node)) {
      continue;
    }
    for (let slotIndex = 0; slotIndex < comfyNodeOutputs(node).length; slotIndex += 1) {
      const output = comfyNodeOutputs(node)[slotIndex];
      const outputLinks = preferredComfyOutputLinkIds(output);
      for (const linkId of outputLinks) {
        const key = normalizeLinkId(linkId);
        if (!key) {
          continue;
        }
        const existing = linksById.get(key) ?? {
          id: coerceLinkId(linkId),
          origin_id: comfyNodeId(node),
          origin_slot: slotIndex,
          target_id: null,
          target_slot: null,
          type: optionalComfySocketType(output) ?? null,
        };
        if (canonicalLinkOriginId(existing) == null) {
          setCanonicalLinkOriginId(existing, comfyNodeId(node));
        }
        if (comfyLinkOriginSlot(existing) == null) {
          setComfyLinkOriginSlot(existing, slotIndex);
        }
        if (!existing.type && optionalComfySocketType(output)) {
          existing.type = optionalComfySocketType(output);
        }
        const targets = inputsByLinkId.get(key);
        if (Array.isArray(targets) && targets.length) {
          const [target] = targets;
          setCanonicalLinkTargetId(existing, target?.targetNodeId ?? null);
          setComfyLinkTargetSlot(existing, target?.targetSlot ?? null);
          if (!existing.type && target?.type) {
            existing.type = target.type;
          }
        }
        linksById.set(key, existing);
      }
    }
  }

  for (const [key, targets] of inputsByLinkId.entries()) {
    if (linksById.has(key) || !targets.length) {
      continue;
    }
    const [target] = targets;
    linksById.set(key, {
      id: coerceLinkId(key),
      origin_id: null,
      origin_slot: null,
      target_id: target?.targetNodeId ?? null,
      target_slot: target?.targetSlot ?? null,
      type: target?.type ?? null,
    });
  }

  return Array.from(linksById.values());
}

/** Bind a required lookup for root mutations, following replacement hooks on the same graph. */
export function requireGraphLinkReader(graph: UnknownRecord): (id: GraphId) => ComfyLink | null {
  const lookup = requireLiveGraphMethod(graph, 'getLink');
  return (id) => {
    const value = lookup(id);
    return isRecord(value) ? value : null;
  };
}

/** Read only the graph method, retaining a native miss for the caller's own fallback. */
export function readNativeGraphLink(graph: ComfyGraph, id: GraphId): ComfyLink | null | undefined {
  return graph.getLink?.(id);
}

/** Visit promoted input links lazily so the first valid internal seed ends discovery. */
export function* nativePromotedInputLinks(graph: UnknownRecord, slot: unknown): Generator<unknown> {
  if (isRecord(slot) && Array.isArray(slot.linkIds) && typeof graph.getLink === 'function') {
    for (const id of slot.linkIds) yield graph.getLink.call(graph, id);
  }
}

/** Proximity uses the native lookup when present and otherwise searches the public table. */
export function resolvePublicGraphLink(
  graph: ComfyGraph | null | undefined,
  linkId: GraphId | null,
): ComfyLink | null {
  if (!graph || linkId == null) return null;
  if (typeof graph.getLink === 'function') return graph.getLink(linkId) ?? null;
  const links = graph.links;
  if (links instanceof Map) return links.get(linkId) ?? null;
  if (Array.isArray(links)) {
    return links.find((link) => String(link.id) === String(linkId)) ?? null;
  }
  return links?.[String(linkId)] ?? null;
}

/** Prefer the public collection when present, including an explicitly empty collection. */
export function preferredGraphLinks<T>(graph: { links?: T; _links?: T }): T | undefined {
  return graph.links ?? graph._links;
}

/** Read one graph link across Comfy's public and serialized containers. */
export function resolveBoundaryLink(graph: ComfyGraph, linkId: GraphId): ComfyLink | null {
  if (typeof graph.getLink === 'function') return graph.getLink(linkId) ?? null;
  for (const container of [graph._links, graph.links]) {
    if (container instanceof Map) {
      const value = container.get(linkId);
      if (value) return value;
    } else if (Array.isArray(container)) {
      const value = container.find((entry) => String(entry.id) === String(linkId));
      if (value) return value;
    } else if (isRecord(container)) {
      const value = container[String(linkId)];
      if (isRecord(value)) return value as ComfyLink;
    }
  }
  return null;
}

/** Resolve one host graph link using its method first, then its preferred collection and exact identifier. */
export function resolveGraphLink(graph: ComfyGraph, id: GraphId): ComfyLink | null {
  const fromMethod = readNativeGraphLink(graph, id);
  if (fromMethod) return fromMethod;
  const links = preferredGraphLinks(graph);
  if (links instanceof Map) return links.get(id) ?? null;
  if (Array.isArray(links)) return links.find((link) => link.id === id) ?? null;
  return links?.[String(id)] ?? null;
}

/**
 * Collect graph links.
 */
export function collectGraphLinks(graph: unknown): ComfyLink[] {
  if (!isRecord(graph)) {
    return [];
  }
  const collected = dedupeLinks([
    ...collectLinksFromContainer(graph.links),
    ...collectLinksFromContainer(graph._links),
  ]).filter(Boolean);
  if (collected.length) {
    return collected;
  }
  return dedupeLinks(collectLinksFromSlots(graph as ComfyGraph)).filter(Boolean);
}

/**
 * Build link index.
 */
export function buildLinkIndex(graph: unknown): LinkIndex {
  const outgoing = new Map<string, ComfyLink[]>();
  const incoming = new Map<string, ComfyLink[]>();
  const links = collectGraphLinks(graph);
  for (const link of links) {
    const originId = comfyLinkOriginId(link);
    const targetId = comfyLinkTargetId(link);
    if (originId == null || targetId == null) {
      continue;
    }
    const originKey = String(originId);
    const targetKey = String(targetId);
    const outList = outgoing.get(originKey) ?? [];
    outList.push(link);
    outgoing.set(originKey, outList);
    const inList = incoming.get(targetKey) ?? [];
    inList.push(link);
    incoming.set(targetKey, inList);
  }
  return { outgoing, incoming, links };
}
