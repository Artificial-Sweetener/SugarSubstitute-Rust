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
/** Detect semantic prompt editors and assign their shared Cube-face layout policy. */

import { comfyWidgetElement } from '../graph/ComfyWidgetPresentation.js';
import { comfyNodeTitle } from '../graph/ComfyNodeTitle.js';
import { comfyWidgetType } from '../graph/ComfyWidgetType.js';
import { comfyWidgetOptions } from '../graph/ComfyWidgetOptions.js';
import { comfySocketType } from '../graph/ComfySocketType.js';
import { comfyPromptRoleInputText } from '../graph/ComfySocketName.js';
import { comfyNodeGraph } from '../graph/ComfyNodeGraph.js';
import { comfyNodeInputs, comfyNodeOutputs } from '../graph/ComfyNodeSockets.js';
import { allComfySocketLinkIds } from '../graph/ComfySocketLinks.js';
import { comfyNodeType, comfyNodeClassType } from '../graph/ComfyNodeType.js';
import { comfyWidgetName } from '../graph/ComfyNodeWidgets.js';
import { comfyLinkTargetId, comfyLinkTargetSlot } from '../graph/ComfyLinkEndpoints.js';
import { comfyNodeIdText } from '../graph/ComfyNodeIdentity.js';
import { resolveGraphLink, preferredGraphNodes } from '../graph/GraphQuery.js';
import type { ComfyGraph, ComfyLink, ComfyNode, ComfyWidget } from '../types/graph.js';
import { cubeFaceVisibleWidgets } from './CubeFaceWidgetPolicy.js';

/** Reserve two masonry columns for the one semantic prompt card in a responsive row. */
export const CUBE_FACE_PROMPT_CARD_COLUMN_SPAN = 2;

type PromptRole = 'positive' | 'negative';

/** Share prompt-role inference with presentation without duplicating authored/topology rules. */
export function cubeFacePromptRole(node: ComfyNode): PromptRole | null {
  const widget = findCubeFacePromptWidget(node);
  return widget ? promptRoleFor(node, widget) : null;
}

/** Return the width policy for one card without making renderers infer semantics independently. */
export function cubeFaceCardColumnSpan(node: ComfyNode): number {
  return findCubeFacePromptWidget(node) ? CUBE_FACE_PROMPT_CARD_COLUMN_SPAN : 1;
}

/** Rank semantic prompt cards ahead of ordinary cards without changing their order within a role. */
export function cubeFaceCardMasonryPriority(node: ComfyNode): number {
  const widget = findCubeFacePromptWidget(node);
  if (!widget) return 2;
  const role = promptRoleFor(node, widget);
  return role === 'positive' ? 0 : role === 'negative' ? 1 : 2;
}

/** Find the one unambiguous editable multiline widget that represents a prompt. */
export function findCubeFacePromptWidget(node: ComfyNode): ComfyWidget | null {
  const candidates = cubeFaceVisibleWidgets(node).filter(isEditableMultilineWidget);
  if (candidates.length === 0) return null;
  const matching = candidates.filter((widget) => hasPromptEvidence(node, widget));
  return matching.length === 1 ? (matching[0] ?? null) : null;
}

/** Keep prompt detection conservative while honoring authored labels and CONDITIONING flow. */
function hasPromptEvidence(node: ComfyNode, widget: ComfyWidget): boolean {
  return promptRoleFor(node, widget) !== null || hasPromptToken(node, widget);
}

/** Resolve a semantic prompt role from authored labels before following graph conditioning flow. */
function promptRoleFor(node: ComfyNode, widget: ComfyWidget): PromptRole | null {
  const evidence = tokens(
    `${comfyNodeTitle(node) ?? ''} ${comfyNodeType(node) ?? ''} ${comfyNodeClassType(node) ?? ''} ${comfyWidgetName(widget)}`,
  );
  return roleFromTokens(evidence) ?? resolveDownstreamPromptRole(node);
}

/** Return whether a card's authored labels identify it as a generic prompt editor. */
function hasPromptToken(node: ComfyNode, widget: ComfyWidget): boolean {
  return tokens(
    `${comfyNodeTitle(node) ?? ''} ${comfyNodeType(node) ?? ''} ${comfyNodeClassType(node) ?? ''} ${comfyWidgetName(widget)}`,
  ).has('prompt');
}

/** Recognize the two multiline widget forms Comfy exposes at this renderer boundary. */
function isEditableMultilineWidget(widget: ComfyWidget): boolean {
  if (comfyWidgetOptions(widget)?.multiline === true || comfyWidgetType(widget) === 'customtext')
    return true;
  const element = comfyWidgetElement(widget);
  return typeof HTMLTextAreaElement !== 'undefined' && element instanceof HTMLTextAreaElement;
}

/** Normalize prompt-relevant authored labels without coupling to host localization. */
function tokens(value: string): ReadonlySet<string> {
  return new Set(value.toLowerCase().match(/[a-z0-9]+/g) ?? []);
}

/** Return a role only when exactly one authored role is present. */
function roleFromTokens(values: ReadonlySet<string>): PromptRole | null {
  if (values.has('positive') === values.has('negative')) return null;
  return values.has('positive') ? 'positive' : 'negative';
}

/** Trace CONDITIONING flow to a sampler's named positive or negative input. */
function resolveDownstreamPromptRole(node: ComfyNode): PromptRole | null {
  const graph = comfyNodeGraph(node);
  if (!graph || !hasConditioningOutput(node)) return null;
  const nodes = graphNodes(graph);
  const visited = new Set<ComfyNode>();
  const queue: ComfyNode[] = [node];
  let discovered: PromptRole | null = null;

  while (queue.length > 0) {
    const current = queue.shift();
    if (!current || visited.has(current)) continue;
    visited.add(current);
    for (const link of outgoingLinks(graph, current)) {
      const target = nodes.get(String(comfyLinkTargetId(link)));
      if (!target) continue;
      const input = comfyNodeInputs(target)?.[numericSlot(comfyLinkTargetSlot(link))];
      const role = input ? roleForInput(comfyPromptRoleInputText(input)) : null;
      if (role) {
        if (discovered && discovered !== role) return null;
        discovered = role;
        continue;
      }
      if (hasConditioningOutput(target)) queue.push(target);
    }
  }
  return discovered;
}

/** Build a stable id lookup for the active Cube subgraph. */
function graphNodes(graph: ComfyGraph): Map<string, ComfyNode> {
  return new Map((preferredGraphNodes(graph) ?? []).map((node) => [comfyNodeIdText(node), node]));
}

/** Yield graph links originating at one node regardless of Comfy's link collection shape. */
function outgoingLinks(graph: ComfyGraph, node: ComfyNode): ComfyLink[] {
  const ids = (comfyNodeOutputs(node) ?? []).flatMap(allComfySocketLinkIds);
  return ids
    .map((id) => resolveGraphLink(graph, id))
    .filter((link): link is ComfyLink => link !== null);
}

/** Restrict topology inference to nodes that can continue CONDITIONING flow. */
function hasConditioningOutput(node: ComfyNode): boolean {
  return (comfyNodeOutputs(node) ?? []).some(
    (output) => String(comfySocketType(output) ?? '').toUpperCase() === 'CONDITIONING',
  );
}

/** Read one valid host slot index. */
function numericSlot(value: unknown): number {
  return typeof value === 'number' && Number.isInteger(value) && value >= 0 ? value : 0;
}

/** Match the exact semantic input names SugarSubstitute uses for prompt roles. */
function roleForInput(value: string): PromptRole | null {
  const normalized = value.trim().toLowerCase();
  return normalized === 'positive' ? 'positive' : normalized === 'negative' ? 'negative' : null;
}
