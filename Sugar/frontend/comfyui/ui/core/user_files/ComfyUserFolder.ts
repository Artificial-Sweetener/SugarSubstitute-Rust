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
 * One folder inside the Comfy user's own folder, reached through ComfyUI's per-user file routes
 * (`/userdata`), which apply the host's user headers and keep every path inside that folder.
 */
import { ComfyUserFileTransport } from './ComfyUserFileTransport.js';
import { isRecord } from '../../types/common.js';

/** The part of a fetch response this adapter reads. */
export interface UserFileResponse {
  readonly ok?: boolean;
  readonly status?: number;
  json(): Promise<unknown>;
  text(): Promise<string>;
}
export type UserFileFetch = (path: string, options?: RequestInit) => Promise<UserFileResponse>;

/** One listed file: its path inside the folder and a stamp that changes with its contents. */
export interface UserFileEntry {
  readonly path: string;
  readonly stamp: string;
}

/** Name one kind of file in error messages, such as "wildcard file". */
export class ComfyUserFolder extends ComfyUserFileTransport<UserFileResponse> {
  constructor(
    fetchApi: UserFileFetch,
    /** The folder inside the user's folder, such as `sugar/wildcards`. */
    folder: string,
    private readonly noun: string,
  ) {
    super(fetchApi, folder, 30_000);
  }

  /** Every file under the folder; a folder that does not exist yet holds none. */
  async list(): Promise<readonly UserFileEntry[]> {
    return this.listUserFiles(async (response) => {
      if (response.status === 404) return [];
      if (!response.ok)
        throw new Error(
          `The ${this.noun} folder could not be listed (${String(response.status)}).`,
        );
      const entries: unknown = await response.json();
      if (!Array.isArray(entries)) throw new Error(`The ${this.noun} folder listing is invalid.`);
      return entries.flatMap((entry: unknown) =>
        isRecord(entry) && typeof entry.path === 'string'
          ? [{ path: entry.path, stamp: `${String(entry.modified)}:${String(entry.size)}` }]
          : [],
      );
    });
  }

  /** One file's text; null when it does not exist. */
  async read(path: string): Promise<string | null> {
    return this.readFile(path, async (response) => {
      if (response.status === 404) return null;
      if (!response.ok)
        throw new Error(`The ${this.noun} could not be read (${String(response.status)}).`);
      return await response.text();
    });
  }

  /** Create a file with the given text, never replacing one that exists. */
  async create(path: string, text: string): Promise<'created' | 'exists'> {
    const response = await this.writeFile(path, text, 'text/plain; charset=utf-8', false);
    if (response.status === 409) return 'exists';
    if (!response.ok)
      throw new Error(`The ${this.noun} could not be created (${String(response.status)}).`);
    return 'created';
  }

  /** Replace a file's text, creating the file when it does not exist. */
  async write(path: string, text: string): Promise<void> {
    const response = await this.writeFile(path, text, 'text/plain; charset=utf-8', true);
    if (!response.ok)
      throw new Error(`The ${this.noun} could not be saved (${String(response.status)}).`);
  }

  /** Rename a file inside the folder, never replacing one that exists. */
  async rename(from: string, to: string): Promise<'renamed' | 'exists' | 'missing'> {
    const response = await this.moveFile(from, to);
    if (response.status === 409) return 'exists';
    if (response.status === 404) return 'missing';
    if (!response.ok)
      throw new Error(`The ${this.noun} could not be renamed (${String(response.status)}).`);
    return 'renamed';
  }

  /** Delete a file; one that is already gone counts as deleted. */
  async delete(path: string): Promise<void> {
    const response = await this.deleteFile(path);
    if (!response.ok && response.status !== 404)
      throw new Error(`The ${this.noun} could not be deleted (${String(response.status)}).`);
  }
}
