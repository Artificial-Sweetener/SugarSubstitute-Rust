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
/** Resolve exact graph-node ownership independently of a node's temporary presentation. */
import { nullableComfyApplicationGraph } from '../core/ComfyApplicationGraph.js';
import { COMFY_NODE_ID_SELECTOR, comfyCardNodeId } from '../core/ComfyNodeCardLandmarks.js';
import { comfyGraphId } from '../graph/ComfyGraphIdentity.js';
import { comfyNodeId } from '../graph/ComfyNodeIdentity.js';
import { nativeNodeSubgraph } from '../graph/ComfyNodeSubgraph.js';
import { nativeSubgraphDefinitions } from '../graph/ComfySubgraphDefinitions.js';
import { hasNativeGraphNodes, nativeGraphNodes } from '../graph/GraphQuery.js';
import { isRecord } from '../types/common.js';
import type { UnknownRecord } from '../types/common.js';
import type { ModelPickerBinding } from './ModelPickerBinding.js';

export interface GraphScope {
  readonly graph: UnknownRecord;
  readonly nodes: readonly UnknownRecord[];
  readonly owner: UnknownRecord | null;
}

interface LocatedModel {
  readonly scope: GraphScope;
  readonly node: UnknownRecord;
}

/** A display-only field has no graph address. A failed native lookup must never use that fallback. */
export type ModelGraphLookup = () => LocatedModel | null;

function identifier(value: unknown): string | null {
  if (typeof value === 'number' && Number.isSafeInteger(value)) return String(value);
  return typeof value === 'string' && value.trim() ? value : null;
}

/** Capture the card address while mounted, and resolve it against the live graph at each use. */
export function modelGraphLookup(
  app: unknown,
  binding: ModelPickerBinding,
): ModelGraphLookup | null {
  const locator =
    binding.anchor.closest<HTMLElement>('[data-cube-node-locator]')?.dataset.cubeNodeLocator ??
    binding.nodeLocator;
  const identified = binding.anchor.closest<HTMLElement>(COMFY_NODE_ID_SELECTOR);
  const nodeId = identified ? comfyCardNodeId(identified) : undefined;
  if (
    !isRecord(app) ||
    !isRecord(nullableComfyApplicationGraph(app)) ||
    (locator == null && nodeId == null)
  )
    return null;
  return () => {
    const root = nullableComfyApplicationGraph(app);
    let match: LocatedModel | null = null;
    for (const scope of graphScopes(root)) {
      if (locator == null && scope.graph !== root) continue;
      const graphId = locator == null ? null : identifier(comfyGraphId(scope.graph));
      if (locator != null && graphId === null) continue;
      for (const node of scope.nodes) {
        const id = identifier(comfyNodeId(node));
        if (id === null || (locator != null ? locator !== `${graphId}:${id}` : nodeId !== id))
          continue;
        if (match) return null;
        match = { scope, node };
      }
    }
    return match;
  };
}

/** Find exact native graph ownership while refusing ambiguous numeric identities. */
export function locateModelGraph(app: unknown, binding: ModelPickerBinding): LocatedModel | null {
  return modelGraphLookup(app, binding)?.() ?? null;
}

/** Traverse each graph once, keeping the containing node ahead of registry aliases. */
function graphScopes(root: unknown): GraphScope[] {
  const scopes: GraphScope[] = [];
  const seen = new Set<object>();
  const pending: { graph: unknown; owner: UnknownRecord | null }[] = [{ graph: root, owner: null }];
  for (let entry = pending.pop(); entry; entry = pending.pop()) {
    const { graph, owner } = entry;
    if (!isRecord(graph) || seen.has(graph)) continue;
    seen.add(graph);
    const nodes = hasNativeGraphNodes(graph) ? nativeGraphNodes(graph).filter(isRecord) : [];
    scopes.push({ graph, nodes, owner });
    const definitions = nativeSubgraphDefinitions(graph);
    if (definitions)
      for (const child of [...definitions.values()].reverse())
        pending.push({ graph: child, owner: null });
    for (const node of [...nodes].reverse()) {
      const child = nativeNodeSubgraph(node);
      if (child) pending.push({ graph: child, owner: node });
    }
  }
  return scopes;
}

/** Locate the same node object after presentation remounts, rejecting replacement workflows. */
export function findModelGraphNode(app: unknown, node: object): GraphScope | null {
  if (!isRecord(app)) return null;
  return (
    graphScopes(nullableComfyApplicationGraph(app)).find((scope) =>
      scope.nodes.some((candidate) => candidate === node),
    ) ?? null
  );
}
