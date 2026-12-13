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
/** Observe settled edits on native and projected workflow fields. */
import { isWorkflowEditTarget } from '../../core/ComfyNodeCardLandmarks.js';

/** The page facilities the observation needs: its document's events and one timer. */
export interface AuthoredEditWindow {
  readonly document: Pick<Document, 'addEventListener' | 'removeEventListener'>;
  setTimeout(handler: () => void, delay: number): number;
  clearTimeout(handle: number): void;
}

/** How long input must rest before the workflow is examined, so typing is never interrupted. */
export const AUTHORED_EDIT_QUIET_MS = 250;

const EDIT_EVENTS = ['input', 'change', 'pointerup', 'keyup'] as const;
const MAX_EDIT_MS = 2000;

/** A nested Cube field may change without notifying its root graph. Bound recovery even during continuous input. */
export class AuthoredEditObservation {
  #timer: number | null = null;
  #deadline: number | null = null;
  #owner: string | null = null;
  #installed = false;

  /** Capture the workflow generation at input, before a delayed notification can cross tabs. */
  constructor(
    private readonly window: AuthoredEditWindow,
    private readonly settled: () => void,
    private readonly owner: () => string | null,
  ) {}

  /** Observe input in the capture phase, so a surface that stops propagation is still seen. */
  install(): void {
    if (this.#installed) return;
    this.#installed = true;
    for (const type of EDIT_EVENTS) this.window.document.addEventListener(type, this.#edited, true);
  }

  /** Stop observing and drop a report that has not been made. */
  dispose(): void {
    if (!this.#installed) return;
    this.#installed = false;
    for (const type of EDIT_EVENTS)
      this.window.document.removeEventListener(type, this.#edited, true);
    this.#reset();
  }

  #reset(): void {
    if (this.#timer !== null) this.window.clearTimeout(this.#timer);
    if (this.#deadline !== null) this.window.clearTimeout(this.#deadline);
    this.#timer = this.#deadline = null;
    this.#owner = null;
  }

  readonly #report = (): void => {
    const owner = this.#owner;
    this.#reset();
    if (this.#installed && owner !== null && this.owner() === owner) this.settled();
  };

  readonly #edited = (event: Event): void => {
    if (!isWorkflowEditTarget(event.target)) return;
    const owner = this.owner();
    if (this.#owner !== owner) this.#reset();
    if (owner === null) return;
    this.#owner = owner;
    this.#deadline ??= this.window.setTimeout(this.#report, MAX_EDIT_MS);
    if (this.#timer !== null) this.window.clearTimeout(this.#timer);
    this.#timer = this.window.setTimeout(this.#report, AUTHORED_EDIT_QUIET_MS);
  };
}
