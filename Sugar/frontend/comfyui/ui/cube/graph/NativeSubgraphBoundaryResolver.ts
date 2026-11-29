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
/** Resolve native subgraph boundaries to Comfy's flattened prompt identities. */

import {
  comfyInputWidgetName,
  optionalComfyInputWidgetName,
} from '../../graph/ComfyInputWidget.js';
import { comfyNodeTypeText } from '../../graph/ComfyNodeType.js';
import {
  comfyLinkOriginId,
  comfyLinkTargetId,
  comfyLinkOriginSlot,
  comfyLinkTargetSlot,
} from '../../graph/ComfyLinkEndpoints.js';
import { comfyNodeId, hasComfyNodeId } from '../../graph/ComfyNodeIdentity.js';
import {
  hasNativeNodeSubgraph,
  nativeNodeSubgraph,
  recheckedNativeSubgraphMatch,
} from '../../graph/ComfyNodeSubgraph.js';
import { getGraphNodes, resolveBoundaryLink } from '../../graph/GraphQuery.js';
import { isRecord } from '../../types/common.js';
import type {
  ComfyGraph,
  ComfyInput,
  ComfyLink,
  ComfyNode,
  ComfyOutput,
  GraphId,
} from '../../types/graph.js';

export interface NativePromptOutput {
  nodeId: GraphId;
  slot: number;
}

export interface NativePromptInputTarget {
  nodeId: GraphId;
  inputSlot: number;
  inputName: string;
}

/** Identify the native field contract behind a promoted widget. */
export interface NativeWidgetOrigin {
  classType: string;
  inputName: string;
}

/** Retain the exact host owner for contract validation at an explicitly exposed boundary. */
export interface ResolvedNativeInput extends NativePromptInputTarget {
  node: ComfyNode;
}

interface ResolvedSubgraphConnection {
  link?: ComfyLink;
  inputNode?: ComfyNode;
  input?: ComfyInput;
  outputNode?: ComfyNode;
  output?: ComfyOutput;
}

interface SubgraphBoundarySlot {
  linkIds?: GraphId[];
}

interface TraversableSubgraph extends ComfyGraph {
  inputNode?: { slots?: SubgraphBoundarySlot[] };
  outputNode?: { slots?: SubgraphBoundarySlot[] };
}

interface TraversableSubgraphNode extends ComfyNode {
  subgraph: TraversableSubgraph;
  isSubgraphNode(): boolean;
  resolveSubgraphInputLinks?(slot: number): ResolvedSubgraphConnection[];
  resolveSubgraphOutputLink?(slot: number): ResolvedSubgraphConnection | undefined;
}

/** Own the one recursive translation from surface slots to prompt endpoints. */
export class NativeSubgraphBoundaryResolver {
  readonly #logger: Pick<Console, 'warn'>;

  /** Bind diagnostics for malformed or circular host subgraphs. */
  constructor(logger: Pick<Console, 'warn'>) {
    this.#logger = logger;
  }

  /** Resolve one surface output to the leaf output used by Comfy prompt flattening. */
  resolveOutput(node: ComfyNode, slot: number): NativePromptOutput | null {
    if (!hasComfyNodeId(node)) return null;
    return this.#resolveOutput(node, slot, [comfyNodeId(node)], new Set());
  }

  /** Resolve one surface input to every leaf prompt target behind its boundary. */
  resolveInputTargets(node: ComfyNode, slot: number): NativePromptInputTarget[] {
    if (!hasComfyNodeId(node)) return [];
    return this.#resolveInputTargets(node, slot, [comfyNodeId(node)], new Set()).map(
      ({ nodeId, inputSlot, inputName }) => ({ nodeId, inputSlot, inputName }),
    );
  }

  /** Preserve leaf field contracts when a native subgraph renames its promoted widget. */
  resolveWidgetOrigins(node: ComfyNode, name: string): NativeWidgetOrigin[] {
    if (!isTraversableSubgraphNode(node)) {
      return [{ classType: comfyNodeTypeText(node), inputName: name }];
    }
    const origins = this.resolveWidgetTargets(node, name).map(
      ({ node: leaf, inputSlot, inputName }) => ({
        classType: comfyNodeTypeText(leaf),
        inputName: optionalComfyInputWidgetName(leaf.inputs?.[inputSlot]) ?? inputName,
      }),
    );
    return origins.filter(
      (origin, index) =>
        origins.findIndex(
          (other) => other.classType === origin.classType && other.inputName === origin.inputName,
        ) === index,
    );
  }

  /** Return exact leaf owners only for a widget explicitly exposed through the native facade. */
  resolveWidgetTargets(node: ComfyNode, name: string): ResolvedNativeInput[] {
    const slot =
      node.inputs?.findIndex(
        (input) => comfyInputWidgetName(input) === name || input.name === name,
      ) ?? -1;
    if (slot < 0 || !hasComfyNodeId(node)) return [];
    return this.#resolveInputTargets(node, slot, [comfyNodeId(node)], new Set());
  }

  /** Recurse through output boundaries while retaining the exact instance path. */
  #resolveOutput(
    node: ComfyNode,
    slot: number,
    executionPath: GraphId[],
    visited: Set<ComfyNode>,
  ): NativePromptOutput | null {
    if (!isTraversableSubgraphNode(node)) {
      return { nodeId: joinExecutionPath(executionPath), slot };
    }
    if (visited.has(node)) {
      this.#logger.warn('SugarCubes skipped a circular native subgraph output boundary.', {
        nodeId: comfyNodeId(node),
        slot,
      });
      return null;
    }
    const nextVisited = new Set(visited);
    nextVisited.add(node);
    const resolved = resolveSubgraphOutput(node, slot);
    const outputNode = resolved?.outputNode;
    const outputLink = resolved?.link;
    const outputSlot = readLinkSlot(
      outputLink == null ? undefined : comfyLinkOriginSlot(outputLink),
      outputNode?.outputs,
      resolved?.output,
    );
    if (!outputNode || outputSlot < 0 || !hasComfyNodeId(outputNode)) return null;
    return this.#resolveOutput(
      outputNode,
      outputSlot,
      [...executionPath, comfyNodeId(outputNode)],
      nextVisited,
    );
  }

  /** Recurse through input fanout while retaining every exact instance path. */
  #resolveInputTargets(
    node: ComfyNode,
    slot: number,
    executionPath: GraphId[],
    visited: Set<ComfyNode>,
  ): ResolvedNativeInput[] {
    if (!isTraversableSubgraphNode(node)) {
      const input = node.inputs?.[slot];
      if (!input) return [];
      return [
        {
          nodeId: joinExecutionPath(executionPath),
          inputSlot: slot,
          inputName: readSlotName(input, slot),
          node,
        },
      ];
    }
    if (visited.has(node)) {
      this.#logger.warn('SugarCubes skipped a circular native subgraph input boundary.', {
        nodeId: comfyNodeId(node),
        slot,
      });
      return [];
    }
    const nextVisited = new Set(visited);
    nextVisited.add(node);
    const targets: ResolvedNativeInput[] = [];
    for (const resolved of resolveSubgraphInputs(node, slot)) {
      const inputNode = resolved.inputNode;
      const inputLink = resolved.link;
      const inputSlot = readLinkSlot(
        inputLink == null ? undefined : comfyLinkTargetSlot(inputLink),
        inputNode?.inputs,
        resolved.input,
      );
      if (!inputNode || inputSlot < 0 || !hasComfyNodeId(inputNode)) continue;
      targets.push(
        ...this.#resolveInputTargets(
          inputNode,
          inputSlot,
          [...executionPath, comfyNodeId(inputNode)],
          nextVisited,
        ),
      );
    }
    return dedupeInputTargets(targets);
  }
}

/** Resolve Comfy's authoritative subgraph input links with a version-safe fallback. */
function resolveSubgraphInputs(
  node: TraversableSubgraphNode,
  slot: number,
): ResolvedSubgraphConnection[] {
  if (typeof node.resolveSubgraphInputLinks === 'function') {
    return node.resolveSubgraphInputLinks(slot);
  }
  const boundary = nativeNodeSubgraph(node).inputNode?.slots?.[slot];
  return (boundary?.linkIds ?? [])
    .map((linkId) => resolveConnection(nativeNodeSubgraph(node), linkId))
    .filter((value): value is ResolvedSubgraphConnection => value !== null);
}

/** Resolve Comfy's authoritative subgraph output link with a version-safe fallback. */
function resolveSubgraphOutput(
  node: TraversableSubgraphNode,
  slot: number,
): ResolvedSubgraphConnection | null {
  if (typeof node.resolveSubgraphOutputLink === 'function') {
    return node.resolveSubgraphOutputLink(slot) ?? null;
  }
  const linkId = nativeNodeSubgraph(node).outputNode?.slots?.[slot]?.linkIds?.[0];
  return linkId == null ? null : resolveConnection(nativeNodeSubgraph(node), linkId);
}

/** Resolve one boundary link without requiring Comfy's concrete LLink class. */
function resolveConnection(
  graph: TraversableSubgraph,
  linkId: GraphId,
): ResolvedSubgraphConnection | null {
  const link = resolveBoundaryLink(graph, linkId);
  if (!link) return null;
  const inputNode = readGraphNode(graph, comfyLinkTargetId(link));
  const outputNode = readGraphNode(graph, comfyLinkOriginId(link));
  const inputSlot = Number(comfyLinkTargetSlot(link));
  const outputSlot = Number(comfyLinkOriginSlot(link));
  const input = inputNode?.inputs?.[inputSlot];
  const output = outputNode?.outputs?.[outputSlot];
  return {
    link,
    ...(inputNode ? { inputNode } : {}),
    ...(input ? { input } : {}),
    ...(outputNode ? { outputNode } : {}),
    ...(output ? { output } : {}),
  };
}

/** Read one real graph node without assuming a concrete LGraph implementation. */
function readGraphNode(
  graph: TraversableSubgraph,
  id: GraphId | null | undefined,
): ComfyNode | null {
  if (id == null) return null;
  if (typeof graph.getNodeById === 'function') {
    const value: unknown = graph.getNodeById.call(graph, id);
    if (isRecord(value)) return value as ComfyNode;
  }
  return getGraphNodes(graph).find((node) => String(comfyNodeId(node)) === String(id)) ?? null;
}

/** Identify a real Comfy subgraph host without depending on its concrete class. */
function isTraversableSubgraphNode(node: ComfyNode): node is TraversableSubgraphNode {
  return recheckedNativeSubgraphMatch(node, 'direct') && hasNativeNodeSubgraph(node);
}

/** Resolve a slot index from the link first and the exact slot object second. */
function readLinkSlot<T>(value: unknown, slots: T[] | undefined, slot: T | undefined): number {
  const index = Number(value);
  if (Number.isInteger(index) && index >= 0) return index;
  return slot && slots ? slots.indexOf(slot) : -1;
}

/** Read a stable input name even when a host node omits one. */
function readSlotName(slot: ComfyInput, index: number): string {
  for (const value of [slot.name, slot.label]) {
    if (typeof value === 'string' && value.trim()) return value.trim();
  }
  return `input.${String(index)}`;
}

/** Join the exact flattened execution path used by Comfy subgraphs. */
function joinExecutionPath(path: readonly GraphId[]): GraphId {
  return path.map(String).join(':');
}

/** Remove duplicate leaf targets created by fanout through nested boundaries. */
function dedupeInputTargets(targets: readonly ResolvedNativeInput[]): ResolvedNativeInput[] {
  const seen = new Set<string>();
  return targets.filter((target) => {
    const key = `${String(target.nodeId)}:${String(target.inputSlot)}:${target.inputName}`;
    if (seen.has(key)) return false;
    seen.add(key);
    return true;
  });
}
