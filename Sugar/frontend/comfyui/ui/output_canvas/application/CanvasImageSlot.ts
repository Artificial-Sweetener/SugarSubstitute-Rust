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
/** Own one visible lane's queued payload, pending lease and releasable displayed frame. */

import { canvasImageHandoff } from '../domain/CanvasImageHandoff.js';
import type { CanvasResourceStatus } from '../domain/CanvasViewPort.js';
import {
  canvasInspectionSlotKey,
  type CanvasInspectionSlot as CanvasSelection,
} from '../domain/CanvasInspection.js';
import type { ImageDimensions } from '../../execution/domain/WorkflowOutput.js';
import { canvasImageBytes } from '../domain/CanvasImageResource.js';
import type {
  CanvasDecodedImage,
  CanvasImageFrame,
  CanvasImageInput,
} from '../domain/CanvasImageResource.js';
import { CanvasImageBudget, type CanvasImageReservation } from './CanvasImageBudget.js';
import type { CanvasDecodeLease } from './CanvasImageDecodeScheduler.js';

export interface CanvasImageIntent {
  readonly key: string;
  readonly runOrder: number;
  readonly selection: CanvasSelection;
  readonly lane: string;
  readonly fallbackKey: string | null;
  readonly preview: boolean;
  readonly role: 'main' | 'thumbnail';
}
export interface CanvasDisplayedImage<Handle> {
  readonly frame: CanvasImageFrame<Handle>;
  readonly lane: string;
  readonly image: CanvasDecodedImage<Handle>;
  readonly reservation: CanvasImageReservation;
}
interface Pending {
  readonly intent: CanvasImageIntent;
  readonly reservation: CanvasImageReservation;
  readonly lease: CanvasDecodeLease;
}

/** Keep exact cancellation and release transitions separate from multi-slot scheduling. */
export class CanvasImageSlot<Payload, Handle> {
  wanted: CanvasImageIntent;
  queued: CanvasImageInput<Payload> | null = null;
  pending: Pending | null = null;
  displayed: CanvasDisplayedImage<Handle> | null = null;
  staged: CanvasDisplayedImage<Handle> | null = null;
  status = canvasResourceStatus('empty', '');
  lastPreview = -Infinity;

  /** Bind the shared accounting authority without taking ownership of another lane. */
  constructor(
    input: CanvasImageIntent,
    private readonly budget: CanvasImageBudget,
  ) {
    this.wanted = canvasImageIntent(input);
    this.status = canvasResourceStatus('loading', 'Loading image…');
  }

  /** Keep one outgoing final pinned separately from the requested selection. */
  get retained(): boolean {
    const frame = this.displayed?.frame;
    return (
      !!frame &&
      !frame.preview &&
      !this.wanted.preview &&
      this.wanted.role === 'main' &&
      canvasImageHandoff(frame.key, this.wanted.key) === 'retained'
    );
  }

  /** Keep same-lane previews and explicitly matched scene frames until the next decode commits. */
  update(input: CanvasImageInput<Payload>, retry: boolean): number {
    if (
      this.wanted.key === input.key &&
      (!retry || !['budget', 'error', 'empty'].includes(this.status.state))
    )
      return 0;
    this.discardStaged();
    if (this.wanted.lane !== input.lane) this.lastPreview = -Infinity;
    let drops = this.queued?.preview && this.queued.key !== input.key ? 1 : 0;
    if (
      this.pending &&
      (!input.preview || !this.pending.intent.preview || this.pending.intent.lane !== input.lane)
    )
      drops += this.cancel();
    this.wanted = canvasImageIntent(input);
    const displayed = this.displayed;
    if (
      displayed &&
      !this.retained &&
      !(input.role === 'thumbnail' && displayed.frame.key === input.fallbackKey) &&
      (canvasInspectionSlotKey(displayed.frame.selection) !==
        canvasInspectionSlotKey(input.selection) ||
        (displayed.frame.preview && (!input.preview || displayed.lane !== input.lane)))
    )
      this.dropDisplay();
    if (!input.preview && this.displayed?.frame.key === input.key) {
      this.queued = null;
      this.status = canvasResourceStatus('ready', '');
    } else {
      this.queued = input;
      this.status = canvasResourceStatus(
        'loading',
        input.preview ? 'Loading source preview…' : 'Loading image…',
      );
    }
    return drops;
  }

  /** Transfer a final frame without releasing its handle or decoding a duplicate. */
  takeDisplay(): CanvasDisplayedImage<Handle> | null {
    const display = this.displayed;
    this.displayed = null;
    return display;
  }

  /** Adopt a transferred frame after dropping this lane's obsolete displayed ownership. */
  adopt(displayed: CanvasDisplayedImage<Handle>): number {
    const drops = this.cancel();
    this.discardStaged();
    this.dropDisplay();
    this.displayed = displayed;
    this.status = canvasResourceStatus('ready', '');
    return drops;
  }

  /** Cancel the exact pending admission before replacing its source or run. */
  cancel(): number {
    const pending = this.pending;
    if (!pending) return 0;
    this.pending = null;
    pending.lease.cancel();
    this.budget.release(pending.reservation);
    return pending.intent.preview ? 1 : 0;
  }

  /** Return the old pixels for retirement only after the presenter has replaced them. */
  commit(): CanvasDisplayedImage<Handle> | null {
    const next = this.staged;
    if (!next) return null;
    this.staged = null;
    const prior = this.takeDisplay();
    this.displayed = next;
    this.status = canvasResourceStatus('ready', next.frame.preview ? 'Source preview' : '');
    return prior;
  }

  /** Discard a decoded partner superseded before its comparison was ready. */
  private discardStaged(): void {
    if (!this.staged) return;
    this.staged.image.release();
    this.budget.release(this.staged.reservation);
    this.staged = null;
  }

  /** Release a decoded handle and its reservation exactly once. */
  dropDisplay(): void {
    const displayed = this.takeDisplay();
    if (!displayed) return;
    displayed.image.release();
    this.budget.release(displayed.reservation);
  }

  /** Release queued bytes, pending transport and displayed pixels together. */
  release(): number {
    let drops = this.queued?.preview ? 1 : 0;
    this.queued = null;
    drops += this.cancel();
    this.discardStaged();
    this.dropDisplay();
    return drops;
  }
}

/** Copy light routing metadata without retaining opaque payloads in pending/displayed records. */
export function canvasImageIntent(input: CanvasImageIntent): CanvasImageIntent {
  return Object.freeze({
    key: input.key,
    runOrder: input.runOrder,
    selection: Object.freeze({ ...input.selection }),
    lane: input.lane,
    fallbackKey: input.fallbackKey,
    preview: input.preview,
    role: input.role,
  });
}

/** Publish explicit recoverable state through the shared overlay contract. */
export function canvasResourceStatus(
  state: CanvasResourceStatus['state'],
  message: string,
  canRetry = false,
  canAdmitLargeImage = false,
): CanvasResourceStatus {
  return Object.freeze({ state, message, canRetry, canAdmitLargeImage });
}

/** Explain admission using the resource authority's estimates, including unknown intrinsic sizes. */
export function canvasMemoryAdmissionStatus(
  dimensions: ImageDimensions | null,
  occupiedBytes: number,
  canAdmit: boolean,
): CanvasResourceStatus {
  const occupied = Math.ceil(occupiedBytes / (1024 * 1024));
  const cost = dimensions
    ? `This image needs ${Math.ceil(canvasImageBytes(dimensions) / (1024 * 1024))} MiB estimated RGBA storage`
    : 'The next image size is unknown';
  return canvasResourceStatus(
    'budget',
    `${cost}; ${occupied} MiB already owned. Browser memory use can be higher.`,
    false,
    canAdmit,
  );
}
