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
/** One queue and worker serve the catalog's prompt editors, standalone choosers and fields. */
import type { LoraSuggestion, LoraScore } from '../../../sugarprompt/services/src/index.js';
import { isLargeLibrary } from './LibraryScale.js';
import type { ModelCatalogItem } from './ModelCatalog.js';
import { filterModelChoices, modelSearchTerms, modelSearchText } from './ModelPickerChoices.js';
import type { SearchRequest, SearchResult, SearchRow, Surface } from './ModelSearchTransport.js';

interface Projection {
  readonly revision: number;
  readonly items: readonly ModelCatalogItem[];
}
interface SearchSource extends Projection {
  resolve(position: number, match: LoraScore): LoraSuggestion;
}

interface Job {
  readonly source: Projection;
  readonly surface: Surface;
  readonly query: string;
  readonly current: () => boolean;
  readonly fallback: () => void;
  readonly finish: (rows: SearchResult) => void;
}
type Shortlist = (revision: number, term: string) => Promise<readonly string[] | null>;

/** Never send display records or rebuild unchanged rows for metadata-only updates. */
function changes(
  surface: Surface,
  previous: Projection | undefined,
  next: Projection,
): SearchRequest | null {
  const before = previous?.items ?? [];
  const reordered =
    !previous ||
    before.length !== next.items.length ||
    next.items.some((item, i) => item.id !== before[i]?.id);
  const known = reordered ? new Map(before.map((item) => [item.id, item])) : null;
  const changed: SearchRow[] = [];
  for (const [i, item] of next.items.entries()) {
    const old = known ? known.get(item.id) : before[i];
    if (
      item === old ||
      (old &&
        item.value === old.value &&
        item.title === old.title &&
        modelSearchText(item) === modelSearchText(old))
    )
      continue;
    changed.push({
      id: item.id,
      value: item.value,
      title: item.title,
      text: modelSearchText(item),
    });
  }
  if (!changed.length && !reordered) return null;
  return { surface, changed, ...(reordered ? { order: next.items.map((item) => item.id) } : {}) };
}

/**
 * Whether the server's index may shortlist a query over these models. The server indexes a large
 * library and marks the rows it holds; a list that is small, or holds no marked row, is scanned
 * in the worker, which costs less than asking.
 */
function servedByIndex(items: readonly ModelCatalogItem[]): boolean {
  return isLargeLibrary(items.length) && items.some((item) => item.searchIndexed === true);
}

/** The term the server shortlists by: the longest, when its trigram index can answer for it. */
function shortlistTerm(terms: readonly string[]): string | null {
  const longest = terms.reduce((best, term) => (term.length > best.length ? term : best), '');
  return longest.length >= 3 && longest.length <= 256 ? longest : null;
}

/** Serialize requests and discard obsolete queued input before it reaches the worker. */
export class ModelSearch {
  #worker: Worker | null = null;
  #failed = false;
  readonly #sources = new Map<Surface, Projection>();
  #active: Job | null = null;
  #waiting: Job[] = [];
  #cancelWarm: (() => void) | null = null;
  constructor(
    private readonly report: (error: unknown) => void,
    private readonly create: () => Worker = () =>
      new Worker(new URL('./ModelSearchWorker.js', import.meta.url), {
        type: 'module',
        name: 'SugarCubes model search',
      }),
    private readonly shortlist?: Shortlist,
    private readonly revision: () => number = () => -1,
  ) {}
  /** Use idle time for the first projection. An earlier search can claim it immediately. */
  warm(source: SearchSource): void {
    this.#cancelWarm?.();
    this.#cancelWarm = null;
    if (
      this.#failed ||
      (!source.items.length && !this.#worker) ||
      typeof window === 'undefined' ||
      typeof Worker === 'undefined'
    )
      return;
    const prepare = () => {
      this.#cancelWarm = null;
      this.#sync('inline', source);
    };
    if (typeof window.requestIdleCallback === 'function') {
      const id = window.requestIdleCallback(prepare, { timeout: 1200 });
      this.#cancelWarm = () => window.cancelIdleCallback(id);
    } else {
      const timer = window.setTimeout(prepare, 40);
      this.#cancelWarm = () => window.clearTimeout(timer);
    }
  }
  /** Prepare a view once per change in compatibility, order or installed items. */
  browser(surface: Exclude<Surface, 'inline'>, items: readonly ModelCatalogItem[]) {
    const source: Projection = { revision: this.revision(), items };
    return (query: string, current: () => boolean): Promise<readonly ModelCatalogItem[]> =>
      new Promise((resolve) =>
        this.#enqueue({
          source,
          surface,
          query,
          current,
          fallback: () => resolve(filterModelChoices(items, query, '')),
          finish: (hits) =>
            resolve(
              hits.map((hit) => {
                if (typeof hit !== 'number' || !items[hit]) throw Error('Invalid model position');
                return items[hit];
              }),
            ),
        }),
      );
  }
  search(
    source: SearchSource,
    query: string,
    current: () => boolean,
    fallback: () => readonly LoraSuggestion[],
  ): Promise<readonly LoraSuggestion[]> {
    return new Promise((resolve) =>
      this.#enqueue({
        source,
        surface: 'inline',
        query,
        current,
        fallback: () => resolve(fallback()),
        finish: (hits) =>
          resolve(
            hits.map((hit) => {
              if (typeof hit === 'number') throw Error('Invalid LoRA score');
              return source.resolve(hit.position, hit);
            }),
          ),
      }),
    );
  }
  #enqueue(next: Job): void {
    this.#waiting = this.#waiting.filter((job) => {
      if (job.current()) return true;
      job.finish([]);
      return false;
    });
    this.#waiting.push(next);
    this.#pump();
  }
  #sync(surface: Surface, source: Projection): void {
    if (this.#failed || this.#sources.get(surface) === source) return;
    try {
      if (!this.#worker) {
        this.#worker = this.create();
        this.#worker.onmessage = (event: MessageEvent<SearchResult>) => {
          const job = this.#active;
          if (!job) return;
          if (!job.current()) {
            this.#complete([]);
            return;
          }
          try {
            this.#complete(event.data);
          } catch (error) {
            this.#failure(error);
          }
        };
        this.#worker.onerror = this.#worker.onmessageerror = this.#failure;
      }
      const patch = changes(surface, this.#sources.get(surface), source);
      if (patch) this.#worker.postMessage(patch);
      this.#sources.set(surface, source);
    } catch (error) {
      this.#failure(error);
    }
  }
  #pump(): void {
    if (this.#active) return;
    const job = this.#waiting.shift();
    if (!job) return;
    this.#active = job;
    if (!job.current()) {
      this.#complete([]);
      return;
    }
    if (this.#failed) {
      this.#fallback(job);
      return;
    }
    const terms = modelSearchTerms(job.query);
    const term = this.shortlist ? shortlistTerm(terms) : null;
    if (this.shortlist && term !== null && servedByIndex(job.source.items)) {
      void this.shortlist(job.source.revision, term).then(
        (ids) => this.#send(job, terms, ids),
        () => this.#send(job, terms, null),
      );
    } else this.#send(job, terms, null);
  }
  #send(job: Job, terms: readonly string[], candidates: readonly string[] | null): void {
    if (job !== this.#active) return;
    if (!job.current()) {
      this.#complete([]);
      return;
    }
    this.#sync(job.surface, job.source);
    if (this.#active !== job) return;
    try {
      this.#worker?.postMessage({
        surface: job.surface,
        terms,
        candidates,
      } satisfies SearchRequest);
    } catch (error) {
      this.#failure(error);
    }
  }
  #complete(rows: SearchResult): void {
    const job = this.#active;
    job?.finish(rows);
    this.#active = null;
    this.#pump();
  }
  #fallback(job: Job): void {
    try {
      job.fallback();
    } catch (error) {
      this.report(error);
      job.finish([]);
    }
    this.#active = null;
    this.#pump();
  }
  readonly #failure = (error: unknown): void => {
    this.#failed = true;
    this.#worker?.terminate();
    this.#worker = null;
    this.#sources.clear();
    this.report(error);
    if (this.#active) this.#fallback(this.#active);
  };
  dispose(): void {
    this.#cancelWarm?.();
    this.#cancelWarm = null;
    this.#worker?.terminate();
    this.#worker = null;
    this.#sources.clear();
    this.#active?.finish([]);
    this.#active = null;
    for (const job of this.#waiting) job.finish([]);
    this.#waiting = [];
  }
}
