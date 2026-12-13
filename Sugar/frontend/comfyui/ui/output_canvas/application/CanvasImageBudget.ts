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
/** Own shared estimated-byte and provisional unknown-size admission accounting. */

import type { ImageDimensions } from '../../execution/domain/WorkflowOutput.js';
import { canvasImageBytes } from '../domain/CanvasImageResource.js';
import type { MemoryConsumer } from '../../core/memory/MemoryBudgetRegistry.js';

/** Approval threshold for a main selection or a single incoming grid source. */
export const CANVAS_IMAGE_BYTE_LIMIT = 128 * 1024 * 1024;

export interface CanvasImageReservation {
  readonly id: number;
}

interface Admission {
  bytes: number | null;
  readonly thumbnail: boolean;
  readonly approvedUnknown: boolean;
  readonly epoch: number;
}

/** Account every displayed and incoming image through one reservation authority. */
export class CanvasImageBudget {
  readonly #outgoing = new Set<CanvasImageReservation>();
  readonly #reservations = new Map<CanvasImageReservation, Admission>();
  #next = 0;
  #allowance = CANVAS_IMAGE_BYTE_LIMIT;
  #unknownAllowance = 0;
  #epoch = 0;

  /** Set an explicitly approved current-selection allowance without granting a global opt-out. */
  allowance(bytes: number, unknownLoads = 0): void {
    if (
      !Number.isSafeInteger(bytes) ||
      bytes < 0 ||
      !Number.isSafeInteger(unknownLoads) ||
      unknownLoads < 0 ||
      unknownLoads > 2
    )
      throw new RangeError('Canvas image allowance is invalid.');
    this.#allowance = Math.max(CANVAS_IMAGE_BYTE_LIMIT, bytes);
    this.#unknownAllowance = unknownLoads;
    this.#epoch++;
  }

  /**
   * Charge the last displayed selection to the page until cutover. Only its already
   * admitted main frames may overlap a replacement, never another queued decode.
   */
  outgoing(reservations: readonly CanvasImageReservation[]): void {
    this.#outgoing.clear();
    for (const reservation of reservations) this.#outgoing.add(reservation);
  }

  /** Reserve known estimates or the single provisional unknown-size load before decoding. */
  reserve(dimensions: ImageDimensions | null, thumbnail: boolean): CanvasImageReservation | null {
    const bytes = dimensions ? canvasImageBytes(dimensions) : null;
    if (thumbnail && this.#allowance > CANVAS_IMAGE_BYTE_LIMIT) return null;
    if (
      bytes === null &&
      (this.unknownLoads > 0 ||
        (!thumbnail && this.#mainBytes >= this.#allowance && this.#unknownAllowance === 0))
    )
      return null;
    // Visible cells are pinned under the page registry. The per-selection
    // consent threshold still protects each original before downsampling.
    if (bytes !== null && (thumbnail ? bytes : this.#mainBytes + bytes) > this.#allowance)
      return null;
    const reservation = Object.freeze({ id: ++this.#next });
    const approvedUnknown = bytes === null && !thumbnail && this.#unknownAllowance > 0;
    if (approvedUnknown) this.#unknownAllowance--;
    this.#reservations.set(reservation, { bytes, thumbnail, approvedUnknown, epoch: this.#epoch });
    return reservation;
  }

  /** Reconcile actual decoded geometry before a frame becomes displayable. */
  measure(reservation: CanvasImageReservation, dimensions: ImageDimensions): boolean {
    const admission = this.#reservations.get(reservation);
    if (!admission) return false;
    const bytes = canvasImageBytes(dimensions);
    const unknown = admission.bytes === null;
    admission.bytes = bytes;
    if (unknown && admission.approvedUnknown && admission.epoch === this.#epoch)
      this.#allowance = Math.max(this.#allowance, this.#mainBytes);
    return admission.thumbnail
      ? this.thumbnailsAllowed && bytes <= CANVAS_IMAGE_BYTE_LIMIT
      : this.#mainBytes <= this.#allowance;
  }

  /** Reclassify an already admitted frame without allocating or bypassing the current allowance. */
  reclassify(reservation: CanvasImageReservation, thumbnail: boolean): boolean {
    const admission = this.#reservations.get(reservation);
    if (!admission || admission.bytes === null) return false;
    if (thumbnail) {
      if (!this.thumbnailsAllowed || admission.bytes > CANVAS_IMAGE_BYTE_LIMIT) return false;
    } else if (this.#mainBytes + (admission.thumbnail ? admission.bytes : 0) > this.#allowance)
      return false;
    this.#reservations.set(reservation, { ...admission, thumbnail });
    return true;
  }

  /** Release obsolete accounting exactly once, including late cancellation cleanup. */
  release(reservation: CanvasImageReservation): void {
    const admission = this.#reservations.get(reservation);
    if (admission?.bytes === null && admission.approvedUnknown && admission.epoch === this.#epoch)
      this.#unknownAllowance++;
    this.#outgoing.delete(reservation);
    this.#reservations.delete(reservation);
  }

  /** Read only the owned decoded estimates, excluding browser-controlled overhead. */
  get estimatedBytes(): number {
    let bytes = 0;
    for (const admission of this.#reservations.values()) bytes += admission.bytes ?? 0;
    return bytes;
  }

  /** Count provisional loads whose intrinsic dimensions have not yet been reconciled. */
  get unknownLoads(): number {
    let count = 0;
    for (const admission of this.#reservations.values()) if (admission.bytes === null) count++;
    return count;
  }

  /** Only main lanes participate in selection-scoped large-image consent. */
  get #mainBytes(): number {
    let bytes = 0;
    for (const [reservation, admission] of this.#reservations)
      if (!admission.thumbnail && !this.#outgoing.has(reservation)) bytes += admission.bytes ?? 0;
    return bytes;
  }

  /** Identify staging that must avoid overlapping an oversized outgoing image. */
  get oversized(): boolean {
    return this.#mainBytes > CANVAS_IMAGE_BYTE_LIMIT;
  }

  /** Suspend overview allocations while explicitly approved oversized main images are inspected. */
  get thumbnailsAllowed(): boolean {
    return this.#allowance === CANVAS_IMAGE_BYTE_LIMIT;
  }

  /**
   * Report displayed and incoming images to the page allowance.
   *
   * These images are on screen or about to be, so they are pinned: they count against the shared
   * allowance and push other caches out, but are never evicted by it.
   */
  memoryConsumer(id: string): MemoryConsumer {
    return {
      id,
      bytes: () => this.estimatedBytes,
      oldestEvictable: () => null,
      evict: () => 0,
    };
  }

  /** Release the integration's reservations and explicit selection allowance. */
  dispose(): void {
    this.#reservations.clear();
    this.#outgoing.clear();
    this.#allowance = CANVAS_IMAGE_BYTE_LIMIT;
    this.#unknownAllowance = 0;
    this.#epoch++;
  }
}
