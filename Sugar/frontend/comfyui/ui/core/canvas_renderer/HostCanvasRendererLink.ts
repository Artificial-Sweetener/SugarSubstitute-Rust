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
 * Tell a host which device the person chose for its canvas, and learn what it offers, through
 * the `sugarcubes.canvas-renderer` protocol (`integrations/contracts/canvas-renderer.schema.json`).
 *
 * The page keeps the choice. It tells the host as the link starts, which is before the page first
 * uses the canvas, and again whenever the choice changes; then it asks what the host offers. Every
 * host message is admitted through the generated guard before it is read. Which device draws is
 * the host's decision: the page only states a preference.
 */
import { NativePanelAnnouncements } from '../embedded/NativePanelCapacity.js';
import {
  isCanvasRendererStateMessage,
  type CanvasRendererClientMessage,
} from '../embedded/CanvasRendererRuntime.js';

/** Protocol identifier shared with desktop hosts. */
export const CANVAS_RENDERER_PROTOCOL = 'sugarcubes.canvas-renderer';
/** The preference that leaves the device to the host. */
export const HOST_CHOSEN_RENDERER = 'default';

/** One device the host can draw the canvas on. */
export interface CanvasRendererChoice {
  readonly value: string;
  readonly name: string;
}

/** What the host offers and what its canvas is drawing with. */
export interface CanvasRendererState {
  readonly active: string;
  /** The host's reason for drawing in software instead of the device asked for, or empty. */
  readonly fallback: string;
  readonly choices: readonly CanvasRendererChoice[];
}

/** The owner of the person's choice: read at start, followed for changes, shown the host's state. */
export interface CanvasRendererPreferences {
  read(): string;
  subscribe(listener: (value: string) => void): () => void;
  present(state: CanvasRendererState): void;
  dispose(): void;
}

/** The host transport slice the link needs; it grants no host authority. */
export interface CanvasRendererLinkTransport {
  readonly session: string;
  send(message: CanvasRendererClientMessage): void;
  subscribe(receive: (value: unknown) => void): () => void;
}

/** Keep the host told of the choice and the choice's owner shown the host's newest state. */
export class HostCanvasRendererLink {
  #stops: (() => void)[] = [];
  #revision = -1;
  #started = false;
  #disposed = false;
  /** What waits for the host to have heard the preference; null once it has, or cannot. */
  #waiting: (() => void)[] | null = [];

  readonly #announcements = new NativePanelAnnouncements<CanvasRendererClientMessage>(
    (message) => this.transport.send(message),
    (error) => {
      this.report(error);
      this.dispose();
    },
  );

  constructor(
    private readonly transport: CanvasRendererLinkTransport,
    private readonly preferences: CanvasRendererPreferences,
    private readonly report: (error: unknown) => void,
  ) {}

  /** State the preference first, so the host has it before the canvas is used; then watch. */
  start(): void {
    if (this.#started || this.#disposed) return;
    this.#started = true;
    this.#stops.push(this.transport.subscribe((value) => this.#receive(value)));
    this.#prefer(this.preferences.read());
    this.#stops.push(this.preferences.subscribe((value) => this.#prefer(value)));
    this.#send({ ...this.#envelope(), type: 'watch' });
  }

  /**
   * Run `proceed` once the host has heard the preference. The bridge carries the preference and
   * canvas requests on separate lanes, so only the host's answer proves the order: its first
   * state follows the preference and the watch that asked for it. A link that ended, or could
   * not send, keeps nothing waiting.
   */
  afterStated(proceed: () => void): void {
    if (this.#waiting) this.#waiting.push(proceed);
    else proceed();
  }

  #release(): void {
    const waiting = this.#waiting;
    this.#waiting = null;
    for (const proceed of waiting ?? []) {
      try {
        proceed();
      } catch (error: unknown) {
        this.report(error);
      }
    }
  }

  /** Stop listening and withdraw what the choice's owner shows for this host. */
  dispose(): void {
    this.#announcements.dispose();
    if (this.#disposed) return;
    this.#disposed = true;
    this.#release();
    for (const stop of this.#stops.splice(0)) stop();
    this.preferences.dispose();
  }

  #envelope() {
    return {
      protocol: CANVAS_RENDERER_PROTOCOL,
      version: 1,
      session: this.transport.session,
    } as const;
  }

  #prefer(value: string): void {
    this.#send({ ...this.#envelope(), type: 'preference', value });
  }

  #receive(value: unknown): void {
    if (!isCanvasRendererStateMessage(value) || value.session !== this.transport.session) return;
    // An answer to a repeated watch repeats a state already heard.
    if (value.revision <= this.#revision) return;
    this.#revision = value.revision;
    this.#release();
    try {
      this.preferences.present({
        active: value.active,
        fallback: value.fallback,
        choices: value.choices,
      });
    } catch (error: unknown) {
      this.report(error);
    }
  }

  /** Send one message; a transport failure retires the link and is reported once. */
  #send(message: CanvasRendererClientMessage): void {
    if (this.#disposed) return;
    this.#announcements.publish(message.type, message);
  }
}
