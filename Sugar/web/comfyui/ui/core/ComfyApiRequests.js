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
/** Send SugarCubes requests through the fetch ComfyUI's API client carries at that moment. */
import { isRecord } from '../types/common.js';
import { askComfy } from './ComfyConnectionLoss.js';
const READ_DEADLINE_MS = 15000;
/**
 * Own every SugarCubes use of the API client's fetch.
 *
 * The client's fetch is read for each request, so a transport another owner installed or restored
 * since the last request is the one that sends it.
 */
export class ComfyApiRequests {
    #client;
    /** Bind the API client; whether it can send is decided when a request is made. */
    constructor(api) {
        this.#client = isRecord(api) ? api : null;
    }
    /** Whether the API client can send a request now. */
    get available() {
        return typeof this.#client?.fetchApi === 'function';
    }
    /** Send one request with the API client as the fetch's receiver; see `askComfy` for a lost one. */
    async fetchApi(path, options, readsOnly) {
        const fetchApi = this.#client?.fetchApi;
        if (typeof fetchApi !== 'function')
            throw new TypeError('Comfy fetchApi is unavailable.');
        return await askComfy(options, () => fetchApi.call(this.#client, path, options), readsOnly);
    }
    /** Read the JSON body of a successful reply; any other reply is a failure. */
    async json(path, signal) {
        const response = await this.fetchApi(path, { signal });
        if (!isRecord(response) || response.ok !== true || typeof response.json !== 'function')
            throw new Error(`Comfy ${path} request did not return a successful response.`);
        const payload = await response.json.call(response);
        return payload;
    }
    /** Read one JSON reply, giving up on it after fifteen seconds. */
    async timedJson(path) {
        const controller = new AbortController();
        const timeout = setTimeout(() => controller.abort(new Error(`Comfy ${path} timed out after 15 seconds.`)), READ_DEADLINE_MS);
        try {
            return await this.json(path, controller.signal);
        }
        finally {
            clearTimeout(timeout);
        }
    }
}
