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
 * Own the SugarCubes layout orchestration layer in `frontend/comfyui/ui/layout/CubeContainmentService.js`.
 */

import { comfyNodePosition } from '../graph/ComfyNodePosition.js';
import { liveNodeIdText } from '../graph/ComfyNodeIdentity.js';
import { readNodeLayoutRect, type ComfyNodeLayoutRect } from '../graph/Bounds.js';
import {
  computeInnerBounds,
  expandBoundsToIncludeRect,
  writeCanonicalBounds,
} from '../graph/CubeBounds.js';
import { isCubeMarkerType } from '../graph/CubeMarkers.js';
import type { CubeGroupMetadataRecord } from '../graph/GroupMetadata.js';
import { CubeInstanceIndex } from './CubeInstanceIndex.js';
import { isRecord } from '../types/common.js';
import { isComfyCoordinateBuffer } from '../graph/VectorUtils.js';
import type { RectBounds } from '../types/common.js';
import type { ComfyGraph, ComfyGroup, ComfyNode } from '../types/graph.js';

export interface ContainmentInstance {
  instanceId: string;
  group: ComfyGroup | null;
  metadata: CubeGroupMetadataRecord | null;
  bounds: RectBounds | null;
  nodes: ComfyNode[];
  markers: ComfyNode[];
}

export interface ContainmentIndex {
  instances: ContainmentInstance[];
  instanceById?: Map<string, ContainmentInstance>;
  instanceByNodeId: Map<string, ContainmentInstance>;
  instanceByMarkerId: Map<string, ContainmentInstance>;
}

type IndexFactory = (graph: ComfyGraph | null | undefined) => ContainmentIndex;

interface ContainmentRequest {
  graph?: ComfyGraph | null;
  nodes?: readonly ComfyNode[] | null;
  index?: ContainmentIndex | null;
}

interface InstanceNodeBucket {
  instance: ContainmentInstance;
  nodes: ComfyNode[];
}

function clampAxis(value: number, min: number, max: number): number {
  const low = Math.min(min, max);
  const high = Math.max(min, max);
  return Math.min(Math.max(value, low), high);
}

function rectOutsideBounds(rect: RectBounds, bounds: RectBounds): boolean {
  const rectRight = rect.x + rect.w;
  const rectBottom = rect.y + rect.h;
  const boundsRight = bounds.x + bounds.w;
  const boundsBottom = bounds.y + bounds.h;
  return (
    rect.x < bounds.x || rect.y < bounds.y || rectRight > boundsRight || rectBottom > boundsBottom
  );
}

function updateNodePosition(
  node: ComfyNode,
  x: number,
  y: number,
  rect: ComfyNodeLayoutRect,
): boolean {
  const pos = node == null ? undefined : comfyNodePosition(node);
  // Comfy lends a node's position as a guarded view of its own buffer; it writes by index.
  if (!isComfyCoordinateBuffer(pos) || pos.length < 2) {
    return false;
  }
  const nextX = Number(x);
  const nextY = Number(y);
  if (!Number.isFinite(nextX) || !Number.isFinite(nextY)) {
    return false;
  }
  const anchorX = Number(rect?.anchorX);
  const anchorY = Number(rect?.anchorY);
  const offsetX = Number.isFinite(anchorX) ? anchorX : 0;
  const offsetY = Number.isFinite(anchorY) ? anchorY : 0;
  const writable = pos as Record<number, number>;
  writable[0] = nextX + offsetX;
  writable[1] = nextY + offsetY;
  return true;
}

function resolveIndexedInstanceBounds(instance: ContainmentInstance): RectBounds | null {
  const metadataBounds = instance.metadata?.bounds;
  return isRectBounds(metadataBounds) ? metadataBounds : instance.bounds;
}

function areBoundsEqual(a: RectBounds | null, b: RectBounds | null): boolean {
  if (!a || !b) {
    return false;
  }
  return a.x === b.x && a.y === b.y && a.w === b.w && a.h === b.h;
}

/**
 * Coordinate cube containment service behavior for the SugarCubes UI.
 */
export class CubeContainmentService {
  private readonly indexFactory: IndexFactory | null;

  constructor({ indexFactory }: { indexFactory?: IndexFactory | null } = {}) {
    this.indexFactory = indexFactory ?? null;
  }

  buildIndex(graph: ComfyGraph | null | undefined): ContainmentIndex {
    if (this.indexFactory) {
      return this.indexFactory(graph);
    }
    return new CubeInstanceIndex(graph === undefined ? {} : { graph });
  }

  enforceForNodes({ graph, nodes, index }: ContainmentRequest = {}): {
    clamped: number;
    expanded: number;
    instances: Set<string>;
  } {
    const movedNodes = Array.isArray(nodes) ? nodes.filter(Boolean) : [];
    if (!movedNodes.length) {
      return { clamped: 0, expanded: 0, instances: new Set() };
    }
    const indexRef = index || this.buildIndex(graph);
    const instanceGroups = new Map<string, InstanceNodeBucket>();

    for (const node of movedNodes) {
      const nodeId = liveNodeIdText(node);
      if (!nodeId) {
        continue;
      }
      const instance = isCubeMarkerType(node)
        ? indexRef?.instanceByMarkerId?.get?.(nodeId)
        : indexRef?.instanceByNodeId?.get?.(nodeId);
      if (!instance) {
        continue;
      }
      const bucket = instanceGroups.get(instance.instanceId) || { instance, nodes: [] };
      bucket.nodes.push(node);
      instanceGroups.set(instance.instanceId, bucket);
    }

    let clamped = 0;
    let expanded = 0;
    const touched = new Set<string>();

    for (const entry of instanceGroups.values()) {
      const instance = entry.instance;
      const bounds = resolveIndexedInstanceBounds(instance);
      if (!bounds) {
        continue;
      }
      const inner = computeInnerBounds(bounds);
      if (!inner) {
        continue;
      }

      let nextBounds = bounds;
      let didExpand = false;

      for (const node of entry.nodes) {
        const rect = readNodeLayoutRect(node);
        if (!rect) {
          continue;
        }
        if (isCubeMarkerType(node)) {
          if (rectOutsideBounds(rect, inner)) {
            const updated = expandBoundsToIncludeRect(nextBounds, rect, 2);
            if (updated && !areBoundsEqual(updated, nextBounds)) {
              nextBounds = updated;
              didExpand = true;
            }
          }
          continue;
        }

        const maxX = inner.x + inner.w - rect.w;
        const maxY = inner.y + inner.h - rect.h;
        const clampedX = clampAxis(rect.x, inner.x, maxX);
        const clampedY = clampAxis(rect.y, inner.y, maxY);
        if (clampedX !== rect.x || clampedY !== rect.y) {
          if (updateNodePosition(node, clampedX, clampedY, rect)) {
            clamped += 1;
          }
        }
      }

      if (didExpand) {
        writeCanonicalBounds({
          group: instance.group,
          metadata: instance.metadata,
          bounds: nextBounds,
        });
        instance.bounds = { ...nextBounds };
        expanded += 1;
      }
      touched.add(instance.instanceId);
    }

    return { clamped, expanded, instances: touched };
  }
}

function isRectBounds(value: unknown): value is RectBounds {
  if (!isRecord(value)) {
    return false;
  }
  return [value.x, value.y, value.w, value.h].every((entry) => Number.isFinite(Number(entry)));
}
