import { restoreDesktopResults } from '../../execution/application/WorkflowDesktopResultImport.js';
import { decodeComfyWorkflowSources } from '../../execution/infrastructure/ComfyWorkflowSourceDecoder.js';
import { DesktopSessionRefusal, } from '../domain/DesktopSession.js';
/** Keep fresh binding proposal, metadata reads, restore-only publication and acknowledgement ordering together. */
export class ComfyDesktopMaterialization {
    options;
    #phase = null;
    #cancellation = null;
    #restoringSettings = false;
    constructor(options) {
        this.options = options;
    }
    active() {
        return this.#phase !== null;
    }
    resolving() {
        return this.#phase === 'outputs';
    }
    restoringSettings() {
        return this.#restoringSettings;
    }
    cancel() {
        this.#cancellation?.cancel();
    }
    /**
     * Reopen every checkpoint tab Comfy did not reopen, bind each entry to its tab, then import
     * references and view intent. A tab that still cannot be found is left out, and the returned
     * bindings name only the entries that were bound. A tab holding an older document than the
     * checkpoint saved takes the checkpoint's document first.
     */
    async materialize(checkpoint, cancellation) {
        this.#phase = 'documents';
        this.#cancellation = cancellation;
        this.options.bindings.changed();
        try {
            const current = () => !cancellation.cancelled() && !this.options.retired();
            const fromPython = checkpoint.producer.startsWith('SugarSubstitute/Python ');
            const starter = fromPython
                ? this.options.documents.pythonStartupTab(checkpoint.entries)
                : undefined;
            let contexts = this.options.documents.match(checkpoint.entries, current);
            // The checkpoint decides the tabs: those Comfy did not reopen are reopened from it.
            const missing = new Set(checkpoint.entries.filter((entry) => !contexts.has(entry.id)).map((entry) => entry.id));
            if (this.options.documents.reopen(checkpoint.entries, missing)) {
                this.options.assertCurrent(cancellation);
                contexts = this.options.documents.match(checkpoint.entries, current);
            }
            let adopted = false;
            for (const entry of checkpoint.entries) {
                const context = contexts.get(entry.id);
                if (!context)
                    continue;
                if (await this.options.adoption.adopt(entry.document, context, checkpoint.capturedAt, current, fromPython))
                    adopted = true;
                this.options.assertCurrent(cancellation);
            }
            // The checkpoint decides the order of the tabs and which one is shown.
            this.options.documents.arrange(checkpoint.entries);
            const shownEntry = checkpoint.entries.find((entry) => entry.id === checkpoint.activeEntry);
            if (shownEntry && contexts.has(shownEntry.id)) {
                if (await this.options.documents.activate(shownEntry, current))
                    adopted = true;
                this.options.assertCurrent(cancellation);
            }
            // Loading a document gives its tab a new occurrence; name the tabs again.
            if (starter && contexts.size === checkpoint.entries.length) {
                await this.options.documents.closePythonStartupTab(starter);
                this.options.assertCurrent(cancellation);
            }
            if (adopted || starter)
                contexts = this.options.documents.match(checkpoint.entries, current);
            const entries = checkpoint.entries.filter((entry) => contexts.has(entry.id));
            this.options.assertCurrent(cancellation);
            this.options.bindings.synchronize(this.options.execution.sessions.read());
            for (const entry of entries) {
                const context = contexts.get(entry.id);
                if (!context)
                    throw new DesktopSessionRefusal('stale', 'Restored Comfy workflow binding was retired.');
                this.options.bindings.bind({
                    entryId: entry.id,
                    runtimeSession: context.sessionId,
                    generation: context.generation,
                    graphRevision: entry.document.graphRevision,
                    sourceRevision: entry.sourceRevision,
                    navigationRevision: entry.navigationRevision,
                });
                this.options.identities.restoreSources(entry.id, entry.sources);
                this.options.identities.restoreResults(entry.id, entry.submissions, entry.outputs);
                this.options.submissions.restore(entry.id, context.generation, entry.submissions);
                this.options.input.set(entry.id, entry.input);
            }
            this.options.assets.clear();
            for (const asset of checkpoint.assets)
                this.options.assets.set(asset.digest, asset);
            this.#phase = 'outputs';
            await this.options.publishObservation();
            this.options.assertCurrent(cancellation);
            const jobs = [];
            for (const entry of entries) {
                this.options.assertCurrent(cancellation);
                const context = contexts.get(entry.id);
                if (!context)
                    throw new DesktopSessionRefusal('stale', 'Restored occurrence is unavailable.');
                const binding = this.options.bindings.binding(context.sessionId);
                const inventory = decodeComfyWorkflowSources(JSON.parse(entry.document.graphJson));
                const restored = await restoreDesktopResults(this.options.artifacts, entry, binding, context, checkpoint.id, cancellation, inventory);
                this.options.assertCurrent(cancellation);
                if (!this.options.execution.results.restoreSession(context, restored))
                    throw new DesktopSessionRefusal('stale', 'A genuine live run superseded desktop materialization.');
                this.options.execution.restoreSubmissionOrder(context.sessionId, restored.submittedOrder, restored.presentedRunOrder);
                jobs.push(...restored.jobs);
                this.options.presentation.restore(context.sessionId, {
                    canvas: entry.view.canvasEnabled,
                    masonry: entry.view.masonryEnabled,
                    editorWidth: entry.view.editorWidth,
                });
                this.options.presentation.restoreScroll(context.sessionId, entry.view.scroll);
                this.options.canvas.restore(context, entry, inventory);
            }
            const shown = this.options.execution.sessions.read().active?.sessionId;
            const active = entries.find((entry) => contexts.get(entry.id)?.sessionId === shown);
            if (active)
                this.options.route?.choose(active.view.route);
            if (checkpoint.route === 'settings') {
                if (!this.options.settingsRoute)
                    throw new DesktopSessionRefusal('unavailable', 'Settings workspace route is unavailable.');
                this.#restoringSettings = true;
                const controller = new AbortController();
                const stop = cancellation.subscribe(() => controller.abort());
                try {
                    await this.options.settingsRoute.show(controller.signal);
                }
                finally {
                    stop();
                    this.#restoringSettings = false;
                }
                this.options.assertCurrent(cancellation);
            }
            // Taken up before the refresh, which lets go of the receipts nothing shown or running needs.
            this.options.execution.resumeJobs(jobs);
            this.#phase = null;
            this.options.refresh(true);
            const restored = new Set(entries.map((entry) => entry.id));
            return this.options.bindings
                .fence()
                .bindings.filter((binding) => restored.has(binding.entryId));
        }
        catch (error) {
            if (error instanceof DesktopSessionRefusal && error.code === 'stale')
                this.options.superseded();
            throw error;
        }
        finally {
            this.options.documents.releaseMatches();
            this.#phase = null;
            this.#cancellation = null;
            this.options.refresh(false);
            this.options.bindings.changed();
        }
    }
}
