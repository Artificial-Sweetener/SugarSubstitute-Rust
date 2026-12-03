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
/** Reconcile focused Cube adapters when Comfy remounts selection surfaces. */
import { COMFY_SELECTION_TOOLBOX } from '../core/ComfyToolbarLandmarks.js';
import { comfyMenuParts, comfyRekaMenuParts } from '../core/ComfyMenuParts.js';
import type { ComfyCanvasSelection } from '../graph/ComfyCanvasSelection.js';
import { HostSurfaceObserver } from '../core/HostSurfaceObserver.js';

import type { CubeEditorContextResolver } from '../surface/CubeEditorContextResolver.js';
import type { ComfyCubeSelectionMenuVisibilityAdapter } from './ComfyCubeSelectionMenuVisibilityAdapter.js';
import type { ComfyCubeSelectionToolboxAdapter } from './ComfyCubeSelectionToolboxAdapter.js';

/** Own selection resolution and mutation-observer lifecycle without rendering feature UI. */
export class ComfyCubeSelectionSurfaceAdapter {
  readonly #document: Document;
  readonly #canvas: ComfyCanvasSelection;
  readonly #contexts: CubeEditorContextResolver;
  readonly #toolbox: ComfyCubeSelectionToolboxAdapter;
  readonly #menus: ComfyCubeSelectionMenuVisibilityAdapter;
  #observer: HostSurfaceObserver | null = null;
  #scheduled = false;

  /** Bind selection semantics to focused host-surface adapters. */
  constructor(options: {
    document: Document;
    canvas: ComfyCanvasSelection;
    contexts: CubeEditorContextResolver;
    toolbox: ComfyCubeSelectionToolboxAdapter;
    menus: ComfyCubeSelectionMenuVisibilityAdapter;
  }) {
    this.#document = options.document;
    this.#canvas = options.canvas;
    this.#contexts = options.contexts;
    this.#toolbox = options.toolbox;
    this.#menus = options.menus;
  }

  /** Observe Vue mounts and renderer switches, then reconcile immediately. */
  install(): void {
    this.#observer = new HostSurfaceObserver(
      this.#document.body,
      `${COMFY_SELECTION_TOOLBOX},${comfyMenuParts.context},${comfyRekaMenuParts.root}`,
      () => this.#schedule(),
      { content: true },
    );
    this.refresh();
  }

  /** Restore presentation mutations when Comfy replaces the Cube runtime. */
  dispose(): void {
    this.#observer?.disconnect();
    this.#toolbox.dispose();
    this.#menus.clear();
  }

  /** Reconcile each focused host surface from one semantic selection snapshot. */
  refresh(): void {
    this.#scheduled = false;
    const selection = this.#contexts.resolveSelection(this.#canvas);
    const cube = selection.isSingleCube ? (selection.cubeNodes[0] ?? null) : null;
    this.#toolbox.present(cube);
    this.#menus.present(selection.containsCube);
  }

  /** Coalesce mutation bursts produced by PrimeVue menu mounting. */
  #schedule(): void {
    if (this.#scheduled) return;
    this.#scheduled = true;
    queueMicrotask(() => this.refresh());
  }
}
