/**
 * The saved path a run's preview may attach to: only while the tab it ran in is still open on the
 * same generation, so a tab replaced by another workflow never takes the earlier run's image.
 */
export function savedPathOfGeneration(open, savedPath) {
    return ({ sessionId, generation }) => open().find((item) => item.sessionId === sessionId)?.generation === generation
        ? savedPath(sessionId)
        : null;
}
/** Keep only one image per unfinished prompt and the latest success per open tab. */
export class WorkflowThumbnails {
    savedPath;
    remember;
    #pending = new Map();
    #latest = new Map();
    #saved = new Map();
    constructor(savedPath, remember) {
        this.savedPath = savedPath;
        this.remember = remember;
    }
    /** Retain finals until success. Exact history can supply a cached final after the terminal. */
    receive(event) {
        if (event.type === 'closed') {
            this.#latest.delete(event.sessionId);
            this.#saved.delete(event.sessionId);
            for (const [id, entry] of this.#pending)
                if (entry.session.sessionId === event.sessionId)
                    this.#pending.delete(id);
        }
        else if (event.type === 'disposed') {
            this.#pending.clear();
            this.#latest.clear();
            this.#saved.clear();
        }
        else if (event.type === 'settled')
            this.#pending.delete(event.promptId);
        else if (event.type === 'output' || event.type === 'terminal') {
            const { run } = event;
            const { session, order, promptId } = run;
            if (event.type === 'output' && event.retained) {
                const image = event.payload.images.find((item) => item &&
                    item.file.type !== 'input' &&
                    (item.mediaKind === 'image' || item.mediaKind === 'animated'));
                const prior = this.#pending.get(promptId);
                if (image && (!prior || prior.source <= event.source.order))
                    this.#pending.set(promptId, {
                        session,
                        order,
                        source: event.source.order,
                        file: image.file,
                    });
            }
            const entry = this.#pending.get(promptId);
            const prior = this.#latest.get(session.sessionId);
            if (run.status === 'complete' && entry && (!prior || prior.order <= order)) {
                this.#latest.set(session.sessionId, entry);
                this.#save(session.sessionId);
            }
        }
    }
    /** A successful untitled workflow can become a saved file without running again. */
    refresh(open) {
        for (const context of open) {
            if (this.#latest.get(context.sessionId)?.session.generation === context.generation)
                this.#save(context.sessionId);
        }
    }
    #save(id) {
        const entry = this.#latest.get(id);
        if (!entry)
            return;
        const path = this.savedPath(entry.session);
        if (!path)
            return;
        const prior = this.#saved.get(id);
        if (prior?.path === path && prior.file === entry.file)
            return;
        this.#saved.set(id, { path, file: entry.file });
        this.remember(path, entry.file);
    }
}
