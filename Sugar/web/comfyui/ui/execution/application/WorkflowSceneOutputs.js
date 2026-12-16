import { restoredWorkflowOutput, } from './WorkflowResultRestoration.js';
/** Preserve accepted-scene handoff while a newer ordinary run still awaits its first final. */
export class WorkflowSceneOutputs {
    #scenes = null;
    /** Follow only a current accepted scene run; a pending ordinary run retains existing scene pixels. */
    follow(run, frontier) {
        const member = run.scene;
        if (!member || run.order < Math.max(frontier, this.#scenes?.order ?? 0))
            return;
        if (this.#scenes?.run.id !== member.run.id)
            this.#scenes = {
                run: member.run,
                outputs: new Map(),
                failures: new Map(),
                running: member.key,
                order: run.order,
            };
        else {
            this.#scenes.running = member.key;
            this.#scenes.order = run.order;
        }
    }
    /** Remember the outcome only for the displayed group, including jobs removed while queued. */
    observeStatus(run) {
        const scenes = this.#scenes;
        if (!scenes || run.scene?.run.id !== scenes.run.id)
            return;
        const key = run.scene.key;
        if (run.status === 'error')
            scenes.failures.set(key, 'failed');
        else if (run.status === 'cancelled')
            scenes.failures.set(key, 'cancelled');
        else if (run.status !== 'queued')
            scenes.failures.delete(key);
    }
    /** Late deliveries can still fill a slot until a different group takes over. */
    owns(member) {
        return this.#scenes?.run.id === member.run.id;
    }
    /** Read the exact slot for duplicate detection, incremental updates and history revisions. */
    read(member, source) {
        return this.owns(member) ? this.#scenes?.outputs.get(member.key)?.get(source) : undefined;
    }
    /** Retain the admitted scene output, retiring its group only on an ordinary final handoff. */
    retain(run, retained, frontier) {
        if (run?.scene) {
            this.follow(run, frontier);
            if (this.#scenes?.run.id === run.scene.run.id) {
                const outputs = this.#scenes.outputs.get(run.scene.key) ?? new Map();
                outputs.set(retained.output.source.id, retained);
                this.#scenes.outputs.set(run.scene.key, outputs);
            }
        }
        else if (run && this.#scenes && ordinaryFinalRetiresScenes(this.#scenes.order, run.order))
            this.#scenes = null;
    }
    /** Import already validated scene membership without marking any scene as executing or replaying a job. */
    restore(context, snapshot, frontier) {
        this.#scenes = snapshot
            ? {
                run: Object.freeze({
                    id: snapshot.id,
                    scenes: Object.freeze(snapshot.scenes.map(({ key, title, order }) => Object.freeze({ key, title, order }))),
                }),
                outputs: new Map(snapshot.scenes.map((scene) => [
                    scene.key,
                    new Map(scene.outputs.map((output) => [
                        output.source.id,
                        restoredWorkflowOutput(context, output),
                    ])),
                ])),
                failures: new Map(),
                running: null,
                order: frontier,
            }
            : null;
    }
    /** Publish authored scene order while preserving reference identity for unchanged subscriptions. */
    snapshot(previous, timeline) {
        const scenes = this.#scenes;
        if (!scenes)
            return null;
        const pending = timeline.pendingScenes(scenes.run.id);
        const next = scenes.run.scenes.map((scene) => Object.freeze({
            ...scene,
            emptyReason: pending.has(scene.key)
                ? 'pending'
                : (scenes.failures.get(scene.key) ?? 'missing'),
            outputs: Object.freeze([...(scenes.outputs.get(scene.key)?.values() ?? [])]
                .map(({ output }) => output)
                .sort((a, b) => a.source.order - b.source.order)),
        }));
        if (previous?.id === scenes.run.id &&
            previous.running === scenes.running &&
            previous.scenes.length === next.length &&
            previous.scenes.every((scene, index) => {
                const current = next[index];
                return (!!current &&
                    scene.key === current.key &&
                    scene.emptyReason === current.emptyReason &&
                    scene.outputs.length === current.outputs.length &&
                    scene.outputs.every((output, at) => output === current.outputs[at]));
            }))
            return previous;
        return Object.freeze({
            id: scenes.run.id,
            running: scenes.running,
            scenes: Object.freeze(next),
        });
    }
}
/** A newer ordinary final hands over the display; an accepted ordinary job keeps the scene group. */
export function ordinaryFinalRetiresScenes(sceneOrder, ordinaryFinalOrder) {
    return sceneOrder < ordinaryFinalOrder;
}
