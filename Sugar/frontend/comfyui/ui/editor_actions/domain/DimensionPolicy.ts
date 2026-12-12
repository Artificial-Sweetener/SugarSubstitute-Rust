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
/** Own anchor-preserving integer dimension arithmetic. */
import type { DimensionSide } from './DimensionFields.js';
export interface DimensionShape {
  readonly short_edge: number;
  readonly long_edge: number;
}
/** Retain Substitute's landscape ratio order. */
export const LANDSCAPE_RATIOS = [
  [1, 1],
  [5, 4],
  [4, 3],
  [3, 2],
  [16, 9],
  [2, 1],
  [21, 9],
] as const;
/** Retain Substitute's portrait ratio order. */
export const PORTRAIT_RATIOS = [
  [1, 1],
  [4, 5],
  [3, 4],
  [2, 3],
  [9, 16],
  [1, 2],
  [9, 21],
] as const;

/** Match Python's ties-to-even rounding used by Substitute's dimension commands. */
export function roundDimension(value: number): number {
  const lower = Math.floor(value);
  return value - lower === 0.5 ? lower + Math.abs(lower % 2) : Math.round(value);
}

/** Calculate only the other edge; widget constraints remain with the native field owner. */
export function ratioDimension(
  anchor: number,
  side: DimensionSide,
  width: number,
  height: number,
): number | null {
  if (![anchor, width, height].every(Number.isFinite) || width <= 0 || height <= 0) return null;
  const result = roundDimension(
    side === 'width' ? (anchor * height) / width : (anchor * width) / height,
  );
  return Number.isSafeInteger(result) ? result : null;
}

/** Normalize positive integer dimensions into orientation-independent persisted edges. */
export function canonicalDimensions(width: number, height: number): DimensionShape | null {
  const edges = [roundDimension(width), roundDimension(height)];
  if (!edges.every((edge) => Number.isSafeInteger(edge) && edge > 0)) return null;
  return { short_edge: Math.min(...edges), long_edge: Math.max(...edges) };
}
