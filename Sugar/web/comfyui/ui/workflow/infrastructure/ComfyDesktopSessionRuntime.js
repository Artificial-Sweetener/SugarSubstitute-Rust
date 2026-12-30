import { ComfyDesktopSnapshots } from './ComfyDesktopSnapshots.js';
import { WorkflowOutputIdentities } from '../../execution/application/WorkflowOutputIdentities.js';
import { WorkflowSubmissionSnapshots } from '../../execution/application/WorkflowSubmissionSnapshots.js';
import { WorkflowDesktopOutputs } from '../../execution/application/WorkflowDesktopOutputs.js';
import { ComfyDesktopMutations } from './ComfyDesktopMutations.js';
import { DesktopWorkspaceBindings } from '../application/DesktopWorkspaceBindings.js';
import { DesktopStartupIntent } from '../application/DesktopStartupIntent.js';
import { DesktopSessionRefusal, } from '../domain/DesktopSession.js';
import { ComfyDesktopDocumentAdoption } from './ComfyDesktopDocumentAdoption.js';
import { ComfyDesktopDocuments } from './ComfyDesktopDocuments.js';
import { ComfyDesktopDocumentReading } from './ComfyDesktopDocumentReading.js';
import { ComfyDesktopReadiness } from './ComfyDesktopReadiness.js';
import { ComfyDesktopCapture } from './ComfyDesktopCapture.js';
import { ComfyDesktopMaterialization } from './ComfyDesktopMaterialization.js';
/** Keep desktop capture independent of graph generation, history routing and editor insertion. */
export class ComfyDesktopSessionRuntime {
    options;
    bindings;
    #documents;
    #reading;
    #readiness;
    #identities;
    #submissions = new WorkflowSubmissionSnapshots();
    #outputs;
    #input = new Map();
    #assets = new Map();
    #snapshots;
    #capture;
    #materialization;
    #stops = [];
    #mutations = null;
    #acknowledged = null;
    #refreshing = false;
    #graphLoading = false;
    #disposed = false;
    #available = true;
    #intent = new DesktopStartupIntent();
    #publishObservation = null;
    #navigation = null;
    constructor(options) {
        this.options = options;
        this.bindings = new DesktopWorkspaceBindings(options.webview, options.nextId);
        this.#identities = new WorkflowOutputIdentities(options.nextId);
        this.#outputs = new WorkflowDesktopOutputs(this.#identities, this.#submissions, options.artifacts);
        this.#documents = new ComfyDesktopDocuments({
            app: options.app,
            sessions: options.execution.sessions,
            adapter: options.execution.workflowDocuments,
        });
        this.#snapshots = new ComfyDesktopSnapshots(this.#documents, this.bindings, this.#identities);
        this.#reading = new ComfyDesktopDocumentReading({
            documents: this.#documents,
            settled: () => {
                this.#refresh({ graphs: true });
                this.bindings.changed();
            },
            report: (error) => options.report(error, 'protocol'),
        });
        this.#readiness = new ComfyDesktopReadiness(options.app, options.execution.sessions);
        this.#capture = new ComfyDesktopCapture({
            ...options,
            documents: this.#snapshots,
            bindings: this.bindings,
            outputs: this.#outputs,
            identities: this.#identities,
            submissions: this.#submissions,
            input: this.#input,
            assets: this.#assets,
            previousId: () => this.#acknowledged?.id ?? null,
            assertCurrent: (cancellation) => this.#assertCurrent(cancellation),
        });
        this.#materialization = new ComfyDesktopMaterialization({
            ...options,
            documents: this.#documents,
            adoption: new ComfyDesktopDocumentAdoption({
                app: options.app,
                sessions: options.execution.sessions,
                adapter: options.execution.workflowDocuments,
                documents: this.#documents,
                draftTimes: options.draftTimes,
            }),
            bindings: this.bindings,
            identities: this.#identities,
            submissions: this.#submissions,
            input: this.#input,
            assets: this.#assets,
            publishObservation: async () => {
                await this.#publishObservation?.();
            },
            refresh: (prime) => this.#refresh({ graphs: true, prime }),
            assertCurrent: (cancellation) => this.#assertCurrent(cancellation),
            retired: () => this.#disposed,
            superseded: () => {
                this.#intent.authored();
            },
        });
    }
    /** Register before Comfy finishes initial tab restoration and return without awaiting native recovery. */
    install() {
        if (this.#disposed || this.#stops.length)
            return;
        const { execution, canvas, presentation, route } = this.options;
        this.#navigation = this.options.observeNavigation(() => this.#viewChanged());
        this.#readiness.install();
        if (this.#readiness.read().committed)
            this.#intent.committed(this.#contextSignature());
        this.#stops.push(execution.sessions.subscribe(() => {
            if (this.#materialization.resolving()) {
                this.#intent.authored();
                this.#materialization.cancel();
            }
            this.#intent.workflow(this.#contextSignature(), execution.sessions.read().loading, this.#materialization.active());
            if (!execution.sessions.read().loading)
                this.#mutations?.synchronize();
            this.#refresh({ graphs: true });
            this.#readBackgroundTabs(execution.sessions.read().loading);
        }), execution.results.subscribe((id, reason) => {
            if (reason !== 'preview')
                this.#refresh({ session: id });
        }), execution.subscribeGeneration((event) => this.#generation(event)), execution.bindDocumentRevision((session) => {
            this.#mutations?.flush();
            this.#refresh({ graphs: true, session });
            return this.bindings.binding(session).graphRevision;
        }), this.#readiness.subscribe(() => {
            if (this.#readiness.read().committed) {
                this.#intent.committed(this.#contextSignature());
                this.#reading.request();
            }
            this.#refresh({ graphs: true });
            this.bindings.changed();
        }), canvas.subscribe(() => this.#navigation?.changed()), presentation.subscribe(() => this.#navigation?.changed()), presentation.subscribeScroll(() => this.#navigation?.changed()));
        if (route)
            this.#stops.push(route.subscribe(() => this.#viewChanged()));
        if (this.options.settingsRoute)
            this.#stops.push(this.options.settingsRoute.subscribe(() => {
                if (!this.#materialization.restoringSettings() &&
                    this.options.settingsRoute?.read() === 'settings') {
                    this.#intent.settingsOpened();
                    this.#materialization.cancel();
                }
                this.bindings.changed();
            }));
        this.#mutations = new ComfyDesktopMutations(this.options.app, () => {
            const { loading, active } = execution.sessions.read();
            return active &&
                !loading &&
                this.#readiness.read().committed &&
                !this.#materialization.active() &&
                !this.#disposed &&
                this.bindings.owns(active)
                ? active
                : null;
        }, (owner) => {
            this.#intent.authored();
            this.bindings.edit(owner.sessionId);
        });
        this.#mutations.synchronize();
        this.#stops.push(this.options.observeEdits(() => this.#edited()));
        this.#refresh({ graphs: true });
    }
    /**
     * Examine the workflow after a person's input rested, and publish what it changed.
     *
     * Some custom widgets mutate a value without a native graph event. Only a changed document counts as authored
     * work: input that changed nothing leaves startup recovery and the revisions as they were.
     */
    #edited() {
        if (this.#disposed ||
            !this.#readiness.read().committed ||
            this.options.execution.sessions.read().loading ||
            this.#materialization.active())
            return;
        const active = this.options.execution.sessions.read().active;
        if (!active || !this.#readiness.read().workflowPersistence)
            return;
        const id = active.sessionId;
        const before = this.bindings.binding(id).graphRevision;
        if (this.#snapshots.pending(active, before))
            return;
        this.#refresh({ graphs: true, session: id });
        if (this.bindings.binding(id).graphRevision !== before && this.#intent.authored())
            this.bindings.changed();
    }
    fence() {
        return this.bindings.fence();
    }
    readiness() {
        const state = this.#readiness.read();
        const sessions = this.options.execution.sessions.read();
        return {
            committed: state.committed &&
                !sessions.loading &&
                sessions.active !== null &&
                !this.#materialization.active() &&
                this.#intent.captureAllowed() &&
                this.bindings.observes(sessions) &&
                this.#available &&
                !this.#disposed,
            workflowPersistence: state.workflowPersistence,
        };
    }
    subscribe(listener) {
        return this.bindings.subscribe(listener);
    }
    /** Bind the protocol client's bounded native admission to the current page lifetime. */
    bindObservationDelivery(publish) {
        if (this.#publishObservation)
            throw new Error('Desktop observation delivery is already bound.');
        this.#publishObservation = publish;
        return () => {
            if (this.#publishObservation === publish)
                this.#publishObservation = null;
        };
    }
    /** Capture only a committed workspace; the protocol client fences later external completion. */
    async capture(id, revision, cancellation) {
        if (!this.readiness().committed)
            throw new DesktopSessionRefusal('not-committed', 'Comfy desktop capture requires committed startup.');
        // This capture reads where the person is looking now, so a report still waiting is spent.
        this.#navigation?.settle();
        this.#mutations?.flush();
        this.#refresh({ graphs: true });
        return this.#capture.capture(id, revision, cancellation);
    }
    /** Admit materialization only after actual Comfy startup and explicit persistence consent. */
    async materialize(checkpoint, cancellation) {
        if (!this.readiness().committed)
            throw new DesktopSessionRefusal('not-committed', 'Comfy desktop materialization requires committed startup.');
        if (!checkpoint.entries.length)
            throw new DesktopSessionRefusal('unsupported', 'Empty desktop checkpoint seeds from the committed Comfy workspace.');
        if (!this.#intent.restoreAllowed())
            throw new DesktopSessionRefusal('stale', 'Explicit workflow intent superseded startup restoration.');
        const bindings = await this.#materialization.materialize(checkpoint, cancellation);
        this.#assertCurrent(cancellation);
        this.#capture.restore(checkpoint);
        return bindings;
    }
    /** Advance only after the host confirms durable activation; page-local capture never grants durability. */
    acknowledged(id, revision) {
        if (!this.#acknowledged || revision > this.#acknowledged.revision) {
            this.#acknowledged = { id, revision };
            this.#capture.acknowledge(id, revision);
            this.#intent.acknowledged();
        }
    }
    /** Retire owned observations and delayed requests before the page releases its actual graph owners. */
    dispose() {
        if (this.#disposed)
            return;
        this.#disposed = true;
        this.#materialization.cancel();
        this.#navigation?.settle();
        this.#navigation = null;
        for (const stop of this.#stops.splice(0))
            stop();
        this.#mutations?.dispose();
        this.#mutations = null;
        this.#reading.dispose();
        this.#readiness.dispose();
        this.#submissions.dispose();
        this.#identities.dispose();
        this.bindings.dispose();
        this.#input.clear();
        this.#assets.clear();
        this.#snapshots.dispose();
    }
    /**
     * Comfy reads every tab it opens itself and then loads its graph, so an unread tab that remains once a
     * graph load settles is a background tab; only then is it read here, never racing Comfy's own read.
     */
    #readBackgroundTabs(loading) {
        const settled = this.#graphLoading && !loading;
        this.#graphLoading = loading;
        if (settled && this.#readiness.read().committed)
            this.#reading.request();
    }
    /** Record accepted ownership before early final replay; restored receipts never enter this execution path. */
    #generation(event) {
        if (event.type !== 'accepted' || this.#disposed)
            return;
        this.#intent.authored();
        if (this.#materialization.active())
            this.#materialization.cancel();
        const binding = this.bindings.binding(event.run.session.sessionId);
        const captured = {
            ...binding,
            graphRevision: event.submission.graphRevision ?? binding.graphRevision,
        };
        const member = event.run.scene;
        const scene = member?.run.scenes.find((scene) => scene.key === member.key);
        this.#submissions.accept({
            entryId: binding.entryId,
            backend: this.options.scope.backend,
            promptId: event.run.promptId.slice('prompt:'.length),
            runId: this.#identities.run(binding.entryId, event.run.promptId.slice('prompt:'.length)),
            runOrder: event.run.order,
            graphRevision: captured.graphRevision,
            sources: this.#identities.sources(captured, event.submission.sources),
            scene: member && scene
                ? {
                    groupId: this.#identities.scene(binding.entryId, member.run.id, null),
                    sceneId: this.#identities.scene(binding.entryId, member.run.id, member.key),
                    title: scene.title,
                    order: scene.order,
                    count: member.run.scenes.length,
                }
                : null,
        }, event.run.session.generation);
        this.#refresh({ session: event.run.session.sessionId });
    }
    /** Camera, scroll and route changes belong to the visible tab and do not author graph data. */
    #viewChanged() {
        const active = this.options.execution.sessions.read().active;
        if (active)
            this.#refresh({ session: active.sessionId });
    }
    /** Advance semantic observation revisions from authoritative snapshots, never from preview transport frames. */
    #refresh({ graphs = false, prime = false, session, }) {
        if (this.#disposed || this.#materialization.active() || this.#refreshing)
            return;
        this.#refreshing = true;
        try {
            const snapshot = this.options.execution.sessions.read();
            if (prime)
                this.#intent.restored(this.#contextSignature());
            if (!session) {
                this.bindings.synchronize(snapshot);
                const bindings = this.bindings.fence().bindings;
                this.#snapshots.synchronize(snapshot);
                this.#submissions.synchronize(bindings);
                this.#identities.retain(bindings.map((binding) => binding.entryId));
                for (const id of this.#input.keys())
                    if (!bindings.some((binding) => binding.entryId === id))
                        this.#input.delete(id);
            }
            if (!this.#readiness.read().committed || snapshot.loading)
                return;
            const observe = (session, owner, signature) => {
                if (prime)
                    this.bindings.prime(session, owner, signature);
                else
                    this.bindings.observe(session, owner, signature);
            };
            for (const context of snapshot.open) {
                if (session && (context.sessionId !== session || !this.bindings.owns(context)))
                    continue;
                if (graphs) {
                    try {
                        this.#snapshots.sample(context, snapshot.active?.sessionId === context.sessionId, prime);
                    }
                    catch (error) {
                        // Leave any previously observed revisions in place for durable entry fallback.
                        if (!(error instanceof DesktopSessionRefusal && error.code === 'not-committed'))
                            this.options.report(error, 'protocol');
                    }
                }
                const result = this.options.execution.results.read(context.sessionId);
                if (result)
                    this.#outputs.retain(this.bindings.binding(context.sessionId), result, new Set(this.options.execution
                        .outstandingRuns()
                        .filter((run) => run.session.sessionId === context.sessionId &&
                        run.session.generation === context.generation)
                        .map((run) => run.promptId.slice('prompt:'.length))));
                observe(context.sessionId, 'source', JSON.stringify([
                    result?.outputs,
                    result?.scenes?.id,
                    result?.scenes?.scenes,
                    this.#submissions.read(this.bindings.binding(context.sessionId).entryId),
                ]));
                observe(context.sessionId, 'navigation', JSON.stringify([
                    this.options.canvas.signature(context),
                    this.options.presentation.capture(context.sessionId),
                    this.options.presentation.captureScroll(context.sessionId),
                    this.#snapshots.view(context.sessionId),
                ]));
            }
            if (!this.#available) {
                this.#available = true;
                this.bindings.changed();
            }
        }
        catch (error) {
            if (this.#available) {
                this.#available = false;
                this.bindings.changed();
            }
            this.options.report(error, 'protocol');
        }
        finally {
            this.#refreshing = false;
        }
    }
    #assertCurrent(cancellation) {
        if (this.#disposed || cancellation.cancelled())
            throw new DesktopSessionRefusal('cancelled', 'Desktop session operation was retired.');
    }
    /** Distinguish later explicit workflow activation/replacement from a settings-only startup interruption. */
    #contextSignature() {
        const snapshot = this.options.execution.sessions.read();
        return JSON.stringify([
            snapshot.active?.sessionId,
            snapshot.open.map((context) => [
                context.sessionId,
                context.generation,
                context.path,
                context.title,
            ]),
        ]);
    }
}
