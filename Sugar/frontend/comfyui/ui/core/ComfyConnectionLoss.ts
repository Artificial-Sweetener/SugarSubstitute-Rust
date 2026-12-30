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
/** Decide what becomes of a request whose connection ends before ComfyUI has answered it. */

/** One lost connection says nothing about ComfyUI; three in a row mean that it is not there. */
const CONNECTIONS = 3;

/** ComfyUI gave no answer: every connection to it was refused or ended. */
export class ComfyUnreachable extends Error {
  override readonly name = 'ComfyUnreachable';

  constructor(cause: unknown) {
    super('ComfyUI could not be reached.', { cause });
  }
}

/** Whether the method alone says that a request changes nothing. */
function isRead(options: RequestInit | undefined): boolean {
  const method = (options?.method ?? 'GET').toUpperCase();
  return method === 'GET' || method === 'HEAD';
}

/**
 * Send one request to ComfyUI, and send one that only reads again when its connection ends.
 *
 * `send` starts the request with `options` each time. Browsers report a refused or ended connection
 * as a `TypeError`; an answer of any status and a request its owner aborts are left alone. A
 * request that changes something is never sent twice, because ComfyUI may already have done it. A
 * read that needs a request body says so with `readsOnly`.
 */
export async function askComfy<Reply>(
  options: RequestInit | undefined,
  send: () => Promise<Reply>,
  readsOnly = isRead(options),
): Promise<Reply> {
  const connections = readsOnly ? CONNECTIONS : 1;
  for (let used = 1; ; used++) {
    try {
      return await send();
    } catch (error: unknown) {
      if (!(error instanceof TypeError) || options?.signal?.aborted) throw error;
      if (used === connections) throw new ComfyUnreachable(error);
    }
  }
}
