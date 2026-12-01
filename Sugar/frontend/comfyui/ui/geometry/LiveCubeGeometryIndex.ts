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
/** Index live managed cube geometry without interpreting renderer policy. */

import {
  comfyNodeProperties,
  establishedComfyNodeProperties,
  rereadComfyNodeText,
} from '../graph/ComfyNodeProperties.js';
import { liveGeometryGroupMetadata } from '../graph/GroupMetadata.js';
import { comfyNodeId } from '../graph/ComfyNodeIdentity.js';
import { getGraphGroups, getGraphNodes } from '../graph/GraphQuery.js';
import { isRecord } from '../types/common.js';
import type { ComfyGraph, ComfyGroup, ComfyNode } from '../types/graph.js';
import {
  AUTHORED_LAYOUT_KEY,
  readAuthoredLayoutBaseline,
  type AuthoredLayoutBaseline,
} from './AuthoredLayoutBaseline.js';

export interface LiveGeometryInstance {
  baseline: AuthoredLayoutBaseline;
  group: ComfyGroup;
  metadata: Record<string, unknown>;
  nodes: Map<string, ComfyNode>;
}

/** Resolve the geometry identity across the host's separate record check, field check and live read. */
export function readGeometryNodeSymbol(node: ComfyNode): string {
  return isRecord(comfyNodeProperties(node)) &&
    typeof establishedComfyNodeProperties(node).sugarcubes_symbol === 'string'
    ? rereadComfyNodeText(node, 'sugarcubes_symbol').trim()
    : '';
}

/** Resolve managed groups, authored baselines, and their live nodes from one graph. */
export function collectLiveGeometryInstances(graph: ComfyGraph): LiveGeometryInstance[] {
  const graphNodes = getGraphNodes(graph);
  const groups = getGraphGroups(graph);
  const result: LiveGeometryInstance[] = [];
  for (const group of groups) {
    const metadata = liveGeometryGroupMetadata(group);
    const baseline = readAuthoredLayoutBaseline(metadata?.[AUTHORED_LAYOUT_KEY]);
    if (!metadata || !baseline) continue;
    const memberIds = readMemberIds(metadata);
    const nodes = new Map<string, ComfyNode>();
    for (const node of graphNodes) {
      if (memberIds.size && !memberIds.has(String(comfyNodeId(node)))) continue;
      const identity = readGeometryNodeSymbol(node);
      if (identity && baseline.entries[identity]) nodes.set(identity, node);
    }
    if (nodes.size) result.push({ baseline, group, metadata, nodes });
  }
  return result;
}

function readMemberIds(metadata: Record<string, unknown>): Set<string> {
  const ids = new Set<string>();
  if (Array.isArray(metadata.nodes)) {
    for (const value of metadata.nodes) ids.add(String(value));
  }
  if (isRecord(metadata.markers)) {
    for (const values of [metadata.markers.inputs, metadata.markers.outputs]) {
      if (Array.isArray(values)) for (const value of values) ids.add(String(value));
    }
  }
  return ids;
}
