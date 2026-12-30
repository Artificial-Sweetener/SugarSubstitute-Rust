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
/** Build Comfy user-file URLs and bound the configured transport at each caller's historical deadline. */

import { isRecord } from '../../types/common.js';
import { askComfy } from '../ComfyConnectionLoss.js';

/** Bind a project command or a resident file library to its current Comfy user. */
export class ComfyUserFiles<Reply> {
  readonly #api: unknown;
  readonly #user: unknown;

  constructor(
    private readonly readApi: () => unknown,
    private readonly signal?: AbortSignal,
  ) {
    const api = readApi();
    this.#api = api;
    this.#user = isRecord(api) ? api.user : undefined;
  }

  requireCurrent(): void {
    const api = this.readApi();
    if (this.signal?.aborted || api !== this.#api || !isRecord(api) || api.user !== this.#user)
      throw new Error('The file request expired. Check the current Comfy user and try again.');
  }

  async fetch(path: string, init?: RequestInit): Promise<Reply> {
    this.requireCurrent();
    const api = this.#api;
    if (!isRecord(api) || typeof api.fetchApi !== 'function')
      throw new Error('The Comfy user file API is unavailable.');
    const fetchApi = api.fetchApi as (path: string, init?: RequestInit) => Promise<Reply>;
    const response = await askComfy(init, () => fetchApi.call(api, path, init));
    this.requireCurrent();
    return response;
  }
}

/** The complete relative filename belongs to one encoded path segment. */
function encodedUserFile(folder: string, name: string): string {
  // Comfy unquotes the already routed name again. A literal escape can target a sibling.
  const path = folder + '/' + name;
  if (
    /%[\da-f]{2}/i.test(path) ||
    path.includes('\\') ||
    path.split('/').some((part) => !part || part === '.' || part === '..')
  )
    throw new Error('The file path is ambiguous in Comfy user storage.');
  return encodeURIComponent(path);
}

function comfyUserFilePath(folder: string, name: string): string {
  return '/userdata/' + encodedUserFile(folder, name);
}

/** The host fetch runs with its owning repository as the receiver and a fresh abort signal. */
export class ComfyUserFileTransport<
  Reply extends { readonly ok?: boolean; readonly status?: number; json(): Promise<unknown> },
> {
  constructor(
    private readonly fetchApi: (path: string, init?: RequestInit) => Promise<Reply>,
    readonly folder: string,
    private readonly timeoutMs: number,
    private readonly signal?: AbortSignal,
  ) {}

  /** Check the final destination before starting any related upload. */
  validatePath(name: string): void {
    encodedUserFile(this.folder, name);
  }

  /** List all entries with the metadata required by the calling repository. */
  protected listUserFiles<T>(consume: (reply: Reply) => Promise<T>): Promise<T> {
    return this.consume(
      '/userdata?' +
        new URLSearchParams({ dir: this.folder, recurse: 'true', full_info: 'true' }).toString(),
      {},
      consume,
    );
  }

  /**
   * Read current bytes even when a browser would reuse its heuristic cache for the same path.
   * A read nobody waits for passes no deadline and lets a busy ComfyUI answer when it can.
   */
  protected readFile<T>(
    name: string,
    consume: (reply: Reply) => Promise<T>,
    timeoutMs?: null,
  ): Promise<T> {
    return this.consume(
      comfyUserFilePath(this.folder, name),
      { cache: 'no-store' },
      consume,
      timeoutMs,
    );
  }

  /** Delete one file from this user's folder. */
  protected deleteFile(name: string): Promise<Reply> {
    return this.request(
      name,
      comfyUserFilePath(this.folder, name),
      { method: 'DELETE' },
      'deleted',
    );
  }

  /** Presets use the native write default. Other consumers specify their overwrite policy. */
  protected writeFile(
    name: string,
    body: string | Blob,
    type: string,
    overwrite?: boolean,
  ): Promise<Reply> {
    const file = comfyUserFilePath(this.folder, name);
    return this.request(
      name,
      overwrite === undefined ? file : file + '?overwrite=' + String(overwrite),
      {
        method: 'POST',
        headers: { 'Content-Type': type },
        body,
      },
    );
  }

  /** The source and destination are independently encoded and an existing destination wins. */
  protected moveFile(from: string, to: string): Promise<Reply> {
    const destination = encodedUserFile(this.folder, to);
    return this.request(
      to,
      comfyUserFilePath(this.folder, from) + '/move/' + destination + '?overwrite=false',
      { method: 'POST' },
    );
  }

  /** Comfy checks existence before reading uploads. Only publish via a non-replacing move. */
  protected async createFile(name: string, text: string): Promise<Reply> {
    this.validatePath(name);
    const nonce = Array.from(crypto.getRandomValues(new Uint32Array(4)), (word) =>
      word.toString(16).padStart(8, '0'),
    ).join('');
    const upload = '.sugar-' + nonce + '.pending';
    const written = await this.writeFile(upload, text, 'text/plain; charset=utf-8', false);
    if (!written.ok) throw new Error('The temporary upload failed. Check ' + upload + '.');
    const moved = await this.moveFile(upload, name);
    if (moved.status === 409) await this.deleteFile(upload);
    return moved;
  }

  private async request(
    name: string,
    path: string,
    options: RequestInit,
    acknowledgement: 'path' | 'deleted' = 'path',
  ): Promise<Reply> {
    const expected = this.folder + '/' + name;
    try {
      return await this.consume(path, options, async (reply) => {
        if (!reply.ok) {
          if (!reply.status || reply.status >= 500) throw new Error('File operation failed.');
          return reply;
        }
        if (acknowledgement === 'deleted') {
          if (reply.status !== 204) throw new Error('Unexpected deletion response.');
        } else {
          const actual = await reply.json();
          if (
            reply.status !== 200 ||
            typeof actual !== 'string' ||
            actual.replaceAll('\\', '/') !== expected
          )
            throw new Error('Unexpected file acknowledgement.');
        }
        return reply;
      });
    } catch (cause) {
      throw new Error('File change unconfirmed. Check ' + expected + ' before retrying.', {
        cause,
      });
    }
  }

  private consume<T>(
    path: string,
    options: RequestInit,
    consume: (reply: Reply) => Promise<T>,
    timeoutMs: number | null = this.timeoutMs,
  ): Promise<T> {
    return completeFileRequest(
      timeoutMs,
      (signal) => this.fetchApi(path, { ...options, signal }),
      consume,
      this.signal,
    );
  }
}

/** A single deadline, if there is one, covers headers and body, even for readers that ignore abort. */
export async function completeFileRequest<Reply, T>(
  timeoutMs: number | null,
  send: (signal: AbortSignal) => Promise<Reply>,
  consume: (reply: Reply) => Promise<T>,
  parent?: AbortSignal,
): Promise<T> {
  const controller = new AbortController();
  let timeout: ReturnType<typeof setTimeout> | undefined;
  let cancel: (() => void) | undefined;
  const expired = new Promise<never>((_, reject) => {
    cancel = () => {
      controller.abort();
      reject(new Error('The file request was aborted.'));
    };
    parent?.addEventListener('abort', cancel, { once: true });
    if (timeoutMs === null) return;
    timeout = setTimeout(() => {
      controller.abort();
      reject(new Error('The file request timed out.'));
    }, timeoutMs);
  });
  try {
    if (parent?.aborted) throw new Error('The file request was aborted.');
    const reply = await Promise.race([send(controller.signal), expired]);
    // A resolved header can win the race in the same turn as cancellation.
    if (controller.signal.aborted) return await expired;
    return await Promise.race([consume(reply), expired]);
  } finally {
    if (cancel) parent?.removeEventListener('abort', cancel);
    clearTimeout(timeout);
  }
}
