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
 * Own read-only graph navigation for the create-cube modal backdrop.
 */

import {
  resolveComfyViewportCanvas,
  type ComfyViewportSource,
} from '../core/ComfyApplicationCanvas.js';
import {
  panComfyViewport,
  zoomComfyViewport,
  type ComfyViewportCanvas,
} from '../core/ComfyCanvasTransform.js';
import { redrawAttachedComfyCanvas } from '../graph/ComfyGraphRedraw.js';

interface NavigationEvent extends Event {
  pointerId?: number;
  isPrimary?: boolean;
  button?: number;
  clientX?: number;
  clientY?: number;
  deltaY?: number;
}

type ListenerEntry = readonly [string, EventListener];

/**
 * Translate create-modal backdrop input into viewport-only graph navigation.
 */
export class CreateModalGraphNavigator {
  private readonly adapter: ComfyViewportSource | null;
  private overlay: HTMLElement | null;
  private dialog: HTMLElement | null;
  private isPanning: boolean;
  private pointerId: number | null;
  private lastClientX: number;
  private lastClientY: number;
  private originalOverlayCursor: string;
  private originalDialogCursor: string;
  private readonly listeners: ListenerEntry[];
  private readonly windowListeners: ListenerEntry[];
  private windowListenersAttached: boolean;
  private panOrigin: readonly [number, number] | null = null;
  private suppressPanClick = false;

  /** Bind viewport-only gestures while leaving ordinary backdrop clicks to the modal. */
  constructor({ adapter = null }: { adapter?: ComfyViewportSource | null } = {}) {
    this.adapter = adapter;
    this.overlay = null;
    this.dialog = null;
    this.isPanning = false;
    this.pointerId = null;
    this.lastClientX = 0;
    this.lastClientY = 0;
    this.originalOverlayCursor = '';
    this.originalDialogCursor = '';
    this.listeners = [
      ['pointerdown', (event) => this.handlePointerDown(event as NavigationEvent)],
      ['pointermove', (event) => this.handlePointerMove(event as NavigationEvent)],
      ['pointerup', (event) => this.handlePointerEnd(event as NavigationEvent)],
      ['pointercancel', (event) => this.handlePointerEnd(event as NavigationEvent)],
      ['wheel', (event) => this.handleWheel(event as NavigationEvent)],
      ['click', (event) => this.handleBackdropClick(event as NavigationEvent)],
      ['dblclick', (event) => this.blockBackdropEvent(event as NavigationEvent)],
      ['contextmenu', (event) => this.blockBackdropEvent(event as NavigationEvent)],
    ];
    this.windowListeners = [
      ['pointermove', (event) => this.handlePointerMove(event as NavigationEvent)],
      ['pointerup', (event) => this.handlePointerEnd(event as NavigationEvent)],
      ['pointercancel', (event) => this.handlePointerEnd(event as NavigationEvent)],
    ];
    this.windowListenersAttached = false;
  }

  attach(overlay: HTMLElement | null | undefined, dialog: HTMLElement | null | undefined): void {
    this.detach();
    if (!overlay) {
      return;
    }
    this.overlay = overlay;
    this.dialog = dialog || null;
    this.originalOverlayCursor = overlay.style.cursor;
    this.originalDialogCursor = this.dialog?.style?.cursor || '';
    this.setBackdropCursor('grab');
    if (this.dialog?.style) {
      this.dialog.style.cursor = this.originalDialogCursor || 'auto';
    }
    for (const [type, listener] of this.listeners) {
      overlay.addEventListener(type, listener, true);
    }
  }

  /** Release capture and pending gesture suppression when the authoring dialog closes. */
  detach(): void {
    this.detachWindowListeners();
    if (this.overlay) {
      for (const [type, listener] of this.listeners) {
        this.overlay.removeEventListener(type, listener, true);
      }
      this.overlay.style.cursor = this.originalOverlayCursor;
    }
    if (this.dialog?.style) {
      this.dialog.style.cursor = this.originalDialogCursor;
    }
    this.isPanning = false;
    this.panOrigin = null;
    this.suppressPanClick = false;
    this.pointerId = null;
    this.overlay = null;
    this.dialog = null;
    this.originalOverlayCursor = '';
    this.originalDialogCursor = '';
  }

  blockBackdropEvent(event: NavigationEvent): boolean {
    if (!this.isNavigationEvent(event)) {
      return false;
    }
    event.preventDefault();
    event.stopPropagation();
    return true;
  }

  /** Let a backdrop click dismiss the form while consuming the click synthesized after a pan. */
  private handleBackdropClick(event: NavigationEvent): void {
    if (!this.suppressPanClick) return;
    this.suppressPanClick = false;
    event.preventDefault();
    event.stopPropagation();
  }

  isNavigationEvent(event: NavigationEvent): boolean {
    if (this.isCapturedPanEvent(event)) {
      return true;
    }
    return this.isBackdropEvent(event);
  }

  isBackdropEvent(event: NavigationEvent): boolean {
    const target = event?.target;
    if (!target || !this.overlay) {
      return false;
    }
    if (target instanceof Node && this.dialog?.contains(target)) {
      return false;
    }
    return (
      target === this.overlay || Boolean(target instanceof Node && this.overlay.contains(target))
    );
  }

  isCapturedPanEvent(event: NavigationEvent): boolean {
    if (!this.isPanning) {
      return false;
    }
    const pointerId = event?.pointerId ?? null;
    return pointerId == null || this.pointerId == null || pointerId === this.pointerId;
  }

  /** Capture a backdrop gesture without changing graph selection or node positions. */
  handlePointerDown(event: NavigationEvent): void {
    if (!this.blockBackdropEvent(event)) {
      return;
    }
    const isPrimary = event.isPrimary !== false;
    const isPanButton =
      typeof event.button !== 'number' || event.button === 0 || event.button === 1;
    if (!isPrimary || !isPanButton) {
      return;
    }
    this.isPanning = true;
    this.pointerId = event.pointerId ?? null;
    this.lastClientX = Number(event.clientX) || 0;
    this.lastClientY = Number(event.clientY) || 0;
    this.panOrigin = [this.lastClientX, this.lastClientY];
    this.suppressPanClick = false;
    this.attachWindowListeners();
    this.setBackdropCursor('grabbing');
    if (this.pointerId != null && typeof this.overlay?.setPointerCapture === 'function') {
      try {
        this.overlay.setPointerCapture(this.pointerId);
      } catch (_error) {
        // Pointer capture can fail in tests or if the browser already released it.
      }
    }
  }

  /** Pan the viewport and distinguish deliberate movement from a dismissal click. */
  handlePointerMove(event: NavigationEvent): void {
    if (!this.blockBackdropEvent(event) || !this.isPanning) {
      return;
    }
    const clientX = Number(event.clientX) || 0;
    const clientY = Number(event.clientY) || 0;
    if (
      this.panOrigin &&
      Math.hypot(clientX - this.panOrigin[0], clientY - this.panOrigin[1]) > 4
    ) {
      this.suppressPanClick = true;
    }
    const dx = clientX - this.lastClientX;
    const dy = clientY - this.lastClientY;
    this.lastClientX = clientX;
    this.lastClientY = clientY;
    this.panBy(dx, dy);
  }

  /** Release pan capture while retaining suppression of its synthesized click. */
  handlePointerEnd(event: NavigationEvent): void {
    if (!this.blockBackdropEvent(event)) {
      return;
    }
    const pointerId = event.pointerId ?? null;
    if (
      pointerId != null &&
      typeof this.overlay?.releasePointerCapture === 'function' &&
      this.pointerId === pointerId
    ) {
      try {
        this.overlay.releasePointerCapture(pointerId);
      } catch (_error) {
        // Pointer capture may already be released by the browser.
      }
    }
    this.isPanning = false;
    this.panOrigin = null;
    if (event.type === 'pointercancel') this.suppressPanClick = false;
    this.pointerId = null;
    this.setBackdropCursor('grab');
    this.detachWindowListeners();
  }

  handleWheel(event: NavigationEvent): void {
    if (!this.blockBackdropEvent(event)) {
      return;
    }
    const canvas = this.resolveCanvas();
    if (zoomComfyViewport(canvas, event)) this.requestRedraw(canvas);
  }

  panBy(dx: number, dy: number): void {
    const canvas = this.resolveCanvas();
    if (panComfyViewport(canvas, dx, dy)) this.requestRedraw(canvas);
  }

  resolveCanvas(): ComfyViewportCanvas | null {
    return resolveComfyViewportCanvas(this.adapter);
  }

  requestRedraw(canvas: ComfyViewportCanvas | null | undefined): void {
    redrawAttachedComfyCanvas(canvas);
  }

  setBackdropCursor(cursor: string): void {
    if (this.overlay?.style) {
      this.overlay.style.cursor = cursor;
    }
  }

  attachWindowListeners(): void {
    const windowRef =
      this.adapter?.getWindow?.() || (typeof window !== 'undefined' ? window : null);
    if (this.windowListenersAttached || !windowRef) {
      return;
    }
    for (const [type, listener] of this.windowListeners) {
      windowRef.addEventListener(type, listener, true);
    }
    this.windowListenersAttached = true;
  }

  detachWindowListeners(): void {
    const windowRef =
      this.adapter?.getWindow?.() || (typeof window !== 'undefined' ? window : null);
    if (!this.windowListenersAttached || !windowRef) {
      this.windowListenersAttached = false;
      return;
    }
    for (const [type, listener] of this.windowListeners) {
      windowRef.removeEventListener(type, listener, true);
    }
    this.windowListenersAttached = false;
  }
}
