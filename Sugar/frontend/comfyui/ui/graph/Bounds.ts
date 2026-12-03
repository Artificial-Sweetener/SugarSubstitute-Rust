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
 * Own the SugarCubes graph integration layer in `frontend/comfyui/ui/graph/Bounds.js`.
 */

import { checkedComfyNodeCollapsed } from './ComfyNodeFlags.js';
import { comfyNodeSize } from './ComfyNodeSize.js';
import { comfyNodePosition } from './ComfyNodePosition.js';
import type { Bounds, RectBounds, Vec2 } from '../types/common.js';
import type { ComfyGroup, ComfyNode } from '../types/graph.js';
import { coordinateOrZero } from './VectorUtils.js';
import { isRecord } from '../types/common.js';
import { isComfyCoordinateBuffer } from './VectorUtils.js';

/** The visible layout rectangle and its offset from the position serialized by LiteGraph. */
export interface ComfyNodeLayoutRect extends RectBounds {
  anchorX: number;
  anchorY: number;
}

function readLiteGraphNumber(
  name: 'NODE_COLLAPSED_WIDTH' | 'NODE_TITLE_HEIGHT',
  fallback: number,
): number {
  const liteGraph = typeof LiteGraph !== 'undefined' ? LiteGraph : null;
  const value = Number(liteGraph?.[name]);
  return Number.isFinite(value) ? value : fallback;
}

/** Accept native array and typed-array coordinates that contain the requested entries. */
export function isNodeLayoutVector(
  value: unknown,
  minimumLength: number,
): value is { readonly length: number; [index: number]: number } {
  return (
    (Array.isArray(value) || ArrayBuffer.isView(value)) &&
    Number((value as { length?: unknown }).length) >= minimumLength
  );
}

/** Resolve live layout and the position anchor used when moving a collapsed graph node. */
export function readNodeLayoutRect(node: ComfyNode | null | undefined): ComfyNodeLayoutRect | null {
  const pos = node == null ? undefined : comfyNodePosition(node);
  const size = node == null ? undefined : comfyNodeSize(node);
  const posReadable = isNodeLayoutVector(pos, 2);
  const sizeReadable = isNodeLayoutVector(size, 2);
  if (node != null && checkedComfyNodeCollapsed(node)) {
    if (posReadable) {
      const x = Number(pos[0]);
      const yPos = Number(pos[1]);
      if (Number.isFinite(x) && Number.isFinite(yPos)) {
        const bounds = readNodeBounds(node);
        const measuredW = Number(bounds?.[2]);
        const measuredH = Number(bounds?.[3]);
        const collapsedW = Number(node?._collapsed_width);
        const sizeW = Number(size?.[0]);
        const width = Number.isFinite(measuredW)
          ? measuredW
          : Number.isFinite(collapsedW)
            ? collapsedW
            : Number.isFinite(sizeW)
              ? sizeW
              : readLiteGraphNumber('NODE_COLLAPSED_WIDTH', 80);
        const height = Number.isFinite(measuredH)
          ? measuredH
          : readLiteGraphNumber('NODE_TITLE_HEIGHT', 30);
        const anchorY = readLiteGraphNumber('NODE_TITLE_HEIGHT', 30);
        return {
          x,
          y: yPos - anchorY,
          w: width,
          h: height,
          anchorX: 0,
          anchorY,
        };
      }
    }
  }
  if (posReadable && sizeReadable) {
    const x = Number(pos[0]);
    const y = Number(pos[1]);
    const w = Number(size[0]);
    const h = Number(size[1]);
    if (Number.isFinite(x) && Number.isFinite(y) && Number.isFinite(w) && Number.isFinite(h)) {
      return { x, y, w, h, anchorX: 0, anchorY: 0 };
    }
  }
  // Comfy lends this node's position or size as a guarded view, so the node is measured by the
  // host's own bounding box. The host recomputes that box once per frame; a node moved since
  // then is measured afresh here, and the box's corner is kept apart from the position it was
  // measured from, so moving the box moves the node by the same amount. A collapsed node keeps
  // the box the host last drew it with: its collapsed width is only known to a draw.
  if (
    isRecord(node) &&
    typeof node.updateArea === 'function' &&
    !checkedComfyNodeCollapsed(node as ComfyNode)
  ) {
    try {
      Reflect.apply(node.updateArea, node, []);
    } catch (_error) {
      // A host that cannot measure now keeps the box of its last frame.
    }
  }
  const bounds = readNodeBounds(node);
  if (!bounds) {
    return null;
  }
  const [x, y, w, h] = bounds;
  const liveX = isComfyCoordinateBuffer(pos) && pos.length >= 2 ? Number(pos[0]) : Number.NaN;
  const liveY = isComfyCoordinateBuffer(pos) && pos.length >= 2 ? Number(pos[1]) : Number.NaN;
  return {
    x,
    y,
    w,
    h,
    anchorX: Number.isFinite(liveX) ? liveX - x : 0,
    anchorY: Number.isFinite(liveY) ? liveY - y : 0,
  };
}

function isNumericSequence(value: unknown, minimumLength: number): value is ArrayLike<number> {
  if (Array.isArray(value)) {
    return value.length >= minimumLength && value.every((entry) => typeof entry === 'number');
  }
  return (
    ArrayBuffer.isView(value) &&
    'length' in value &&
    typeof value.length === 'number' &&
    value.length >= minimumLength
  );
}

/**
 * Read node bounds.
 */
export function readNodeBounds(node: unknown): Bounds | null {
  if (!isRecord(node)) return null;
  if (typeof node.getBounding === 'function') {
    try {
      const bounds = node.getBounding();
      if (isNumericSequence(bounds, 4)) {
        return [bounds[0] ?? 0, bounds[1] ?? 0, bounds[2] ?? 0, bounds[3] ?? 0];
      }
    } catch (_error) {
      return null;
    }
  }
  const pos = comfyNodePosition(node);
  const size = comfyNodeSize(node);
  const posReadable = isNumericSequence(pos, 2);
  const sizeReadable = isNumericSequence(size, 2);
  if (posReadable && sizeReadable) {
    return [pos[0] ?? 0, pos[1] ?? 0, size[0] ?? 0, size[1] ?? 0];
  }
  return null;
}

/**
 * Read group bounds.
 */
export function readGroupBounds(group: unknown): Bounds | null {
  if (!isRecord(group)) return null;
  const pos = group.pos;
  const size = group.size;
  if (isGroupCoordinates(pos, 2) && isGroupCoordinates(size, 2)) {
    return [pos[0] ?? 0, pos[1] ?? 0, size[0] ?? 0, size[1] ?? 0];
  }
  const bounding = group._bounding;
  if (isGroupCoordinates(bounding, 4)) {
    return [bounding[0] ?? 0, bounding[1] ?? 0, bounding[2] ?? 0, bounding[3] ?? 0];
  }
  return null;
}

/** Return the live position without consulting group size or normalizing its storage. */
export function nativeGroupPosition(group: ComfyGroup | null | undefined): ComfyGroup['pos'] {
  return group?.pos;
}

/** Return the live size without reading the group's position or its private bounds. */
export function nativeGroupSize(group: ComfyGroup | null | undefined): ComfyGroup['size'] {
  return group?.size;
}

/** Renderer projection assigns both public vectors even when the solved rect is unchanged. */
export function replaceGroupCoordinates(
  group: ComfyGroup,
  target: Pick<RectBounds, 'x' | 'y' | 'w' | 'h'>,
): void {
  group.pos = [target.x, target.y];
  group.size = [target.w, target.h];
}

/** Translate a mounted group in place, preserving its vectors and native setter behavior. */
export function translateGroupPosition(group: ComfyGroup | null | undefined, delta: Vec2): void {
  if (!group || !group.pos) {
    return;
  }
  group.pos[0] = coordinateOrZero(group.pos[0]) + delta[0];
  group.pos[1] = coordinateOrZero(group.pos[1]) + delta[1];
}

/** A mounted group may retain ordinary or typed coordinate buffers across redraws. */
function hasWritableCoordinates(value: unknown, length: number): value is Record<number, number> {
  return isComfyCoordinateBuffer(value) && Number(value.length) >= length;
}

/**
 * Accept a group's geometry in every form Comfy lends it, including the guarded views of 1.57.
 * Node geometry keeps its own stricter check: a node whose position is not a plain buffer is
 * measured through its bounding box instead.
 */
function isGroupCoordinates(value: unknown, minimumLength: number): value is ArrayLike<number> {
  return isComfyCoordinateBuffer(value) && value.length >= minimumLength;
}

/** Apply canonical geometry while retaining Comfy's writable native coordinate buffers. */
export function writeGroupBounds(group: ComfyGroup, payload: RectBounds): void {
  if (hasWritableCoordinates(group.pos, 2)) {
    group.pos[0] = payload.x;
    group.pos[1] = payload.y;
  } else {
    group.pos = [payload.x, payload.y];
  }
  if (hasWritableCoordinates(group.size, 2)) {
    group.size[0] = payload.w;
    group.size[1] = payload.h;
  } else {
    group.size = [payload.w, payload.h];
  }
  if (hasWritableCoordinates(group._bounding, 4)) {
    group._bounding[0] = payload.x;
    group._bounding[1] = payload.y;
    group._bounding[2] = payload.w;
    group._bounding[3] = payload.h;
  }
}

/**
 * Return whether point in bounds.
 */
export function isPointInBounds(
  point: Vec2 | null | undefined,
  bounds: Bounds | null | undefined,
): boolean {
  if (!point || !bounds) return false;
  const [x, y] = point;
  const [bx, by, bw, bh] = bounds;
  return x >= bx && x <= bx + bw && y >= by && y <= by + bh;
}

/**
 * Get node center.
 */
export function getNodeCenter(node: unknown): Vec2 | null {
  if (hasCenterVectors(node)) {
    return [
      (comfyNodePosition(node)[0] ?? 0) + (comfyNodeSize(node)[0] ?? 0) / 2,
      (comfyNodePosition(node)[1] ?? 0) + (comfyNodeSize(node)[1] ?? 0) / 2,
    ];
  }
  const bounds = readNodeBounds(node);
  if (!bounds) return null;
  return [bounds[0] + bounds[2] / 2, bounds[1] + bounds[3] / 2];
}

/** Validate each live field once before reading both coordinates from the current native vectors. */
function hasCenterVectors(
  node: unknown,
): node is { pos: ArrayLike<number>; size: ArrayLike<number> } {
  return (
    isRecord(node) &&
    isNumericSequence(comfyNodePosition(node), 2) &&
    isNumericSequence(comfyNodeSize(node), 2)
  );
}
