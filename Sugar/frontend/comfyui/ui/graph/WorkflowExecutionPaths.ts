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
/** Traverse flattened execution identities without treating sibling uses as cycles. */
import { isRecord, type UnknownRecord } from '../types/common.js';
import { executionWorkflowSubgraphs } from './ComfyWorkflowDefinitions.js';
import { comfyNodeProperties } from './ComfyNodeProperties.js';
import { comfyNodeId } from './ComfyNodeIdentity.js';
import { hasNativeNodeSubgraph, nativeNodeSubgraph } from './ComfyNodeSubgraph.js';
import {
  getGraphNodes,
  hasNativeGraphNodes,
  nativeGraphNodes,
  preferredGraphNodes,
} from './GraphQuery.js';
import type { ComfyGraph, ComfyNode } from '../types/graph.js';

interface ExecutionVisit<Node> {
  readonly node: Node;
  readonly path: string;
  readonly segments: readonly string[];
  readonly chain: readonly Node[];
  readonly nested: UnknownRecord | null;
}

interface GraphAccess<Node> {
  nodes(graph: UnknownRecord): readonly Node[];
  segment(node: Node, depth: number): string | null;
  nested(node: Node): UnknownRecord | null;
  enter?(graph: UnknownRecord): void;
}

/** Bound each branch independently and preserve child-first input capture. */
function* walk<Node>(
  graph: UnknownRecord,
  access: GraphAccess<Node>,
  childrenFirst: boolean,
  prefix: readonly string[] = [],
  chain: readonly Node[] = [],
  ancestors: ReadonlySet<object> = new Set(),
): Generator<ExecutionVisit<Node>> {
  if (chain.length > 32 || ancestors.has(graph)) return;
  access.enter?.(graph);
  const next = new Set([...ancestors, graph]);
  for (const node of access.nodes(graph)) {
    const id = access.segment(node, prefix.length);
    if (id === null) continue;
    const segments = id ? [...prefix, id] : prefix,
      nested = access.nested(node);
    const visit = { node, path: segments.join(':'), segments, chain: [...chain, node], nested };
    if (!childrenFirst) yield visit;
    if (nested) yield* walk(nested, access, childrenFirst, segments, visit.chain, next);
    if (childrenFirst) yield visit;
  }
}

/** Reject collection values that cannot represent a serialized graph or node. */
function record(value: unknown): value is UnknownRecord {
  return isRecord(value) && !Array.isArray(value);
}

/** Preserve authored execution ordinals for source enumeration. */
function order(node: UnknownRecord, fallback: number): number {
  return typeof node.order === 'number' && Number.isSafeInteger(node.order) && node.order >= 0
    ? node.order
    : fallback;
}

/** Reject ambiguous local identifiers before they collide with a nested source. */
function localId(value: unknown): string | null {
  if (typeof value === 'number' && Number.isSafeInteger(value) && value >= 0) return String(value);
  return typeof value === 'string' &&
    value.length > 0 &&
    value.length <= 4096 &&
    !value.includes(':')
    ? value
    : null;
}

/** Resolve inline and referenced definitions against one detached workflow. */
export function serializedExecutionPaths(
  workflow: UnknownRecord,
  purpose: 'sources' | 'inputs',
): Generator<ExecutionVisit<UnknownRecord>> {
  const definitions = new Map(
    executionWorkflowSubgraphs(workflow, record)
      .filter(record)
      .map((entry) => [entry.id, entry]),
  );
  return walk(
    workflow,
    {
      nodes(graph) {
        const nodes = Array.isArray(graph.nodes) ? graph.nodes.filter(record) : [];
        if (purpose === 'inputs') return nodes;
        return nodes
          .map((node, index) => ({ node, index }))
          .sort((a, b) => order(a.node, a.index) - order(b.node, b.index))
          .map((item) => item.node);
      },
      segment: (node) => localId(comfyNodeId(node)),
      nested(node) {
        const inline = nativeNodeSubgraph(node);
        return record(inline) ? inline : (definitions.get(node.type) ?? null);
      },
    },
    purpose === 'inputs',
  );
}

/** Read live instances with the host collection policy appropriate to their lifecycle. */
export function* liveExecutionPaths(
  root: unknown,
  collection: 'preferred' | 'mounted' | 'native' | 'images' = 'preferred',
  compiled = false,
  graphs?: Set<UnknownRecord>,
): Generator<ExecutionVisit<ComfyNode & UnknownRecord>> {
  if (!record(root)) return;
  yield* walk<ComfyNode & UnknownRecord>(
    root,
    {
      enter: (graph) => graphs?.add(graph),
      nodes(graph) {
        const nodes =
          collection === 'mounted' || collection === 'images'
            ? getGraphNodes(graph)
            : collection === 'native'
              ? hasNativeGraphNodes(graph)
                ? nativeGraphNodes(graph)
                : []
              : preferredGraphNodes(graph as ComfyGraph);
        return Array.isArray(nodes)
          ? nodes.filter((node): node is ComfyNode & UnknownRecord => record(node))
          : [];
      },
      segment(node, depth) {
        const id = localId(comfyNodeId(node));
        // Decoded images can match by URL before LiteGraph assigns a local identity.
        if (collection === 'images') return id?.trim() ?? '';
        if (!id || !compiled) return id;
        const properties = comfyNodeProperties(node) ?? {};
        const cube = record(properties.sugarcubes_cube) ? properties.sugarcubes_cube : {};
        const symbol = depth ? properties.sugarcubes_symbol : cube.instance_id;
        return typeof symbol === 'string' && symbol.trim() ? symbol.trim() : id;
      },
      nested(node) {
        if (collection === 'images' && !hasNativeNodeSubgraph(node)) return null;
        const graph = nativeNodeSubgraph(node);
        return record(graph) ? graph : null;
      },
    },
    false,
  );
}

/** Resolve a running node by its complete host or compiled path in the displayed graph. */
export function nestedExecutionNode(graph: unknown, path: string): ComfyNode | null {
  for (const compiled of [false, true]) {
    for (const visit of liveExecutionPaths(graph, 'preferred', compiled))
      if (visit.path === path) return visit.node;
  }
  return null;
}
