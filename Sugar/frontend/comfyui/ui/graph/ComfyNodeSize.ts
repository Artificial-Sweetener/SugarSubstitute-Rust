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
/** Own Comfy's size vectors, the setter's argument identity, and native resize notification order. */
import type { ComfyNode, NumericVector } from '../types/graph.js';
import type { Vec2 } from '../types/common.js';
import { writeComfyVector } from './VectorUtils.js';

/** Borrow the current size, including an absent vector on an incompletely constructed host node. */
export function comfyNodeSize<Vector>(node: { size: Vector }): Vector;
/** Return undefined for a native node that has not acquired its vector yet. */
export function comfyNodeSize<Vector>(node: { size?: Vector }): Vector | undefined;
/** Consult the current host getter for each observation. */
export function comfyNodeSize(node: { size?: unknown }): unknown {
  return node.size;
}

/** Read the renderer's measured size independently of the authored native dimensions. */
export function comfyNodeRenderingSize(node: ComfyNode): unknown {
  return node.renderingSize;
}

/** Give the native setter its own copy, then enforce the frame on the live vector it installed. */
export function setComfyCubeFrameSize(node: ComfyNode & { size: NumericVector }, size: Vec2): void {
  requestCopiedSize(node, size);
  writeComfyVector(node.size, size);
}

/** Notify the native widget layout after the renderer has committed both dimensions. */
export function resizeComfyCubeFrame(node: ComfyNode & { size: NumericVector }, size: Vec2): void {
  setComfyCubeFrameSize(node, size);
  node.onResize?.([...size]);
}

/** Enforce a measured minimum, resolving the live vector separately for each coordinate. */
export function expandComfyCubeFrame(node: ComfyNode & { size: NumericVector }, size: Vec2): void {
  requestCopiedSize(node, size);
  commitLiveSize(node, size);
  node.onResize?.([...size]);
}

/** Preserve the configured size and the native setter's ability to mutate that exact tuple. */
export function configureComfyNodeSize(
  node: ComfyNode & { size: NumericVector },
  size: Vec2,
): void {
  node.setSize?.(size);
  commitLiveSize(node, size);
}

/** Restore the borrowed drawing size before Comfy arranges its native slots again. */
export function restoreComfyPresentationSize(node: ComfyNode, original: Vec2 | null): void {
  if (original !== null && node.size) {
    node.size[0] = original[0];
    node.size[1] = original[1];
  }
}

/** Resolve the required native setter before constructing a size derived from the current node. */
export function setRequiredComfyNodeSize(
  node: { setSize(size: number[]): void },
  size: () => Vec2,
): void {
  node.setSize(size());
}

/** Apply one temporary body size so Comfy lays out the exact face card. */
export function applyComfyPresentationSize(
  node: ComfyNode,
  presentationWidth: number | undefined,
  presentationHeight: number | undefined,
): [number, number] | null {
  const width = Number(presentationWidth);
  const height = Number(presentationHeight);
  if (!node.size) return null;
  const hasWidth = Number.isFinite(width) && width > 0;
  const hasHeight = Number.isFinite(height) && height > 0;
  if (!hasWidth && !hasHeight) return null;
  const originalSize: [number, number] = [Number(node.size[0]), Number(node.size[1])];
  if (hasWidth) node.size[0] = width;
  if (hasHeight) node.size[1] = height;
  return originalSize;
}

/** Write one negotiated size through the host API while preserving vector identity. */
export function writeComfyNodeSize(node: ComfyNode, target: Vec2): void {
  if (typeof node.setSize === 'function') {
    node.setSize(target);
  } else if (Array.isArray(node.size)) {
    node.size[0] = target[0];
    node.size[1] = target[1];
    node.onResize?.(target);
  } else {
    node.size = target;
    node.onResize?.(target);
  }
}

/** Give each native setter call its own tuple only when the host has a setter. */
function requestCopiedSize(node: ComfyNode, size: Vec2): void {
  node.setSize?.([...size]);
}

/** Re-read the live vector after the first dimension in case its setter swapped storage. */
function commitLiveSize(node: ComfyNode & { size: NumericVector }, size: Vec2): void {
  node.size[0] = size[0];
  node.size[1] = size[1];
}

/** Check the inherited native size method before registering an override-node constructor. */
export function hasComfyNodeSizeSetter(prototype: Record<string, unknown>): boolean {
  return typeof prototype.setSize === 'function';
}
