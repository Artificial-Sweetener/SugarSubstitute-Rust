/** Account once for identical encoded pixels shared by a mask, its prepared pair and its upload. */
export class InputRasterTransforms {
    registry;
    id = 'input.transforms';
    #entries = new Set();
    #references = new Map();
    #release;
    // Include the retained promise and entry metadata even for shared, empty payloads.
    #bytes = 0;
    constructor(registry) {
        this.registry = registry;
        this.#release = registry.register(this);
    }
    /** Include pending source pins in usage reports. */
    bytes() {
        return this.#bytes;
    }
    /** Charge new payloads and update an existing entry when its worker returns. */
    retain(entry, values) {
        if (!this.#entries.has(entry)) {
            this.#entries.add(entry);
            this.#bytes += 128 + entry.parameters.length * 2;
        }
        for (const data of values) {
            if (entry.payloads.has(data))
                continue;
            entry.payloads.add(data);
            const count = this.#references.get(data) ?? 0;
            if (count === 0)
                this.#bytes += data.length * 2;
            this.#references.set(data, count + 1);
        }
        this.touch(entry);
        this.registry.reconcile();
    }
    /** Order reuse against other page resources. */
    touch(entry) {
        entry.touched = this.registry.stamp();
    }
    /** Forget one transformation, keeping shared payloads while another entry needs them. */
    forget(entry) {
        if (!this.#entries.delete(entry))
            return;
        entry.remove();
        this.#bytes -= 128 + entry.parameters.length * 2;
        for (const data of entry.payloads) {
            const count = this.#references.get(data);
            if (count === 1) {
                this.#references.delete(data);
                this.#bytes -= data.length * 2;
            }
            else if (count)
                this.#references.set(data, count - 1);
        }
    }
    #oldest() {
        let oldest = null;
        for (const entry of this.#entries)
            if (!entry.pinned && (!oldest || entry.touched < oldest.touched))
                oldest = entry;
        return oldest;
    }
    /** Completed transformations can be reconstructed from their captured inputs. */
    oldestEvictable(tier) {
        return tier === 1 ? (this.#oldest()?.touched ?? null) : null;
    }
    /** Release actual unique bytes even if the first victim held only shared pixels. */
    evict(target, tier) {
        const before = this.#bytes;
        while (tier === 1 && before - this.#bytes < target) {
            const entry = this.#oldest();
            if (!entry)
                break;
            this.forget(entry);
        }
        return before - this.#bytes;
    }
    /** Notify the page after explicit cleanup outside pressure enforcement. */
    reconcile() {
        this.registry.reconcile();
    }
    /** Fence pending completions by removing each entry from its originating store. */
    dispose() {
        for (const entry of this.#entries)
            this.forget(entry);
        this.#release();
    }
}
/** Identify transformations by actual pixels and parameters across captures. */
export class InputRasterTransformCache {
    pool;
    pendingLimit;
    #entries = new Set();
    constructor(pool, pendingLimit = 16) {
        this.pool = pool;
        this.pendingLimit = pendingLimit;
    }
    /** Share pending work and reuse completed work only when every input pixel and parameter matches. */
    read(sources, parameters, create, payloads) {
        const matches = (entry) => entry.parameters === parameters &&
            entry.sources.length === sources.length &&
            entry.sources.every((source, index) => {
                const candidate = sources[index];
                return (candidate !== undefined &&
                    source.width === candidate.width &&
                    source.height === candidate.height &&
                    source.format === candidate.format &&
                    source.data === candidate.data);
            });
        let pending = 0;
        for (const entry of this.#entries) {
            if (matches(entry)) {
                this.pool.touch(entry);
                return entry.promise;
            }
            if (entry.pinned)
                pending++;
        }
        if (pending >= this.pendingLimit)
            return Promise.reject(new Error('Too many pending raster transformations.'));
        let work;
        try {
            work = create();
        }
        catch (error) {
            return Promise.reject(error instanceof Error
                ? error
                : new Error('Raster transformation failed.', { cause: error }));
        }
        const entry = {
            sources: sources.map((source) => Object.freeze({ ...source })),
            parameters,
            touched: 0,
            pinned: true,
            payloads: new Set(),
            remove: () => this.#entries.delete(entry),
            promise: work
                .then((value) => {
                if (this.#entries.has(entry)) {
                    entry.pinned = false;
                    this.pool.retain(entry, payloads(value));
                }
                return value;
            })
                .catch((error) => {
                this.pool.forget(entry);
                this.pool.reconcile();
                throw error;
            }),
        };
        this.#entries.add(entry);
        this.pool.retain(entry, entry.sources.map((source) => source.data));
        return entry.promise;
    }
    /** Unpin work and fence its completion when the owning session ends. */
    clear() {
        for (const entry of this.#entries)
            this.pool.forget(entry);
        this.pool.reconcile();
    }
}
