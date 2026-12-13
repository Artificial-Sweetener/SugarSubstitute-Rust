import { decodeComfyWorkflowSources } from '../../execution/infrastructure/ComfyWorkflowSourceDecoder.js';
import { DesktopSessionRefusal } from '../domain/DesktopSession.js';
/** Compare the stored strings directly. The viewport has an independent navigation revision. */
function sameDocument(a, b) {
    return (a.graphJson === b.graphJson &&
        a.baselineGraphJson === b.baselineGraphJson &&
        a.name === b.name &&
        a.path === b.path &&
        a.sourceIdentity === b.sourceIdentity &&
        a.temporary === b.temporary &&
        a.dirty === b.dirty);
}
/** Keep one admitted sample per tab. Only the active graph can be edited without replacing a tracker. */
export class ComfyDesktopSnapshots {
    documents;
    bindings;
    identities;
    #samples = new Map();
    constructor(documents, bindings, identities) {
        this.documents = documents;
        this.bindings = bindings;
        this.identities = identities;
    }
    /** Never hand a closed or reconfigured tab's bytes to another generation. */
    synchronize(snapshot) {
        const open = new Map(snapshot.open.map((context) => [context.sessionId, context.generation]));
        for (const [id, sample] of this.#samples)
            if (open.get(id) !== sample.generation)
                this.#samples.delete(id);
    }
    /** Compare silent edits at explicit synchronization boundaries and re-use untouched inactive documents. */
    sample(context, active, prime) {
        const id = context.sessionId;
        const prior = this.#samples.get(id);
        const before = this.bindings.binding(id);
        try {
            const background = active ? null : this.documents.backgroundState(context);
            if (!prime &&
                prior &&
                !prior.active &&
                prior.entryId === before.entryId &&
                prior.generation === context.generation &&
                prior.document.graphRevision === before.graphRevision &&
                background &&
                prior.background &&
                background.every((value, i) => value === prior.background?.[i]))
                return;
            const document = this.documents.capture(context, before.graphRevision);
            const announced = prior &&
                prior.entryId === before.entryId &&
                prior.document.graphRevision !== before.graphRevision;
            const changed = !prior || !sameDocument(prior.document, document);
            if (!prime && !announced && changed)
                this.bindings.edit(id);
            this.bindings.sampled(id);
            const binding = this.bindings.binding(id);
            if (prime || announced || changed || prior?.entryId !== binding.entryId)
                this.identities.sources(binding, decodeComfyWorkflowSources(JSON.parse(document.graphJson)));
            this.#samples.set(id, {
                active,
                background,
                entryId: binding.entryId,
                generation: context.generation,
                document: document.graphRevision === binding.graphRevision
                    ? document
                    : Object.freeze({ ...document, graphRevision: binding.graphRevision }),
            });
        }
        catch (error) {
            this.#samples.delete(id);
            throw error;
        }
    }
    /** The root graph already notified the host. Its next checkpoint samples the complete edit. */
    pending(context, revision) {
        const sample = this.#samples.get(context.sessionId);
        return sample?.generation === context.generation && sample.document.graphRevision !== revision;
    }
    /** Read the sampled viewport for navigation-only updates. */
    view(id) {
        return this.#samples.get(id)?.document.view;
    }
    /** A changed document cannot cross an asynchronous checkpoint boundary under its old revision. */
    capture(context, revision) {
        const sample = this.#samples.get(context.sessionId);
        if (!sample)
            throw new DesktopSessionRefusal('not-committed', 'The workflow has no admitted document.');
        if (sample.generation !== context.generation ||
            sample.document.graphRevision !== revision ||
            sample.entryId !== this.bindings.binding(context.sessionId).entryId)
            throw new DesktopSessionRefusal('stale', 'The sampled workflow changed before checkpoint capture.');
        return sample.document;
    }
    /** Release all graph and tracker references on page retirement. */
    dispose() {
        this.#samples.clear();
    }
}
