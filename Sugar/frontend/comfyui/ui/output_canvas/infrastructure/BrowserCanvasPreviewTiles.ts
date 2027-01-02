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
/** Decode the live overview tile and retain only visible handoffs to the native renderer. */

import { canvasPreviewLane } from '../application/CanvasDisplayPlan.js';
import { CanvasImageBudget } from '../application/CanvasImageBudget.js';
import { CanvasImageDecodeScheduler } from '../application/CanvasImageDecodeScheduler.js';
import { CanvasImageResources } from '../application/CanvasImageResources.js';
import {
  canvasSceneHandoff,
  type CanvasOverviewCell,
} from '../application/CanvasOverviewWindow.js';
import type { CanvasImageFrame, CanvasImageSlotSnapshot } from '../domain/CanvasImageResource.js';
import type { WorkflowPreview } from '../../execution/domain/WorkflowPreview.js';
import type { ExecutionClock } from '../../execution/domain/WorkflowExecutionEvent.js';
import type { MemoryBudgetRegistry } from '../../core/memory/MemoryBudgetRegistry.js';
import {
  BrowserCanvasImageLoader,
  type BrowserCanvasImagePayload,
} from './BrowserCanvasImageLoader.js';

interface HeldPreview {
  readonly frame: CanvasImageFrame<HTMLImageElement>;
  release(): void;
}

/** Keep transient pixels local to one attachment, separately from execution's current preview. */
export class BrowserCanvasPreviewTiles {
  readonly #resources: CanvasImageResources<BrowserCanvasImagePayload, HTMLImageElement>;
  readonly #held = new Map<string, HeldPreview>();
  readonly #loader: BrowserCanvasImageLoader;
  readonly #unregister: (() => void) | undefined;
  #live: CanvasImageSlotSnapshot<HTMLImageElement> | null = null;
  #lane: string | null = null;
  #token: string | null = null;

  /** Use the same decode cadence, cancellation, reservations and URL lifetime as the browser. */
  constructor(
    document: Document,
    clock: ExecutionClock,
    attachment: string,
    private readonly memory: MemoryBudgetRegistry | undefined,
    changed: () => void,
    report: (error: unknown) => void,
  ) {
    const budget = new CanvasImageBudget();
    this.#unregister = memory?.register(
      budget.memoryConsumer(`output-canvas-overview-preview:${attachment}`),
    );
    this.#loader = new BrowserCanvasImageLoader(document, {
      create: (blob) => URL.createObjectURL(blob),
      revoke: (url) => URL.revokeObjectURL(url),
    });
    this.#resources = new CanvasImageResources({
      clock,
      budget,
      decodes: new CanvasImageDecodeScheduler(this.#loader, clock),
      logger: { error: (_message, context) => report(context.error) },
      changed: () => {
        const previous = this.#live;
        this.#live = this.#resources.read()[0] ?? null;
        if (this.#live && (this.#live.frame !== previous?.frame || this.failed)) changed();
        memory?.reconcile();
      },
    });
  }

  /** Cancel obsolete work while the next stage or final in this scene borrows the last frame. */
  reconcile(cells: readonly CanvasOverviewCell[], preview: WorkflowPreview | null): void {
    const lane = preview && canvasPreviewLane(preview);
    const outgoing = this.#live;
    if (
      outgoing &&
      (lane !== this.#lane || !cells.some((cell) => cell.preview && cell.key === outgoing.slot))
    ) {
      const target = cells.find((cell) => cell.key === outgoing.slot);
      if (target && canvasSceneHandoff(target, outgoing.frame)) {
        const held = this.#resources.takePreview(outgoing.slot);
        if (held) {
          this.release(outgoing.slot);
          this.#held.set(outgoing.slot, held);
        }
      }
      this.#resources.releaseSlot(outgoing.slot);
      this.#token = null;
    }
    this.#lane = lane;
    for (const [key, held] of this.#held) {
      const target = cells.find((cell) => cell.key === key);
      if (!target || !canvasSceneHandoff(target, held.frame)) this.release(key);
    }
  }

  /** Queue only the latest bytes for the admitted cell, keeping its current handle until decode. */
  receive(cell: CanvasOverviewCell, preview: WorkflowPreview, blob: Blob): void {
    const lane = canvasPreviewLane(preview);
    if (this.#lane !== lane || this.#token === preview.token) return;
    this.#token = preview.token;
    this.#resources.update([
      {
        slot: cell.key,
        input: {
          key: preview.token,
          runOrder: preview.runOrder,
          selection: cell.selection,
          lane,
          fallbackKey: null,
          dimensions: this.#resources.dimensions(lane) ?? preview.dimensions,
          role: 'thumbnail',
          preview: true,
          payload: { kind: 'preview', blob },
        },
      },
    ]);
  }

  /** Read the most recent decoded frame of this exact cell, including an outgoing one. */
  image(key: string): HTMLImageElement | null {
    return (
      ((this.#live?.slot === key ? this.#live.frame : null) ?? this.#held.get(key)?.frame)
        ?.handle ?? null
    );
  }

  /** Release the previous stage only after the replacement has reached its visible cell. */
  painted(key: string): void {
    if (this.#live?.slot === key && this.#live.frame) this.release(key);
  }

  /** Expose a failed first frame without covering a valid displayed preview. */
  get failed(): boolean {
    return this.#live?.status.state === 'error' || this.#live?.status.state === 'budget';
  }

  /** Release an outgoing frame once the host covers it or its slot leaves the window. */
  release(key: string): void {
    const held = this.#held.get(key);
    if (!held) return;
    this.#held.delete(key);
    held.release();
    this.memory?.reconcile();
  }

  /** Include visible handoffs in the attachment's diagnostics. */
  diagnostics() {
    const { displayed, pendingDecodes, unknownLoads } = this.#resources.diagnostics();
    return { displayed: displayed + this.#held.size, pendingDecodes, unknownLoads };
  }

  /** Retire all pending work, held frames and memory ownership together. */
  dispose(): void {
    this.reconcile([], null);
    this.#resources.dispose();
    this.#loader.dispose();
    this.#unregister?.();
  }
}
