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
/** Own native position reads, vector identity and host-specific move notifications. */
import type { ComfyNode, NumericVector } from '../types/graph.js';
import type { Vec2 } from '../types/common.js';
import { coordinateOrZero } from './VectorUtils.js';

/** Borrow the current position, retaining a native tuple or typed vector and its identity. */
export function comfyNodePosition<Vector>(node: { pos: Vector }): Vector;
/** Return undefined for a native node that has not acquired its vector yet. */
export function comfyNodePosition<Vector>(node: { pos?: Vector }): Vector | undefined;
/** Consult the current host getter for each observation. */
export function comfyNodePosition(node: { pos?: unknown }): unknown {
  return node.pos;
}

/** Coerce one coordinate for layouts that use the origin when position is absent or non-finite. */
export function comfyNodeCoordinateOrZero(node: ComfyNode, axis: 0 | 1): number {
  return coordinateOrZero(comfyNodePosition(node)?.[axis]);
}

/** Use the native setter for geometry notification and retain the existing coordinate vector. */
export function writeNativeCubePosition(
  node: ComfyNode,
  position: readonly [number, number],
): void {
  node.setPos?.(position[0], position[1]);
  restoreNativeCubePosition(node, position);
}

/** Restore coordinates without invoking a setter that has already failed. */
export function restoreNativeCubePosition(
  node: ComfyNode,
  position: readonly [number, number],
): void {
  if (!node.pos) throw new TypeError('Cube reorder target has no native position.');
  node.pos[0] = position[0];
  node.pos[1] = position[1];
}

/** Replace the native position for newly created override nodes. */
export function assignComfyNodePosition(node: ComfyNode, position: Vec2): void {
  node.pos = position;
}

/** Notify the Vue layout store of a moved resize origin, falling back to a replacement tuple. */
export function setComfyResizeOrigin(node: ComfyNode, position: Vec2): void {
  if (node.setPos) {
    node.setPos(position[0], position[1]);
    return;
  }
  node.pos = [...position];
}

/** Preserve a native array during authored layout and use the host setter for other vector forms. */
export function writeComfyPresentationOrigin(node: ComfyNode, target: Vec2): void {
  if (Array.isArray(node.pos)) {
    node.pos[0] = target[0];
    node.pos[1] = target[1];
  } else {
    node.pos = target;
  }
}

/** Add a relative move through the currently attached coordinate vector. */
export function translateComfyNode(node: ComfyNode | null | undefined, delta: Vec2): void {
  if (!node || !node.pos || typeof node.pos[0] === 'undefined') {
    return;
  }
  node.pos[0] = coordinateOrZero(node.pos[0]) + delta[0];
  node.pos[1] = coordinateOrZero(node.pos[1]) + delta[1];
}

/** Place a freshly decoded graph node relative to the Cube's authored origin. */
export function placeComfyNodeAtOffset(
  node: ComfyNode & { pos: NumericVector },
  point: Vec2,
  origin: Vec2,
): void {
  node.pos[0] = point[0] - origin[0];
  node.pos[1] = point[1] - origin[1];
}
