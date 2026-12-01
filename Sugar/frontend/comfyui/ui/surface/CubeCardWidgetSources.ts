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
/** Resolve editable Cube-boundary controls without moving their value ownership. */
import { comfyNodeInputs } from '../graph/ComfyNodeSockets.js';
import {
  hasPresentInputWidgetName,
  comfyInputWidget,
  comfyInputWidgetName,
  optionalComfyInputWidgetName,
} from '../graph/ComfyInputWidget.js';
import {
  hasCurrentComfySocketLink,
  comfySocketLink,
  comfySocketLinks,
} from '../graph/ComfySocketLinks.js';
import {
  canonicalLinkOriginId,
  comfyLinkOriginSlot,
  hasNumericLinkOriginSlot,
} from '../graph/ComfyLinkEndpoints.js';
import { comfyNodeId } from '../graph/ComfyNodeIdentity.js';
import { nativeNodeSubgraph } from '../graph/ComfyNodeSubgraph.js';
import { readNativeGraphLink } from '../graph/GraphQuery.js';
import type { CubeNode } from '../cube/node/ComfyCubeNodeFactory.js';
import type { ComfyNode } from '../types/graph.js';
import type { NativeNodeWidgetSource } from './NativeNodeCardRenderer.js';

/** Present exposed editable controls without classifying their boundary link as consumption. */
export function presentCubeCardNode(
  node: ComfyNode,
  sources: readonly NativeNodeWidgetSource[],
): ComfyNode {
  if (!sources.length) return node;
  const exposed = new Set(sources.map((source) => source.targetName));
  return {
    ...node,
    inputs: (comfyNodeInputs(node) ?? []).filter(
      (input) => !exposed.has(comfyInputWidgetName(input) ?? ''),
    ),
  };
}

/** Forward exposed widgets into their internal node cards while retaining host identity. */
export function resolveCubeCardWidgetSources(
  cube: CubeNode,
  node: ComfyNode,
): NativeNodeWidgetSource[] {
  const sources: NativeNodeWidgetSource[] = [];
  for (const input of comfyNodeInputs(node) ?? []) {
    if (!hasCurrentComfySocketLink(input) || !hasPresentInputWidgetName(input)) continue;
    const link = readNativeGraphLink(nativeNodeSubgraph(cube), comfySocketLink(input));
    if (
      !link ||
      String(canonicalLinkOriginId(link)) !==
        String(comfyNodeId(nativeNodeSubgraph(cube).inputNode))
    )
      continue;
    if (!hasNumericLinkOriginSlot(link)) continue;
    const boundary = comfyNodeInputs(cube)?.[comfyLinkOriginSlot(link)];
    const name = optionalComfyInputWidgetName(boundary);
    if (
      !boundary ||
      !name ||
      comfySocketLink(boundary) != null ||
      (comfySocketLinks(boundary)?.length ?? 0) > 0
    )
      continue;
    sources.push({ node: cube, name, targetName: comfyInputWidget(input).name });
  }
  return sources;
}
