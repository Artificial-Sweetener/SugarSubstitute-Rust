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
export class ComfyUserFileTransport<Reply> {
  constructor(
    private readonly fetchApi: (path: string, init?: RequestInit) => Promise<Reply>,
    readonly folder: string,
    private readonly timeoutMs: number,
  ) {}

  /** List all entries with the metadata required by the calling repository. */
  protected listUserFiles<T>(consume: (reply: Reply) => Promise<T>): Promise<T> {
    return this.consume(
      '/userdata?' +
        new URLSearchParams({ dir: this.folder, recurse: 'true', full_info: 'true' }).toString(),
      {},
      consume,
    );
  }

  /** Read current bytes even when a browser would reuse its heuristic cache for the same path. */
  protected readFile<T>(name: string, consume: (reply: Reply) => Promise<T>): Promise<T> {
    return this.consume(comfyUserFilePath(this.folder, name), { cache: 'no-store' }, consume);
  }

  /** Delete one file from this user's folder. */
  protected deleteFile(name: string): Promise<Reply> {
    return this.request(comfyUserFilePath(this.folder, name), { method: 'DELETE' });
  }

  /** Presets use the native write default. Other consumers specify their overwrite policy. */
  protected writeFile(
    name: string,
    body: string | Blob,
    type: string,
    overwrite?: boolean,
  ): Promise<Reply> {
    const file = comfyUserFilePath(this.folder, name);
    return this.request(overwrite === undefined ? file : file + '?overwrite=' + String(overwrite), {
      method: 'POST',
      headers: { 'Content-Type': type },
      body,
    });
  }

  /** The source and destination are independently encoded and an existing destination wins. */
  protected moveFile(from: string, to: string): Promise<Reply> {
    const destination = encodedUserFile(this.folder, to);
    return this.request(
      comfyUserFilePath(this.folder, from) + '/move/' + destination + '?overwrite=false',
      { method: 'POST' },
    );
  }

  private request(path: string, options: RequestInit): Promise<Reply> {
    return this.consume(path, options, (reply) => Promise.resolve(reply));
  }

  private consume<T>(
    path: string,
    options: RequestInit,
    consume: (reply: Reply) => Promise<T>,
  ): Promise<T> {
    return completeFileRequest(
      this.timeoutMs,
      (signal) => this.fetchApi(path, { ...options, signal }),
      consume,
    );
  }
}

/** A single deadline covers headers and body, even for readers that ignore abort. */
export async function completeFileRequest<Reply, T>(
  timeoutMs: number,
  send: (signal: AbortSignal) => Promise<Reply>,
  consume: (reply: Reply) => Promise<T>,
): Promise<T> {
  const controller = new AbortController();
  let timeout: ReturnType<typeof setTimeout> | undefined;
  const expired = new Promise<never>((_, reject) => {
    timeout = setTimeout(() => {
      controller.abort();
      reject(new Error('The file request timed out.'));
    }, timeoutMs);
  });
  try {
    const reply = await Promise.race([send(controller.signal), expired]);
    if (controller.signal.aborted) throw new Error('The file request timed out.');
    return await Promise.race([consume(reply), expired]);
  } finally {
    clearTimeout(timeout);
  }
}
