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
/** Ask ComfyUI again for what it did not deliver, however long it stays away. */

/** No usable answer came: ComfyUI is away or restarting, or the browser dropped the request. */
export class UndeliveredRequestError extends Error {
  /** Keep the browser's own failure as the cause. */
  constructor(message = 'ComfyUI did not answer.', options?: ErrorOptions) {
    super(message, options);
    this.name = 'UndeliveredRequestError';
  }
}

const FIRST_PAUSE_MS = 500;
const LONGEST_PAUSE_MS = 5_000;

/** Pause between two attempts, or until the signal ends the wait. */
function pause(milliseconds: number, signal: AbortSignal): Promise<void> {
  return new Promise((resolve) => {
    const end = () => {
      clearTimeout(timer);
      signal.removeEventListener('abort', end);
      resolve();
    };
    const timer = setTimeout(end, milliseconds);
    signal.addEventListener('abort', end, { once: true });
  });
}

/**
 * Repeat a delivery ComfyUI did not complete until it does or the signal ends it.
 *
 * A browser drops requests under way whenever a network adapter of the computer changes, even
 * those to the computer itself, and nothing else in the page tells of it. A slow answer is no
 * failure, so nothing here watches a clock.
 */
export async function untilDelivered<Value>(
  attempt: () => Promise<Value>,
  signal: AbortSignal,
  report: (error: UndeliveredRequestError) => void,
): Promise<Value> {
  for (let failures = 0; ; failures++) {
    try {
      return await attempt();
    } catch (error: unknown) {
      if (signal.aborted || !(error instanceof UndeliveredRequestError)) throw error;
      report(error);
      await pause(Math.min(FIRST_PAUSE_MS * 2 ** failures, LONGEST_PAUSE_MS), signal);
      if (signal.aborted) throw error;
    }
  }
}
