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
/** Reconcile native socket caches after a graph card first receives themed layout styling. */
import { COMFY_IDENTIFIED_NODE_CARD } from '../../core/ComfyNodeCardLandmarks.js';
import { loadComfyNativeSlotLayoutSync } from '../ComfyRuntimeModuleLoader.js';
import { comfyRuntimeReadiness } from '../../core/ComfyRuntimeReadiness.js';
import type { CardRemeasure } from '../ComfySlotOffsetSync.js';
import { NativeRendererAcquisition } from '../NativeRendererAcquisition.js';

export interface NativeCardGraphGeometryOptions {
  document: Document;
  getSynchronizer?(): Promise<CardRemeasure>;
  reportError(error: unknown): void;
}

/** Coalesce initial graph styling without rebuilding inventory or responding to popup activity. */
export class NativeCardGraphGeometry {
  readonly #options: NativeCardGraphGeometryOptions;
  readonly #getSynchronizer: () => Promise<CardRemeasure>;
  readonly #acquisition: NativeRendererAcquisition;
  #synchronizer: Promise<CardRemeasure | null> | null = null;
  #styled = new WeakSet<HTMLElement>();
  #frame: number | null = null;
  #generation = 0;
  #pendingGeneration: number | null = null;
  #hasStyles = false;
  #ready: AbortSignal | null = null;
  readonly #replace = () => {
    const styled = this.#hasStyles;
    this.clear();
    if (styled) {
      this.#hasStyles = true;
      this.#queue();
    }
  };

  /**
   * Resolve the native layout capability without loading another node renderer.
   *
   * Styling can start while Comfy's connection is still coming up; the layout module is then
   * acquired again once its assets are served instead of failing the presentation.
   */
  constructor(options: NativeCardGraphGeometryOptions) {
    this.#options = options;
    this.#acquisition = new NativeRendererAcquisition(options.document);
    this.#getSynchronizer =
      options.getSynchronizer ?? (() => loadComfyNativeSlotLayoutSync(options.document));
  }

  /** Request native synchronization once for each newly styled canonical graph card. */
  request(root: HTMLElement): void {
    if (
      !root.isConnected ||
      !root.matches(COMFY_IDENTIFIED_NODE_CARD) ||
      root.closest('.sugarcubes-cube-face__node-card, .sugarcubes-workflow-masonry') ||
      this.#styled.has(root)
    )
      return;
    this.#styled.add(root);
    this.#hasStyles = true;
    this.#queue();
  }

  /** Reconcile released appearance geometry while discarding obsolete styling requests. */
  stylesRemoved(): void {
    const hadStyles = this.#hasStyles;
    this.clear();
    if (hadStyles) this.#queue();
  }

  /** Coalesce the host's graph-wide native hook at a named layout lifecycle boundary. */
  #queue(): void {
    if (this.#frame !== null || this.#pendingGeneration === this.#generation) return;
    const generation = this.#generation;
    this.#frame =
      this.#options.document.defaultView?.requestAnimationFrame(() => {
        this.#frame = null;
        void this.#synchronize(generation);
      }) ?? null;
    if (this.#frame === null) void this.#synchronize(generation);
  }

  /** Cancel retired appearance requests and allow re-enabled styling to synchronize again. */
  clear(): void {
    this.#generation += 1;
    if (this.#frame !== null) this.#options.document.defaultView?.cancelAnimationFrame(this.#frame);
    this.#frame = null;
    this.#pendingGeneration = null;
    this.#styled = new WeakSet();
    this.#hasStyles = false;
    this.#ready?.removeEventListener('abort', this.#replace);
    this.#ready = null;
    this.#acquisition.cancel();
    void this.#synchronizer?.then(
      (sync) => sync?.dispose?.(),
      () => undefined,
    );
    this.#synchronizer = null;
  }

  /** Ask the authoritative native layout owner after styling has had a browser frame to settle. */
  async #synchronize(generation: number): Promise<void> {
    this.#pendingGeneration = generation;
    try {
      this.#synchronizer ??= this.#acquisition.acquire(this.#getSynchronizer, (sync) =>
        sync.dispose?.(),
      );
      const synchronize = await this.#synchronizer;
      if (synchronize && generation === this.#generation) {
        if (!this.#ready) {
          this.#ready = comfyRuntimeReadiness(this.#options.document);
          this.#ready.addEventListener('abort', this.#replace, { once: true });
        }
        synchronize();
      }
    } catch (error: unknown) {
      if (generation === this.#generation) this.#options.reportError(error);
    } finally {
      if (this.#pendingGeneration === generation) this.#pendingGeneration = null;
    }
  }
}
