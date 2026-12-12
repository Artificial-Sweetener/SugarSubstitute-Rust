/** A graph object and its configuration generation identify an open document. */
function version(graph) {
    return graph && typeof graph === 'object' && '_version' in graph ? graph._version : null;
}
/** Estimate retained native DOM and control storage from the actual mounted subtree. */
function cost(view) {
    let bytes = 0;
    const walker = view.element.ownerDocument.createTreeWalker(view.element);
    do {
        const node = walker.currentNode;
        bytes += 192 + (node.nodeValue?.length ?? 0) * 2;
        if (node.nodeType === 1) {
            const element = node;
            for (const attribute of Array.from(element.attributes))
                bytes += 64 + 2 * (attribute.name.length + attribute.value.length);
            // Five 96-card workflows measured 27 MB of live heap for four parked
            // trees. Allow 28 KiB per card for Vue bindings beyond the DOM walk.
            if (element.hasAttribute('data-masonry-card'))
                bytes += 28 * 1024;
        }
    } while (walker.nextNode());
    return bytes;
}
/** Charge the mounted surface as pinned and its detached siblings as rebuildable. */
export class RetainedMasonryViews {
    owner;
    id = 'workflow.masonry';
    #parked = new Map();
    #stop;
    #unregister;
    #active = null;
    constructor(owner) {
        this.owner = owner;
        this.#unregister = owner.memory.register(this);
        this.#stop = owner.sessions.subscribe(({ open }) => {
            for (const [id, entry] of this.#parked) {
                if (!open.some((context) => context.sessionId === id && context.generation === entry.binding.generation))
                    this.#drop(id);
            }
            this.owner.memory.reconcile();
        });
    }
    /** Take only the controls bound to this exact revision and node membership. */
    take(topology, nodes) {
        const active = this.owner.sessions.read().active;
        if (!active)
            return null;
        const entry = this.#parked.get(active.sessionId);
        if (!entry)
            return null;
        this.#parked.delete(active.sessionId);
        const binding = entry.binding;
        const graph = this.owner.graph();
        if (binding.graph !== graph ||
            binding.version !== version(graph) ||
            binding.generation !== active.generation ||
            binding.topology !== topology ||
            binding.nodes.length !== nodes.length ||
            nodes.some((node, i) => node !== binding.nodes[i])) {
            entry.view.dispose();
            this.owner.memory.reconcile();
            return null;
        }
        this.#active = entry;
        return entry.view;
    }
    /** Record the actual view after its initial mount or membership change. */
    mounted(view, topology, nodes) {
        const active = this.owner.sessions.read().active;
        if (!active)
            return;
        const graph = this.owner.graph();
        this.#active = {
            binding: {
                id: active.sessionId,
                generation: active.generation,
                graph,
                version: version(graph),
                topology,
                nodes,
            },
            view,
            touched: this.owner.memory.stamp(),
            bytes: cost(view),
        };
        this.owner.memory.reconcile();
    }
    /** An unfinished or closed document never becomes a return candidate. */
    release(view, retain) {
        const entry = this.#active;
        this.#active = null;
        if (entry &&
            entry.view === view &&
            retain &&
            this.owner.sessions
                .read()
                .open.some((context) => context.sessionId === entry.binding.id &&
                context.generation === entry.binding.generation)) {
            this.#drop(entry.binding.id);
            entry.touched = this.owner.memory.stamp();
            entry.bytes = cost(view);
            view.park();
            this.#parked.set(entry.binding.id, entry);
            this.owner.memory.reconcile();
            return true;
        }
        this.owner.memory.reconcile();
        return false;
    }
    /** Sum one charge per surface including the mounted one. */
    bytes() {
        let total = this.#active?.bytes ?? 0;
        for (const entry of this.#parked.values())
            total += entry.bytes;
        return total;
    }
    /** Parked card trees require a full native mount to rebuild. */
    oldestEvictable(tier) {
        return tier === 3 ? (this.#parked.values().next().value?.touched ?? null) : null;
    }
    /** Release the oldest tree before the registry compares the remaining consumers. */
    evict(_target, tier) {
        const oldest = this.#parked.values().next().value;
        if (tier !== 3 || !oldest)
            return 0;
        this.#drop(oldest.binding.id);
        return oldest.bytes;
    }
    #drop(id) {
        const entry = this.#parked.get(id);
        this.#parked.delete(id);
        entry?.view.dispose();
    }
    /** Invalidate parked controls on renderer replacement. */
    clear() {
        for (const id of this.#parked.keys())
            this.#drop(id);
        this.owner.memory.reconcile();
    }
    /** Release subscriptions after the active surface leaves. */
    dispose() {
        this.#stop();
        this.clear();
        this.#unregister();
    }
}
