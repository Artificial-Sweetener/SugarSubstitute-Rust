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
/** Translate native presentation progress into the shared overlay's status vocabulary. */

import type { CanvasSurfaceResult } from '../../../../../integrations/contracts/CanvasSurface.js';
import type { ExecutionClock } from '../../execution/domain/WorkflowExecutionEvent.js';
import type { NativeCanvasDesired } from './NativeCanvasDesired.js';

/** Describe native readiness without retaining a browser image or native handle. */
export interface NativeCanvasPresentationStatus {
  readonly state: 'empty' | 'loading' | 'ready' | 'unavailable' | 'error';
  readonly message: string;
}

/** The load-error text for a selected result the host cannot present. */
export const NATIVE_CANVAS_RESULT_FAILURE = 'The image could not be loaded.';

/** The error text for a presentation the host or page failed unexpectedly. */
export const NATIVE_CANVAS_PRESENTATION_FAILURE = 'Native canvas presentation failed.';

/** The longest wait before a request refused as busy is asked again. */
const BUSY_WAIT_LIMIT_MS = 400;

/**
 * Ask again for a request the native surface refused as busy, for as long as it is still wanted.
 * Busy says that other work holds the surface now, never that this result cannot be shown, so
 * only an answer ends the wait: elapsed time does not.
 */
export class NativeCanvasBusyRetry {
  #cancel: (() => void) | null = null;
  #attempts = 0;

  get pending(): boolean {
    return this.#cancel !== null;
  }

  schedule(result: CanvasSurfaceResult, clock: ExecutionClock, resume: () => void): boolean {
    if (result.status !== 'unavailable' || result.message !== 'The native canvas is busy.')
      return false;
    this.#cancel = clock.later(Math.min(25 * 2 ** this.#attempts++, BUSY_WAIT_LIMIT_MS), () => {
      this.#cancel = null;
      resume();
    });
    return true;
  }

  reset(): void {
    this.#cancel?.();
    this.#cancel = null;
    this.#attempts = 0;
  }
}

/**
 * Report what a newly desired presentation shows until the host presents it: shown content
 * loads on an available host, waits silently for first surface discovery, and is otherwise
 * unavailable; content with nothing to show is empty.
 */
export function nativeCanvasPendingStatus(
  desired: NativeCanvasDesired,
  host: boolean,
  surfacePending: () => boolean,
): NativeCanvasPresentationStatus {
  if (!host && !surfacePending())
    return { state: 'unavailable', message: 'The native canvas is unavailable.' };
  if (!desired.shown) return { state: 'empty', message: '' };
  if (host) return { state: 'loading', message: 'Loading the selected image.' };
  return surfacePending()
    ? { state: 'loading', message: '' }
    : { state: 'unavailable', message: 'The native canvas is unavailable.' };
}

/**
 * Report a converged presentation: shown content, a displayed preview or the final retained
 * behind an observed preview lane is ready; a preview still preparing loads; otherwise empty.
 */
export function nativeCanvasSettledStatus(
  desired: NativeCanvasDesired,
  preview: {
    readonly displayed: boolean;
    readonly observing: boolean;
    readonly preparing: boolean;
  } | null,
  selectionRevision: number | null,
): NativeCanvasPresentationStatus {
  const ready =
    desired.shown ||
    preview?.displayed ||
    (desired.previewable && preview?.observing && selectionRevision !== null);
  return { state: ready ? 'ready' : preview?.preparing ? 'loading' : 'empty', message: '' };
}

/** Describe a rejected host operation. */
export function nativeCanvasFailureStatus(
  result: CanvasSurfaceResult,
): NativeCanvasPresentationStatus {
  const error = result.status === 'error';
  return {
    state: error ? 'error' : 'unavailable',
    message:
      result.message ||
      (error ? NATIVE_CANVAS_PRESENTATION_FAILURE : 'The native canvas is unavailable.'),
  };
}

/**
 * Whether the page lets the native surface show through. Empty, the host draws nothing behind the
 * page, so the viewport keeps its own wash instead of the window's Mica.
 */
export function nativeCanvasShowsThrough(
  shown: boolean,
  status: NativeCanvasPresentationStatus,
): boolean {
  return shown && status.state !== 'empty';
}
