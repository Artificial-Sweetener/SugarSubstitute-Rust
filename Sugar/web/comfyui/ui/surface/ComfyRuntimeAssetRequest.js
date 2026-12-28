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
const FIRST_PAUSE_MS = 500;
const LONGEST_PAUSE_MS = 5_000;
/** Pause between two attempts, or until the signal ends the wait. */
function pause(milliseconds, signal) {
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
export async function untilDelivered(attempt, signal, report) {
    for (let failures = 0;; failures++) {
        try {
            return await attempt();
        }
        catch (error) {
            if (signal.aborted || !(error instanceof ComfyRuntimeAssetUnavailableError))
                throw error;
            report(error);
            await pause(Math.min(FIRST_PAUSE_MS * 2 ** failures, LONGEST_PAUSE_MS), signal);
            if (signal.aborted)
                throw error;
        }
    }
}
/** Fetch installed module text and tell a delivery that failed from an answer that is wrong. */
export async function fetchComfyRuntimeText(url, request = (path, options) => fetch(path, { ...options, redirect: 'error', mode: 'same-origin' }), signal = new AbortController().signal) {
    try {
        const response = await request(url, { signal });
        if (!response.ok) {
            const failure = new Error(`Comfy runtime asset request failed with status ${response.status}.`);
            if (response.status === 408 || response.status === 429 || response.status >= 500)
                throw new ComfyRuntimeAssetUnavailableError(url, failure);
            throw failure;
        }
        return await response.text();
    }
    catch (error) {
        if (error instanceof TypeError ||
            (error instanceof DOMException && error.name === 'AbortError'))
            throw new ComfyRuntimeAssetUnavailableError(url, error);
        throw error;
    }
}
/** Recognize browser module transport failures without repeating invalid imports or evaluated code. */
export function isComfyModuleTransportFailure(error) {
    return (error instanceof TypeError &&
        /failed to fetch|error loading dynamically imported module|importing a module script failed/i.test(error.message));
}
