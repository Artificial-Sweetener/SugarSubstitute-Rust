const idle = Object.freeze({ visible: false, workflow: 0, sampler: 0 });
/** Retain one backend execution while the existing run registry owns workflow attribution. */
export class WorkflowProgressStore {
    run;
    #completed = new Set();
    #listeners = new Set();
    #active = null;
    #sampler = null;
    #node = null;
    #preview = null;
    /** Resolve immutable submitted node paths from the authoritative accepted-run owner. */
    constructor(run) {
        this.run = run;
    }
    /** Show only the running workflow generation, including acceptance arriving after its first event. */
    read(context) {
        const active = this.readActive();
        const run = active ? this.run(active.id) : null;
        if (!context ||
            !active ||
            !run ||
            run.session.sessionId !== context.sessionId ||
            run.session.generation !== context.generation ||
            ['complete', 'cancelled', 'error'].includes(run.status))
            return idle;
        return Object.freeze({
            visible: true,
            workflow: active.workflow ?? 0,
            sampler: active.sampler ?? 0,
        });
    }
    /** Publish the same progress and preview for the queue, also identifying jobs from other clients. */
    readActive() {
        const id = this.#active;
        if (!id)
            return null;
        const run = this.run(id);
        const paths = new Set(run?.sources.map((source) => source.executionPath));
        const completed = [...this.#completed].filter((path) => paths.has(path)).length;
        return {
            id,
            workflow: paths.size ? (completed / paths.size) * 100 : null,
            node: this.#node,
            sampler: this.#sampler,
            preview: this.#preview,
        };
    }
    /** Replace the single executing job without retaining stale progress from its predecessor. */
    started(id) {
        if (id === this.#active)
            return;
        this.#active = id;
        this.#completed.clear();
        this.#sampler = null;
        this.#node = null;
        this.#preview = null;
        this.refresh();
    }
    /** Count exact completed and cached execution paths once. */
    completed(id, paths) {
        if (id !== this.#active)
            return;
        for (const path of paths)
            this.#completed.add(path);
        this.refresh();
    }
    /** Apply validated node progress, resetting naturally when a new sampler starts. */
    sampler(id, node, value, maximum) {
        if (id !== this.#active || !Number.isFinite(value) || !Number.isFinite(maximum) || maximum <= 0)
            return;
        this.#node = node;
        this.#sampler = Math.max(0, Math.min(100, (value / maximum) * 100));
        this.refresh();
    }
    /** Clear a finished sampler while retaining whole-workflow progress. */
    nodeFinished(id, paths) {
        if (id !== this.#active)
            return;
        if (this.#node !== null && paths.includes(this.#node)) {
            this.#sampler = null;
            this.#node = null;
        }
        this.completed(id, paths);
    }
    /** Retain only a frame qualified for the execution that currently owns progress. */
    preview(id, blob) {
        if (id !== this.#active)
            return;
        this.#preview = blob;
        this.refresh();
    }
    /** Ignore a delayed terminal notification belonging to another job. */
    terminal(id) {
        if (id === this.#active)
            this.reset();
    }
    /** Retire the displayed execution on completion or connection loss. */
    reset() {
        this.#active = null;
        this.#completed.clear();
        this.#sampler = null;
        this.#node = null;
        this.#preview = null;
        this.refresh();
    }
    /** Publish acceptance and progress updates without graph discovery or tab relayout. */
    refresh() {
        for (const listener of this.#listeners)
            listener();
    }
    /** Release exactly one presentation subscription. */
    subscribe(listener) {
        this.#listeners.add(listener);
        return () => this.#listeners.delete(listener);
    }
    /** Release retained paths and observers with the execution runtime. */
    dispose() {
        this.#listeners.clear();
        this.reset();
    }
}
