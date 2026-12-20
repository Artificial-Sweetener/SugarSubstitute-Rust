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
/** Charge installed source reads once across all projections of one Comfy application. */
import { comfyRuntimeReadiness } from '../core/ComfyRuntimeReadiness.js';
import { mountedVueApplication, vueMountById } from '../core/ComfyVueMount.js';
import { findComfyFrontendEntry } from './ComfyFrontendModuleGraph.js';
import { fetchComfyRuntimeText, } from './ComfyRuntimeAssetRequest.js';
const MAXIMUM_REQUESTS = 12;
const MAXIMUM_BYTES = 3_960_000;
const MAXIMUM_CONCURRENCY = 2;
const MAXIMUM_ACTIVE_MS = 3_250;
/** Accept only a direct JS sibling of the trusted entry, with a build revision if present. */
function sibling(entry, url) {
    const address = new URL(entry);
    const filename = url.slice(url.lastIndexOf('/') + 1);
    return (/^https?:$/.test(address.protocol) &&
        !address.username &&
        !address.password &&
        /^[\w.-]{1,160}\.js(?:\?(?:rev|v)=[\w.-]+)?$/.test(filename) &&
        url === new URL(filename, address).href);
}
/** Retain one bounded read per URL until replacement or explicit readiness invalidation. */
export class ComfyRuntimeDiscovery {
    entry;
    request;
    #received = new Set();
    #sources = new Map();
    #waiting = [];
    #active = new Set();
    #controller = new AbortController();
    #spent = 0;
    #started = 0;
    #timer;
    #requests = 0;
    #bytes = 0;
    #peak = 0;
    #stopped = null;
    /** Use the installed transport by default and retain the same cancellation signal for all reads. */
    constructor(entry, request) {
        this.entry = entry;
        this.request = request;
    }
    /** Share a complete response or its rejection, including work queued behind another operation. */
    read = (url) => {
        if (this.#stopped)
            return Promise.reject(this.#stopped);
        if (!sibling(this.entry, url))
            return Promise.reject(new Error('Untrusted Comfy asset URL.'));
        const known = this.#sources.get(url);
        if (known)
            return known;
        if (this.#requests >= MAXIMUM_REQUESTS) {
            return Promise.reject(new Error('Comfy discovery request limit exceeded.'));
        }
        this.#requests++;
        const pending = new Promise((resolve, reject) => {
            this.#waiting.push({ url, resolve, reject });
        });
        this.#sources.set(url, pending);
        this.#pump();
        return pending;
    };
    /** Only a completed read in this generation can confer provenance on an asset or registry. */
    received(url) {
        return this.#received.has(url);
    }
    /** Expose aggregate counters without retaining request bodies in diagnostics. */
    cost() {
        return {
            requests: this.#requests,
            bytes: this.#bytes,
            peak: this.#peak,
            elapsed: this.#elapsed(),
            reason: this.#stopped?.message,
        };
    }
    /** Cancel waiting and active reads together and release source buffers. */
    retire() {
        this.#stop(new Error('Comfy discovery retired.'));
    }
    /** Charge overlapping requests once, excluding idle time between separate feature activations. */
    #elapsed() {
        return this.#spent + (this.#timer === undefined ? 0 : performance.now() - this.#started);
    }
    /** Start bounded work under one deadline, including time spent waiting for a connection. */
    #pump() {
        if (this.#stopped || !this.#waiting.length)
            return;
        if (this.#timer === undefined) {
            this.#started = performance.now();
            this.#timer = setTimeout(() => this.#deadline(), MAXIMUM_ACTIVE_MS - this.#spent);
        }
        while (this.#active.size < MAXIMUM_CONCURRENCY && this.#waiting.length) {
            const next = this.#waiting.shift();
            if (!next)
                return;
            this.#active.add(next);
            this.#peak = Math.max(this.#peak, this.#active.size);
            void this.#load(next);
        }
    }
    /** Keep failed reads distinct from missing exports and ignore superseded results. */
    async #load(job) {
        try {
            const source = await fetchComfyRuntimeText(job.url, this.request, {
                signal: this.#controller.signal,
                charge: (size) => {
                    if (this.#stopped)
                        throw this.#stopped;
                    if (size > MAXIMUM_BYTES - this.#bytes) {
                        const error = new Error('Comfy discovery byte limit exceeded.');
                        this.#stop(error);
                        throw error;
                    }
                    this.#bytes += size;
                },
            });
            if (this.#stopped)
                return;
            if (this.#elapsed() >= MAXIMUM_ACTIVE_MS)
                return this.#deadline();
            this.#received.add(job.url);
            job.resolve(source);
        }
        catch (error) {
            job.reject(error);
        }
        finally {
            this.#active.delete(job);
            if (!this.#active.size && !this.#waiting.length)
                this.#pause();
            this.#pump();
        }
    }
    /** Release the deadline when no acquisition remains active. */
    #pause() {
        this.#spent = this.#elapsed();
        clearTimeout(this.#timer);
        this.#timer = undefined;
    }
    /** Reject even a transport that failed to honor its abort signal. */
    #deadline() {
        this.#stop(new Error('Comfy discovery deadline exceeded.'));
    }
    /** Reject every outstanding consumer before allowing another generation to bind. */
    #stop(error) {
        if (this.#stopped)
            return;
        this.#stopped = error;
        this.#pause();
        this.#controller.abort();
        for (const job of [...this.#active, ...this.#waiting])
            job.reject(error);
        this.#active.clear();
        this.#waiting.length = 0;
        this.#sources.clear();
        this.#received.clear();
    }
}
const installed = new WeakMap();
/** Retire the previous document generation before another request can publish a result. */
export function retireComfyRuntimeDiscovery(document) {
    installed.get(document)?.release();
    installed.delete(document);
}
/** Scope private module reads to the owning page's installed module script and application. */
export function comfyRuntimeDiscovery(document) {
    const entry = findComfyFrontendEntry(document);
    const root = vueMountById(document);
    const app = root && mountedVueApplication(root);
    const previous = installed.get(document);
    if (document !== globalThis.document ||
        document.defaultView !== globalThis.window ||
        !entry ||
        !Array.from(document.scripts).some((script) => script.type === 'module' && script.src === entry) ||
        new URL(entry).origin !== document.location.origin ||
        new URL('.', entry).href !== new URL('./assets/', document.baseURI).href ||
        !sibling(entry, entry)) {
        retireComfyRuntimeDiscovery(document);
        throw new Error('Untrusted Comfy entry module.');
    }
    if (previous?.session.entry === entry && previous.app === app)
        return previous.session;
    retireComfyRuntimeDiscovery(document);
    const session = new ComfyRuntimeDiscovery(entry);
    const signal = comfyRuntimeReadiness(document);
    const release = () => {
        signal.removeEventListener('abort', release);
        session.retire();
        installed.delete(document);
    };
    signal.addEventListener('abort', release, { once: true });
    installed.set(document, { session, app, release });
    return session;
}
