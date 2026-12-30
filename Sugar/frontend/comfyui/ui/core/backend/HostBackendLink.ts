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
 * Follow the ComfyUI a host runs through the `sugarcubes.backend` protocol
 * (`integrations/contracts/backend.schema.json`), and ask the host to start it again.
 *
 * The page sends `watch` once the host lists the protocol; the host answers with a state and sends
 * a new one whenever it changes. Every host message is admitted through the generated guard before
 * it is read. Starting ComfyUI again is the host's decision: the page only asks, naming the state
 * it was shown.
 */
import {
  NativePanelAnnouncements,
  nativePanelCapacityRefused,
} from '../embedded/NativePanelCapacity.js';
import {
  isBackendStateMessage,
  type BackendClientMessage,
  type BackendStatus,
} from '../embedded/BackendRuntime.js';

/** Protocol identifier shared with desktop hosts. */
export const BACKEND_PROTOCOL = 'sugarcubes.backend';

/** How the backend stands, and the revision that names this state to the host. */
export interface BackendState {
  readonly status: BackendStatus;
  readonly revision: number;
}

/** The host transport slice the link needs; it grants no host authority. */
export interface BackendLinkTransport {
  readonly session: string;
  send(message: BackendClientMessage): void;
  subscribe(receive: (value: unknown) => void): () => void;
}

/** Actions advertised for the current running lease. */
export interface RunningControls {
  readonly reload: (() => boolean) | null;
  readonly restart: (() => boolean) | null;
}

export interface BackendWatcher {
  state(state: BackendState, retry: () => boolean, controls: RunningControls): void;
  disconnected?(): void;
}

/** Inform several watchers in this order. */
export function backendWatchers(...watchers: readonly BackendWatcher[]): BackendWatcher {
  return {
    state: (...news) => {
      for (const watcher of watchers) watcher.state(...news);
    },
    disconnected: () => {
      for (const watcher of watchers) watcher.disconnected?.();
    },
  };
}

/** Keep one watcher informed of the host's backend, newest state only. */
export class HostBackendLink {
  #stop: (() => void) | null = null;
  #revision = -1;
  #disposed = false;

  readonly #announcements = new NativePanelAnnouncements<BackendClientMessage>(
    (message) => this.transport.send(message),
    (error) => {
      this.report(error);
      this.dispose();
    },
  );

  constructor(
    private readonly transport: BackendLinkTransport,
    private readonly watcher: BackendWatcher,
    private readonly report: (error: unknown) => void,
    private readonly capabilities: { readonly reload: boolean; readonly restart: boolean } = {
      reload: false,
      restart: false,
    },
  ) {}

  /** Listen before asking the host to watch, so its synchronous answer cannot be lost. */
  start(): void {
    if (this.#stop || this.#disposed) return;
    this.#stop = this.transport.subscribe((value) => this.#receive(value));
    this.#send({ ...this.#envelope(), type: 'watch' });
  }

  /** Stop listening. */
  dispose(): void {
    this.#announcements.dispose();
    this.#disposed = true;
    this.#stop?.();
    this.#stop = null;
    this.watcher.disconnected?.();
  }

  #envelope() {
    return { protocol: BACKEND_PROTOCOL, version: 1, session: this.transport.session } as const;
  }

  #receive(value: unknown): void {
    if (!isBackendStateMessage(value) || value.session !== this.transport.session) return;
    // An answer to a repeated watch repeats a state already heard.
    if (value.revision <= this.#revision) return;
    this.#revision = value.revision;
    const { revision, status } = value;
    try {
      const command = (type: 'reload' | 'restart') => {
        if (status !== 'running' || !this.capabilities[type]) return null;
        return () => {
          return (
            revision === this.#revision &&
            this.#send(
              type === 'restart'
                ? { ...this.#envelope(), version: 2, type, revision, scope: 'owned' }
                : { ...this.#envelope(), version: 2, type, revision },
            )
          );
        };
      };
      this.watcher.state(
        { status, revision },
        () => {
          return (
            revision === this.#revision &&
            status === 'retry-ready' &&
            revision > 0 &&
            this.#send({ ...this.#envelope(), type: 'retry', revision })
          );
        },
        { reload: command('reload'), restart: command('restart') },
      );
    } catch (error: unknown) {
      this.report(error);
    }
  }

  /** Send one message; a transport failure retires the link and is reported once. */
  #send(message: BackendClientMessage): boolean {
    if (this.#disposed) return false;
    if (message.type === 'watch') {
      this.#announcements.publish('watch', message);
      return true;
    }
    try {
      this.transport.send(message);
      return true;
    } catch (error: unknown) {
      if (!nativePanelCapacityRefused(error)) {
        this.report(error);
        this.dispose();
      }
      return false;
    }
  }
}
