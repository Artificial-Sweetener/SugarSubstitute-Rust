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
/** Read and write LiteGraph execution modes on live Comfy nodes. */
import type { ComfyNode } from '../types/graph.js';

/** LiteGraph's numeric execution modes. */
export const comfyExecutionMode = Object.freeze({ always: 0, never: 2, bypass: 4 });

/** Preserve the original slot, including an absent or malformed value needed for rollback. */
export function comfyNodeMode(node: ComfyNode): unknown {
  return node.mode;
}

/** Use the host setter without normalizing a caller's authored or captured value. */
export function setComfyNodeMode(node: ComfyNode, value: unknown): void {
  node.mode = value;
}

/** Whether the node currently passes its inputs through without running. */
export function isComfyNodeBypassed(node: ComfyNode): boolean {
  return node.mode === comfyExecutionMode.bypass;
}

/** Check mute first, then read the live slot again for bypass, as the prompt adapter does. */
export function skipsComfyNodeExecution(node: ComfyNode): boolean {
  return node.mode === comfyExecutionMode.never || isComfyNodeBypassed(node);
}

/** Relations read the current numeric slot again after the host shape check. */
export function numericComfyNodeMode(node: ComfyNode): number {
  return typeof node.mode === 'number' ? node.mode : comfyExecutionMode.always;
}

/** A bypassed relation inherits its stored active mode, defaulting to ordinary execution. */
export function activeComfyRelationMode(node: ComfyNode): number {
  return typeof node.mode === 'number' && node.mode !== comfyExecutionMode.bypass
    ? node.mode
    : comfyExecutionMode.always;
}

/** Authored implementations persist positive integers, including modes unknown to SugarCubes. */
export function authoredExecutionMode(value: unknown): number | null {
  return typeof value === 'number' && Number.isInteger(value) && value > 0 ? value : null;
}

/** Empty and invalid modes leave the new node's native default untouched. */
export function applyAuthoredExecutionMode(node: ComfyNode, value: unknown): void {
  const mode = authoredExecutionMode(value);
  if (mode !== null) setComfyNodeMode(node, mode);
}

/** Version replacement uses the live value following the numeric check on its source. */
export function copyComfyNodeMode(source: ComfyNode, target: ComfyNode): void {
  if (typeof source.mode === 'number') setComfyNodeMode(target, source.mode);
}
