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
/** Adapt final LiteGraph menu production for marked Cube operands. */

import { comfySelectedItems, type ComfyCanvasSelection } from '../graph/ComfyCanvasSelection.js';
import { isCubeNode } from '../cube/node/ComfyCubeNodeFactory.js';
import { isRecord } from '../types/common.js';

/** Instance methods used by the final native node and graph menu. */
export interface NativeMenuCanvas extends ComfyCanvasSelection {
  getNodeMenuOptions(node: unknown): unknown[];
  getCanvasMenuOptions(): unknown[];
}

/** Validate the host once per installation stage, preserving its method and set getters. */
export function requireNativeMenuCanvas(canvas: unknown, failure: string): NativeMenuCanvas {
  if (!isRecord(canvas)) throw new TypeError(failure);
  const host: Partial<NativeMenuCanvas> = canvas;
  if (
    !(comfySelectedItems(host) instanceof Set) ||
    typeof host.getNodeMenuOptions !== 'function' ||
    typeof host.getCanvasMenuOptions !== 'function'
  )
    throw new TypeError(failure);
  return host as NativeMenuCanvas;
}

const CUBE_NODE_MENU_ACTIONS = new Set([
  'Convert to Subgraph',
  'Edit Subgraph Widgets',
  'Unpack Subgraph',
  'Node Info',
]);

/** Filter native structural and Subgraph-authoring items for Cube operands. */
export class ComfyCubeNativeMenuAdapter {
  readonly #canvas: NativeMenuCanvas;
  readonly #nativeNodeMenu: NativeMenuCanvas['getNodeMenuOptions'];
  readonly #nativeCanvasMenu: NativeMenuCanvas['getCanvasMenuOptions'];
  #installed = false;

  /** Validate the stable LiteGraph final-menu methods used by both menu renderers. */
  constructor(canvas: unknown) {
    this.#canvas = requireNativeMenuCanvas(canvas, 'Comfy native menu integration is unavailable.');
    this.#nativeNodeMenu = this.#canvas.getNodeMenuOptions;
    this.#nativeCanvasMenu = this.#canvas.getCanvasMenuOptions;
  }

  /** Install instance-scoped final-menu filters without changing LiteGraph prototypes. */
  install(): void {
    if (this.#installed) return;
    this.#canvas.getNodeMenuOptions = (node: unknown) => {
      const options = this.#nativeNodeMenu.call(this.#canvas, node);
      if (!isCubeNode(node)) return options;
      return filterMenuItems(options, CUBE_NODE_MENU_ACTIONS);
    };
    this.#canvas.getCanvasMenuOptions = () => {
      const options = this.#nativeCanvasMenu.call(this.#canvas);
      return [...comfySelectedItems(this.#canvas)].some(isCubeNode)
        ? filterMenuItems(options, new Set(['Convert to Subgraph']))
        : options;
    };
    this.#installed = true;
  }

  /** Restore host-owned menu methods when the integration is disposed. */
  dispose(): void {
    if (!this.#installed) return;
    this.#canvas.getNodeMenuOptions = this.#nativeNodeMenu;
    this.#canvas.getCanvasMenuOptions = this.#nativeCanvasMenu;
    this.#installed = false;
  }
}

/** Filter only hard-coded pre-translation LiteGraph source labels in one compatibility seam. */
function filterMenuItems(options: readonly unknown[], blocked: ReadonlySet<string>): unknown[] {
  return options.filter(
    (value) => !isRecord(value) || typeof value.content !== 'string' || !blocked.has(value.content),
  );
}
