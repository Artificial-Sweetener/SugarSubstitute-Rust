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
 * Own the SugarCubes graph integration layer in `frontend/comfyui/ui/graph/VectorUtils.js`.
 */

import type { NumericVector } from '../types/graph.js';
import type { Vec2 } from '../types/common.js';

/** Coerce an individual layout coordinate, using the origin for non-finite values. */
export function coordinateOrZero(value: unknown): number {
  const number = Number(value);
  return Number.isFinite(number) ? number : 0;
}

/**
 * Read vector2.
 */
export function readVector2(vec: unknown, fallbackX = 0, fallbackY = 0): Vec2 {
  if (!isNumericVector(vec) || vec.length < 2) {
    return [fallbackX, fallbackY];
  }
  const x = Number(vec[0]);
  const y = Number(vec[1]);
  return [Number.isFinite(x) ? x : fallbackX, Number.isFinite(y) ? y : fallbackY];
}

/**
 * Coerce vec2.
 */
export function coerceVec2(value: unknown): Vec2 | null {
  if (!isNumericVector(value) || value.length < 2) {
    return null;
  }
  const x = Number(value[0]);
  const y = Number(value[1]);
  if (!Number.isFinite(x) || !Number.isFinite(y)) {
    return null;
  }
  return [x, y];
}

/**
 * Recognize a coordinate buffer Comfy lends out: an array, a typed array, or a guarded view of one.
 *
 * Comfy 1.57 lends a group's position, size and bounds as guarded views of its typed arrays. Such a
 * view is neither an array nor a buffer view, and still reads and writes by index like one.
 */
export function isComfyCoordinateBuffer(value: unknown): value is ArrayLike<number> {
  return (
    Array.isArray(value) ||
    ArrayBuffer.isView(value) ||
    value instanceof Float32Array ||
    value instanceof Float64Array
  );
}

/** Recognize every vector representation declared by the Comfy host boundary. */
function isNumericVector(value: unknown): value is number[] | Float32Array | Float64Array {
  return Array.isArray(value) || value instanceof Float32Array || value instanceof Float64Array;
}

/** Write both coordinates into the same borrowed native vector. */
export function writeComfyVector(target: NumericVector, value: readonly [number, number]): void {
  target[0] = value[0];
  target[1] = value[1];
}
