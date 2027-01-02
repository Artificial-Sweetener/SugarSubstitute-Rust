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
/** Own the presses of ComfyUI's Run: which are still sending, which were stopped, which waits its turn. */
import { isRecord } from '../../types/common.js';

type QueuePress = (...args: unknown[]) => unknown;

/** How a press made on its own ended: a stop can come first, and an app can have no queue. */
export type LonePress = 'queued' | 'cancelled' | 'unavailable';

/**
 * Follow each press of Run from ComfyUI's own `app.queuePrompt` until its last prompt was sent.
 *
 * One press can hand over many prompts, one per batch count, and ComfyUI has no way to end a press
 * that is still doing so. A press stopped here hands over the rest to nobody, and a press made
 * after the stop starts once the stopped ones are through, so the two are never confused.
 */
export class ComfyQueuePresses {
  readonly #sending = new Set<Promise<unknown>>();
  #reported: unknown = null;
  #stops = 0;
  /** Settles once every stopped press is through; null while none is on its way out. */
  #leaving: Promise<void> | null = null;
  #installation: {
    readonly app: Record<string, unknown>;
    readonly original: QueuePress;
    readonly wrapper: QueuePress;
  } | null = null;

  /** Read the live app when the queue boundary installs, once ComfyUI has made it. */
  constructor(private readonly app: () => unknown = () => null) {}

  /** Follow the app's presses; an app without a queue leaves every prompt outside a press. */
  install(): void {
    const app = this.app();
    if (this.#installation || !isRecord(app) || typeof app.queuePrompt !== 'function') return;
    const original = app.queuePrompt as QueuePress;
    const wrapper: QueuePress = (...args) =>
      this.#follow(() => Reflect.apply(original, app, args) as unknown);
    app.queuePrompt = wrapper;
    this.#installation = { app, original, wrapper };
  }

  /** Give the app its own queue back unless an extension wrapped it since. */
  dispose(): void {
    this.#reported = null;
    const installation = this.#installation;
    this.#installation = null;
    if (installation && installation.app.queuePrompt === installation.wrapper)
      installation.app.queuePrompt = installation.original;
  }

  /** End every press made so far. */
  stop(): void {
    this.#stops += 1;
    if (!this.#sending.size) return;
    const leaving = Promise.allSettled([...this.#sending]).then(() => {
      if (this.#leaving === leaving) this.#leaving = null;
    });
    this.#leaving = leaving;
  }

  /** Answer from now on whether the press handing over a prompt at this moment was stopped. */
  watch(): () => boolean {
    this.#reported = null;
    const stops = this.#stops;
    const stopped = this.#leaving !== null;
    return () => stopped || stops !== this.#stops;
  }

  /** Remember a rejection already presented while ComfyUI handles this handover. */
  reported(error: unknown): void {
    if (this.#sending.size) this.#reported = error;
  }

  /** The next handover and the end of this press both release its rejection. */
  get reportedError(): unknown {
    return this.#reported;
  }

  /**
   * Press for one run once no other press is sending, so the next prompt handed over is this
   * press's own. The caller gets the press to make, and prepares and clears around it.
   */
  async alone(around: (press: () => Promise<void>) => Promise<void>): Promise<LonePress> {
    const app = this.app();
    if (!isRecord(app) || typeof app.queuePrompt !== 'function') return 'unavailable';
    const stops = this.#stops;
    while (this.#sending.size) await Promise.allSettled([...this.#sending]);
    if (stops !== this.#stops) return 'cancelled';
    await around(async () => {
      await Reflect.apply(app.queuePrompt as QueuePress, app, [0, 1]);
    });
    return 'queued';
  }

  /** Count a press as sending from the moment it is made until ComfyUI is through with it. */
  async #follow(press: () => unknown): Promise<unknown> {
    const sending = this.#start(press);
    this.#sending.add(sending);
    try {
      return await sending;
    } finally {
      this.#sending.delete(sending);
      if (!this.#sending.size) this.#reported = null;
    }
  }

  /** Start at once, or after the stopped presses unless another stop ended this one too. */
  async #start(press: () => unknown): Promise<unknown> {
    if (this.#leaving) {
      const stops = this.#stops;
      await this.#leaving;
      if (stops !== this.#stops) return false;
    }
    return await press();
  }
}
