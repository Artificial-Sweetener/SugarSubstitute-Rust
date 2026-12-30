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
/** Validate the shared root-configuration contract at the browser transport boundary. */
import { backendFailure } from '../core/BackendFailure.js';
import { isRecord } from '../types/common.js';
import type { ModelApiFetch } from './ModelApiTransport.js';

export interface ModelRootStatus {
  readonly defaultModelRoot: string;
  readonly configuredModelRoot: string | null;
  readonly activeModelRoot: string;
  readonly usesDefault: boolean;
  readonly restartRequired: boolean;
}

/** Reject malformed configuration responses instead of manufacturing a folder selection. */
export function decodeModelRootStatus(value: unknown): ModelRootStatus {
  if (
    !isRecord(value) ||
    value.schemaVersion !== 1 ||
    typeof value.defaultModelRoot !== 'string' ||
    typeof value.activeModelRoot !== 'string' ||
    !(value.configuredModelRoot === null || typeof value.configuredModelRoot === 'string') ||
    typeof value.usesDefault !== 'boolean' ||
    typeof value.restartRequired !== 'boolean' ||
    value.usesDefault !== (value.configuredModelRoot === null)
  )
    throw new Error('The model-folder configuration response is invalid.');
  return {
    defaultModelRoot: value.defaultModelRoot,
    configuredModelRoot: value.configuredModelRoot,
    activeModelRoot: value.activeModelRoot,
    usesDefault: value.usesDefault,
    restartRequired: value.restartRequired,
  };
}

/** Keep configuration requests independent of picker mounts and current workflow selection. */
export class ModelRootClient {
  readonly #fetch: ModelApiFetch;

  /** Bind the host-addressed fetch adapter. */
  constructor(fetchApi: ModelApiFetch) {
    this.#fetch = fetchApi;
  }

  /** Read active and next-launch model folder selections. */
  load(): Promise<ModelRootStatus> {
    return this.#request();
  }

  /** Ask the shared backend owner to persist a deliberate next-launch selection. */
  configure(path: string | null): Promise<ModelRootStatus> {
    return this.#request({
      method: 'PUT',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ mode: path === null ? 'default' : 'custom', path }),
    });
  }

  /** Wait as long as ComfyUI needs for a read, bound every change, and keep the server's own words. */
  async #request(options?: RequestInit): Promise<ModelRootStatus> {
    const controller = new AbortController();
    const timeout = options && window.setTimeout(() => controller.abort(), 20000);
    try {
      const response = await this.#fetch('/sugarcubes/v1/models/root', {
        ...options,
        signal: controller.signal,
      });
      const payload: unknown = await response.json();
      if (!response.ok)
        throw new Error(
          backendFailure(payload).text || 'Model-folder configuration is unavailable.',
        );
      return decodeModelRootStatus(payload);
    } catch (error: unknown) {
      if (controller.signal.aborted)
        throw new Error('The model-folder request timed out.', { cause: error });
      throw error;
    } finally {
      window.clearTimeout(timeout);
    }
  }
}
