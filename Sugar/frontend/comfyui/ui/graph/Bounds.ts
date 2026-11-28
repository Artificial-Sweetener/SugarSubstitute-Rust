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

import type { Bounds, RectBounds, Vec2 } from '../types/common.js';
import type { ComfyGroup } from '../types/graph.js';
import { coordinateOrZero } from './VectorUtils.js';
import { isRecord } from '../types/common.js';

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
  const pos = node?.pos;
  const size = node?.size;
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
  if (isNumericSequence(pos, 2) && isNumericSequence(size, 2)) {
    return [pos[0] ?? 0, pos[1] ?? 0, size[0] ?? 0, size[1] ?? 0];
  }
  const bounding = group._bounding;
  if (isNumericSequence(bounding, 4)) {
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
  return (
    (Array.isArray(value) || ArrayBuffer.isView(value)) &&
    'length' in value &&
    Number(value.length) >= length
  );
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
  if (isRecord(node) && isNumericSequence(node.pos, 2) && isNumericSequence(node.size, 2)) {
    return [
      (node.pos[0] ?? 0) + (node.size[0] ?? 0) / 2,
      (node.pos[1] ?? 0) + (node.size[1] ?? 0) / 2,
    ];
  }
  const bounds = readNodeBounds(node);
  if (!bounds) return null;
  return [bounds[0] + bounds[2] / 2, bounds[1] + bounds[3] / 2];
}
