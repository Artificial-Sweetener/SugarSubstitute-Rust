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
/** Own the pixels exposed through a single native canvas attachment. */
import { canvasImageHandoff } from '../domain/CanvasImageHandoff.js';
import type { NativeCanvasDesired, NativeCanvasRestoration } from './NativeCanvasDesired.js';
import {
  nativeCanvasPendingStatus,
  nativeCanvasSettledStatus,
  type NativeCanvasPresentationStatus,
} from './NativeCanvasStatus.js';
import { nativeMaterialRetention } from './NativeCanvasMaterial.js';
import type { NativeCanvasBinding } from './NativeCanvasBinding.js';
import type { NativeCanvasPreviewContext } from './NativeCanvasPreview.js';
import type {
  CanvasSurfaceHost,
  CanvasSurfaceOverviewCell,
  CanvasSurfacePresentationDisplay,
  CanvasSurfaceViewportState,
} from '../../../../../integrations/contracts/CanvasSurface.js';

export interface NativeCanvasPresentationOptions extends NativeCanvasPreviewContext {
  /** Resolve the negotiated surface through the shared canvas registry. */
  host(): CanvasSurfaceHost | null;
  /** Report that no surface exists yet because the host's first discovery has not concluded. */
  surfacePending?(): boolean;
  /** The view registry and active workflow remain the attachment authority. */
  accepts(): boolean;
  /** Authorize preparation before the view registry commits this exact candidate. */
  acceptsPreparation(): boolean;
  /** Report real native preparation, before committing presentation. */
  prepared(): void;
  /** Reveal acknowledged native pixels, including the retained image during source replacement. */
  visible(value: boolean): void;
  /** Confirm the exact selected cells once their surface is committed and visible. */
  overviewPresented?(cells: readonly CanvasSurfaceOverviewCell[]): void;
  /** Publish only the current host operation's presentation outcome. */
  status(value: NativeCanvasPresentationStatus): void;
  /** Publish only authoritative state for the currently presented source and allocation. */
  viewport(value: CanvasSurfaceViewportState | null): void;
  /** Lock preview controls only for pixels acknowledged by the presentation observation. */
  preview(value: boolean): void;
  /**
   * Report whether the host shows the Input route's document on this surface. Its camera takes
   * the viewport commands then, whether or not an output is selected, and the Output live preview
   * is withdrawn and admits no bytes until the Output route returns.
   */
  inputShown?(): boolean;
  /**
   * A surface of the host is ready and still empty. The host offers a new one whenever its canvas
   * was away, such as after ComfyUI restarted, so this may happen more than once.
   */
  surfaced?(): void;
  /** The host now presents this surface, or no longer does. */
  hosted?(): void;
  /** Republish material readiness after native geometry, frame commit or visibility changes. */
  backdropChanged?(): void;
  /** Choose the camera an image selection restores when sent; without one it starts at Fit. */
  readonly inspection?: NativeCanvasRestoration;
}

/**
 * Keep the committed output independent of a newer request and its camera reply.
 * Input, overview and live previews have independent presentation identities.
 */
export class NativeCanvasVisibility {
  #visible = false;
  #presented: string | null = null;

  /** Publish changes only to this attachment. */
  constructor(private readonly options: NativeCanvasPresentationOptions) {}

  /** Report whether the page exposes the host's composition surface. */
  get visible(): boolean {
    return this.#visible;
  }

  /** Retain an acknowledged final only across eligible image replacements. */
  replacing(desired: NativeCanvasDesired | null): boolean {
    return (
      canvasImageHandoff(this.#presented, desired?.item ? desired.content : null) === 'retained'
    );
  }

  /** Qualify an already displayed image or preview against its next allocation. */
  retention(
    binding: NativeCanvasBinding | null,
    previous: NativeCanvasDesired | null,
    desired: NativeCanvasDesired,
    observing: boolean,
  ) {
    return nativeMaterialRetention({
      binding,
      previousContent: previous?.content,
      desired,
      observing,
      shown: this.visible,
    });
  }

  /** Leave the existing frame in place for a visible selection while reporting new work. */
  pending(
    desired: NativeCanvasDesired,
    material: ReturnType<typeof nativeMaterialRetention>,
    connected: boolean,
  ): void {
    if (material.resized) return;
    if (!material.retainPixels && !(desired.presentable && this.replacing(desired))) this.hide();
    this.options.status(
      nativeCanvasPendingStatus(desired, connected, () => !!this.options.surfacePending?.()),
    );
  }

  /** Only a displayed final owns an identity that can bridge a later replacement. */
  settle(
    desired: NativeCanvasDesired,
    preview: Parameters<typeof nativeCanvasSettledStatus>[1],
    selectionRevision: number | null,
  ): void {
    this.present(preview?.displayed ? null : desired);
    this.options.status(nativeCanvasSettledStatus(desired, preview, selectionRevision));
  }

  /** Honor host display observations, clearing identity when a preview takes over. */
  observed(
    binding: NativeCanvasBinding,
    desired: NativeCanvasDesired | null,
    type: CanvasSurfacePresentationDisplay['type'],
  ): void {
    if (binding.committed && desired?.geometry?.visible && type !== 'empty')
      this.present(type === 'final' ? desired : null);
    else this.hide();
    this.options.status({ state: type === 'empty' ? 'empty' : 'ready', message: '' });
  }

  /** Publish an acknowledged frame without waiting for a camera read. */
  present(desired: NativeCanvasDesired | null): void {
    this.#presented = desired?.item ? desired.content : null;
    this.#set(true);
  }

  /** Drop all displayed identity on withdrawal, including connection retirement. */
  hide(): void {
    this.#presented = null;
    this.#set(false);
  }

  /** Recompute page material only at an actual visibility change. */
  #set(visible: boolean): void {
    if (visible === this.#visible) return;
    this.#visible = visible;
    this.options.visible(visible);
    this.options.backdropChanged?.();
  }
}
