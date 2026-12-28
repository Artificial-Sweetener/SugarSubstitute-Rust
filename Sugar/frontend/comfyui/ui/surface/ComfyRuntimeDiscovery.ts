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
import {
  fetchComfyRuntimeText,
  untilDelivered,
  type ComfyRuntimeAssetRequester,
} from './ComfyRuntimeAssetRequest.js';

const MAXIMUM_REQUESTS = 12;
const MAXIMUM_CONCURRENCY = 2;

interface PendingRead {
  url: string;
  resolve: (source: string) => void;
  reject: (failure: unknown) => void;
}

/** Accept only a direct JS sibling of the trusted entry, with a build revision if present. */
function sibling(entry: string, url: string): boolean {
  const address = new URL(entry);
  const filename = url.slice(url.lastIndexOf('/') + 1);
  return (
    /^https?:$/.test(address.protocol) &&
    !address.username &&
    !address.password &&
    /^[\w.-]{1,160}\.js(?:\?(?:rev|v)=[\w.-]+)?$/.test(filename) &&
    url === new URL(filename, address).href
  );
}

/**
 * Retain one read per URL until replacement or explicit readiness invalidation.
 *
 * The search is bounded by what it asks for: how many files, how many at once and which. How
 * long ComfyUI takes and how much it ships are its own affair, since a start under load is slow
 * and every release is larger than the last.
 */
export class ComfyRuntimeDiscovery {
  readonly #received = new Set<string>();
  readonly #sources = new Map<string, Promise<string>>();
  readonly #waiting: PendingRead[] = [];
  readonly #active = new Set<PendingRead>();
  readonly #controller = new AbortController();
  #requests = 0;
  #peak = 0;
  #waited = false;
  #stopped: Error | null = null;

  /** Use the installed transport by default and retain the same cancellation signal for all reads. */
  constructor(
    readonly entry: string,
    private readonly request?: ComfyRuntimeAssetRequester,
    private readonly logger: Pick<Console, 'warn'> = console,
  ) {}

  /** Share a complete response or its rejection, including work queued behind another operation. */
  readonly read = (url: string): Promise<string> => {
    if (this.#stopped) return Promise.reject(this.#stopped);
    if (!sibling(this.entry, url)) return Promise.reject(new Error('Untrusted Comfy asset URL.'));
    const known = this.#sources.get(url);
    if (known) return known;
    if (this.#requests >= MAXIMUM_REQUESTS) {
      return Promise.reject(new Error('Comfy discovery request limit exceeded.'));
    }
    this.#requests++;
    const pending = new Promise<string>((resolve, reject) => {
      this.#waiting.push({ url, resolve, reject });
    });
    this.#sources.set(url, pending);
    this.#pump();
    return pending;
  };

  /** Wait out a delivery ComfyUI drops while this generation lasts; report the first one. */
  deliver<Value>(attempt: () => Promise<Value>): Promise<Value> {
    return untilDelivered(attempt, this.#controller.signal, (error) => {
      if (this.#waited) return;
      this.#waited = true;
      this.logger.warn('SugarCubes asks again for a ComfyUI file that did not arrive.', {
        error,
        url: error.url,
      });
    });
  }

  /** Only a completed read in this generation can confer provenance on an asset or registry. */
  received(url: string): boolean {
    return this.#received.has(url);
  }

  /** Expose aggregate counters without retaining request bodies in diagnostics. */
  cost() {
    return { requests: this.#requests, peak: this.#peak, reason: this.#stopped?.message };
  }

  /** Cancel waiting and active reads together and release source buffers. */
  retire(): void {
    this.#stop(new Error('Comfy discovery retired.'));
  }

  /** Start waiting reads while fewer than the allowed number are under way. */
  #pump(): void {
    while (!this.#stopped && this.#active.size < MAXIMUM_CONCURRENCY) {
      const next = this.#waiting.shift();
      if (!next) return;
      this.#active.add(next);
      this.#peak = Math.max(this.#peak, this.#active.size);
      void this.#load(next);
    }
  }

  /** Keep failed reads distinct from missing exports and ignore superseded results. */
  async #load(job: PendingRead): Promise<void> {
    try {
      const source = await this.deliver(() =>
        fetchComfyRuntimeText(job.url, this.request, this.#controller.signal),
      );
      if (this.#stopped) return;
      this.#received.add(job.url);
      job.resolve(source);
    } catch (error: unknown) {
      job.reject(error);
    } finally {
      this.#active.delete(job);
      this.#pump();
    }
  }

  /** Reject every outstanding consumer before allowing another generation to bind. */
  #stop(error: Error): void {
    if (this.#stopped) return;
    this.#stopped = error;
    this.#controller.abort();
    for (const job of [...this.#active, ...this.#waiting]) job.reject(error);
    this.#active.clear();
    this.#waiting.length = 0;
    this.#sources.clear();
    this.#received.clear();
  }
}

interface InstalledRuntime {
  app: unknown;
  release(): void;
  session: ComfyRuntimeDiscovery;
}

const installed = new WeakMap<Document, InstalledRuntime>();

/** Retire the previous document generation before another request can publish a result. */
export function retireComfyRuntimeDiscovery(document: Document): void {
  installed.get(document)?.release();
  installed.delete(document);
}

/** Scope private module reads to the owning page's installed module script and application. */
export function comfyRuntimeDiscovery(document: Document): ComfyRuntimeDiscovery {
  const entry = findComfyFrontendEntry(document);
  const root = vueMountById(document);
  const app = root && mountedVueApplication(root);
  const previous = installed.get(document);
  if (
    document !== globalThis.document ||
    document.defaultView !== globalThis.window ||
    !entry ||
    !Array.from(document.scripts).some(
      (script) => script.type === 'module' && script.src === entry,
    ) ||
    new URL(entry).origin !== document.location.origin ||
    new URL('.', entry).href !== new URL('./assets/', document.baseURI).href ||
    !sibling(entry, entry)
  ) {
    retireComfyRuntimeDiscovery(document);
    throw new Error('Untrusted Comfy entry module.');
  }
  if (previous?.session.entry === entry && previous.app === app) return previous.session;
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
