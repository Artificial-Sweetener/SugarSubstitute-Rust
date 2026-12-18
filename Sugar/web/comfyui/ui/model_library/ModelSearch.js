import { isLargeLibrary } from './LibraryScale.js';
import { filterModelChoices, modelSearchTerms, modelSearchText } from './ModelPickerChoices.js';
/** Never send display records or rebuild unchanged rows for metadata-only updates. */
function changes(surface, previous, next) {
    const before = previous?.items ?? [];
    const reordered = !previous ||
        before.length !== next.items.length ||
        next.items.some((item, i) => item.id !== before[i]?.id);
    const known = reordered ? new Map(before.map((item) => [item.id, item])) : null;
    const changed = [];
    for (const [i, item] of next.items.entries()) {
        const old = known ? known.get(item.id) : before[i];
        if (item === old ||
            (old &&
                item.value === old.value &&
                item.title === old.title &&
                modelSearchText(item) === modelSearchText(old)))
            continue;
        changed.push({
            id: item.id,
            value: item.value,
            title: item.title,
            text: modelSearchText(item),
        });
    }
    if (!changed.length && !reordered)
        return null;
    return { surface, changed, ...(reordered ? { order: next.items.map((item) => item.id) } : {}) };
}
/**
 * Whether the server's index may shortlist a query over these models. The server indexes a large
 * library and marks the rows it holds; a list that is small, or holds no marked row, is scanned
 * in the worker, which costs less than asking.
 */
function servedByIndex(items) {
    return isLargeLibrary(items.length) && items.some((item) => item.searchIndexed === true);
}
/** The term the server shortlists by: the longest, when its trigram index can answer for it. */
function shortlistTerm(terms) {
    const longest = terms.reduce((best, term) => (term.length > best.length ? term : best), '');
    return longest.length >= 3 && longest.length <= 256 ? longest : null;
}
/** Serialize requests and discard obsolete queued input before it reaches the worker. */
export class ModelSearch {
    report;
    create;
    shortlist;
    revision;
    #worker = null;
    #failed = false;
    #sources = new Map();
    #active = null;
    #waiting = [];
    #cancelWarm = null;
    constructor(report, create = () => new Worker(new URL('./ModelSearchWorker.js', import.meta.url), {
        type: 'module',
        name: 'SugarCubes model search',
    }), shortlist, revision = () => -1) {
        this.report = report;
        this.create = create;
        this.shortlist = shortlist;
        this.revision = revision;
    }
    /** Use idle time for the first projection. An earlier search can claim it immediately. */
    warm(source) {
        this.#cancelWarm?.();
        this.#cancelWarm = null;
        if (this.#failed ||
            (!source.items.length && !this.#worker) ||
            typeof window === 'undefined' ||
            typeof Worker === 'undefined')
            return;
        const prepare = () => {
            this.#cancelWarm = null;
            this.#sync('inline', source);
        };
        if (typeof window.requestIdleCallback === 'function') {
            const id = window.requestIdleCallback(prepare, { timeout: 1200 });
            this.#cancelWarm = () => window.cancelIdleCallback(id);
        }
        else {
            const timer = window.setTimeout(prepare, 40);
            this.#cancelWarm = () => window.clearTimeout(timer);
        }
    }
    /** Prepare a view once per change in compatibility, order or installed items. */
    browser(surface, items) {
        const source = { revision: this.revision(), items };
        return (query, current) => new Promise((resolve) => this.#enqueue({
            source,
            surface,
            query,
            current,
            fallback: () => resolve(filterModelChoices(items, query, '')),
            finish: (hits) => resolve(hits.map((hit) => {
                if (typeof hit !== 'number' || !items[hit])
                    throw Error('Invalid model position');
                return items[hit];
            })),
        }));
    }
    search(source, query, current, fallback) {
        return new Promise((resolve) => this.#enqueue({
            source,
            surface: 'inline',
            query,
            current,
            fallback: () => resolve(fallback()),
            finish: (hits) => resolve(hits.map((hit) => {
                if (typeof hit === 'number')
                    throw Error('Invalid LoRA score');
                return source.resolve(hit.position, hit);
            })),
        }));
    }
    #enqueue(next) {
        this.#waiting = this.#waiting.filter((job) => {
            if (job.current())
                return true;
            job.finish([]);
            return false;
        });
        this.#waiting.push(next);
        this.#pump();
    }
    #sync(surface, source) {
        if (this.#failed || this.#sources.get(surface) === source)
            return;
        try {
            if (!this.#worker) {
                this.#worker = this.create();
                this.#worker.onmessage = (event) => {
                    const job = this.#active;
                    if (!job)
                        return;
                    if (!job.current()) {
                        this.#complete([]);
                        return;
                    }
                    try {
                        this.#complete(event.data);
                    }
                    catch (error) {
                        this.#failure(error);
                    }
                };
                this.#worker.onerror = this.#worker.onmessageerror = this.#failure;
            }
            const patch = changes(surface, this.#sources.get(surface), source);
            if (patch)
                this.#worker.postMessage(patch);
            this.#sources.set(surface, source);
        }
        catch (error) {
            this.#failure(error);
        }
    }
    #pump() {
        if (this.#active)
            return;
        const job = this.#waiting.shift();
        if (!job)
            return;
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
            void this.shortlist(job.source.revision, term).then((ids) => this.#send(job, terms, ids), () => this.#send(job, terms, null));
        }
        else
            this.#send(job, terms, null);
    }
    #send(job, terms, candidates) {
        if (job !== this.#active)
            return;
        if (!job.current()) {
            this.#complete([]);
            return;
        }
        this.#sync(job.surface, job.source);
        if (this.#active !== job)
            return;
        try {
            this.#worker?.postMessage({
                surface: job.surface,
                terms,
                candidates,
            });
        }
        catch (error) {
            this.#failure(error);
        }
    }
    #complete(rows) {
        const job = this.#active;
        job?.finish(rows);
        this.#active = null;
        this.#pump();
    }
    #fallback(job) {
        try {
            job.fallback();
        }
        catch (error) {
            this.report(error);
            job.finish([]);
        }
        this.#active = null;
        this.#pump();
    }
    #failure = (error) => {
        this.#failed = true;
        this.#worker?.terminate();
        this.#worker = null;
        this.#sources.clear();
        this.report(error);
        if (this.#active)
            this.#fallback(this.#active);
    };
    dispose() {
        this.#cancelWarm?.();
        this.#cancelWarm = null;
        this.#worker?.terminate();
        this.#worker = null;
        this.#sources.clear();
        this.#active?.finish([]);
        this.#active = null;
        for (const job of this.#waiting)
            job.finish([]);
        this.#waiting = [];
    }
}
