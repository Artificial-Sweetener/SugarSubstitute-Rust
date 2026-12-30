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
/** Have the host load the page again when parts of it did not arrive while ComfyUI was away. */
import type { BackendState, BackendWatcher, RunningControls } from './HostBackendLink.js';

/**
 * Follow what the page lost and when ComfyUI is back.
 *
 * A part that did not arrive leaves an error in place of a field and is never asked for again, so
 * only a new page has it. The page is loaded again once its connection has returned and the host
 * offers it. A part missing from a page that never lost its connection is not coming with another
 * page either, so it asks for none.
 */
export class LostPartReload implements BackendWatcher {
  #lost = false;
  #returned = false;
  #connected = true;
  #reload: RunningControls['reload'] = null;

  /** A part the page asked for did not arrive. */
  lost(): void {
    this.#lost = true;
    this.#settle();
  }

  /** The page lost its connection to ComfyUI or has it again. */
  connection(connected: boolean): void {
    this.#connected = connected;
    this.#returned ||= connected;
    this.#settle();
  }

  /** Take the reload the host offers for its current ComfyUI; it offers none while that is away. */
  state(_state: BackendState, _retry: () => boolean, controls: RunningControls): void {
    this.#reload = controls.reload;
    this.#settle();
  }

  /** The host is gone and with it what it offered. */
  disconnected(): void {
    this.#reload = null;
  }

  /** Ask once per offer. One the host could not take now is kept for the next change. */
  #settle(): void {
    if (this.#lost && this.#returned && this.#connected && this.#reload?.()) this.#reload = null;
  }
}
