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
/** Make the reads the page needs for itself, which nobody pressed a button for. */
import type { ComfyApiEvents } from './ComfyApiEvents.js';
import { ComfyUnreachable } from './ComfyConnectionLoss.js';
import { onComfyReconnected } from './ComfyReconnection.js';

/** One read, and who hears that ComfyUI answered it with a failure. */
interface BackgroundRead {
  readonly load: () => Promise<void>;
  readonly refused: (error: unknown) => void;
}

/**
 * Own every read that fills a surface before anybody opens it.
 *
 * ComfyUI being away is no failure of the surface and nothing a person could act on, so it is
 * logged, and the read is made again when ComfyUI is back. An answer that says no is reported.
 */
export class ComfyBackgroundReads {
  readonly #owed = new Map<string, BackgroundRead>();
  readonly #logger: Pick<Console, 'warn'>;

  constructor(events: ComfyApiEvents, logger: Pick<Console, 'warn'>) {
    this.#logger = logger;
    onComfyReconnected(events, () => {
      const owed = [...this.#owed];
      this.#owed.clear();
      for (const [name, read] of owed) void this.#make(name, read);
    });
  }

  /** Make one named read now. A newer read of the same name replaces one that is still owed. */
  start(name: string, load: () => Promise<void>, refused: (error: unknown) => void): Promise<void> {
    this.#owed.delete(name);
    return this.#make(name, { load, refused });
  }

  async #make(name: string, read: BackgroundRead): Promise<void> {
    try {
      await read.load();
    } catch (error: unknown) {
      if (!(error instanceof ComfyUnreachable)) {
        read.refused(error);
        return;
      }
      this.#owed.set(name, read);
      this.#logger.warn(`SugarCubes: ${name} will be read when ComfyUI is back.`, { error });
    }
  }
}
