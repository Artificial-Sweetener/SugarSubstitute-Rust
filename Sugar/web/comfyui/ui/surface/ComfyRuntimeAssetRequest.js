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
/** Distinguish temporary installed-asset transport failures from incompatible native components. */
/** Preserve the request context and underlying network failure for recovery and diagnostics. */
export class ComfyRuntimeAssetUnavailableError extends Error {
    url;
    /** Identify one unavailable installed asset without misclassifying renderer compatibility. */
    constructor(url, cause) {
        super('Waiting for the ComfyUI connection to load native controls.', { cause });
        this.url = url;
        this.name = 'ComfyRuntimeAssetUnavailableError';
    }
}
const REQUEST_BOUND_MS = 5_000;
const HEARTBEAT_MS = 125;
/**
 * Charge overlapping reads once, while the page is responsive enough to consume replies.
 * A delayed heartbeat counts for at most two ticks. The independent elapsed-time limit
 * stops a repeatedly stalled page on the first turn after twice the active budget.
 */
export class ActiveTransportBudget {
    limit;
    expire;
    #charged = 0;
    #wall = 0;
    #last = 0;
    #timer;
    constructor(limit, expire) {
        this.limit = limit;
        this.expire = expire;
    }
    /** Include the current partial tick without charging it twice. */
    get elapsed() {
        return this.#charged + Math.min(this.#interval(), 2 * HEARTBEAT_MS);
    }
    /** Check arrivals as well as timer turns, since either can be first after a freeze. */
    get expired() {
        return this.elapsed >= this.limit || this.#wall + this.#interval() >= 2 * this.limit;
    }
    /** New parallel requests share the running clock. */
    resume() {
        if (this.#timer !== undefined)
            return;
        if (this.expired)
            return this.expire();
        this.#last = performance.now();
        this.#timer = setTimeout(() => {
            this.pause();
            this.resume();
        }, Math.min(HEARTBEAT_MS, this.limit - this.#charged, 2 * this.limit - this.#wall));
    }
    /** Retain the charge across idle periods between feature activations. */
    pause() {
        if (this.#timer === undefined)
            return;
        const interval = this.#interval();
        this.#wall += interval;
        this.#charged += Math.min(interval, 2 * HEARTBEAT_MS);
        clearTimeout(this.#timer);
        this.#timer = undefined;
    }
    #interval() {
        return this.#timer === undefined ? 0 : performance.now() - this.#last;
    }
}
function abortAfterResponsiveTime(controller) {
    const budget = new ActiveTransportBudget(REQUEST_BOUND_MS, () => controller.abort());
    budget.resume();
    return () => budget.pause();
}
/** Account for decoded bytes before retaining each chunk, including overlapping responses. */
async function readBoundedBody(response, charge) {
    if (!response.body) {
        const text = await response.text();
        charge(new Blob([text]).size);
        return text;
    }
    const reader = response.body.getReader();
    const decoder = new TextDecoder('utf-8', { fatal: true });
    let text = '';
    try {
        for (;;) {
            const chunk = await reader.read();
            if (chunk.done)
                return text + decoder.decode();
            charge(chunk.value.byteLength);
            text += decoder.decode(chunk.value, { stream: true });
        }
    }
    catch (error) {
        void reader.cancel().catch(() => undefined);
        throw error;
    }
    finally {
        reader.releaseLock();
    }
}
/** Fetch installed module text with a bounded request and explicit transport classification. */
export async function fetchComfyRuntimeText(url, request = (path, options) => fetch(path, { ...options, redirect: 'error', mode: 'same-origin' }), session) {
    const controller = new AbortController();
    if (session?.signal.aborted)
        throw new DOMException('Discovery retired.', 'AbortError');
    const release = session ? null : abortAfterResponsiveTime(controller);
    try {
        const response = await request(url, { signal: session?.signal ?? controller.signal });
        if (!response.ok) {
            const failure = new Error(`Comfy runtime asset request failed with status ${response.status}.`);
            if (response.status === 408 || response.status === 429 || response.status >= 500)
                throw new ComfyRuntimeAssetUnavailableError(url, failure);
            throw failure;
        }
        return await (session ? readBoundedBody(response, session.charge) : response.text());
    }
    catch (error) {
        if (error instanceof TypeError ||
            (error instanceof DOMException && error.name === 'AbortError'))
            throw new ComfyRuntimeAssetUnavailableError(url, error);
        throw error;
    }
    finally {
        release?.();
    }
}
/** Recognize browser module transport failures without retrying invalid imports or evaluated code. */
export function isComfyModuleTransportFailure(error) {
    return (error instanceof TypeError &&
        /failed to fetch|error loading dynamically imported module|importing a module script failed/i.test(error.message));
}
