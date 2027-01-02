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
/** Compose the shared execution lifetime while keeping host registration and cube queue policy thin. */

import type { WorkflowFileIntent } from '../../core/file_drag/DraggedFiles.js';
import { ComfyUserFiles } from '../../core/user_files/ComfyUserFileTransport.js';
import { ComfyQueuePresses } from './ComfyQueuePresses.js';
import { ComfySceneFailures, type SceneFailureHost } from './ComfySceneFailures.js';
import {
  ComfyWorkflowScenePrompts,
  type ComfySceneApp,
  type ComfyPromptOrder,
} from './ComfyWorkflowScenePrompts.js';
import { WildcardLibrary } from '../../wildcards/application/WildcardLibrary.js';
import {
  ComfyWildcardFiles,
  type WildcardApiResponse,
} from '../../wildcards/infrastructure/ComfyWildcardFiles.js';
import { ComfyWildcardPrompts } from '../../wildcards/infrastructure/ComfyWildcardPrompts.js';
import { WorkflowSessionStore } from '../application/WorkflowSessionStore.js';
import type { RestoredWorkflowJob } from '../application/WorkflowResultRestoration.js';
import { WorkflowResultStore } from '../application/WorkflowResultStore.js';
import { WorkflowSeedHistory } from '../application/WorkflowSeedHistory.js';
import { WorkflowOutputActivity } from '../application/WorkflowOutputActivity.js';
import { WorkflowRunRegistry } from '../application/WorkflowRunRegistry.js';
import { WorkflowProgressStore } from '../application/WorkflowProgressStore.js';
import { WorkflowSubmissionContexts } from '../application/WorkflowSubmissionContexts.js';
import { WorkflowExecutionIngestor } from '../application/WorkflowExecutionIngestor.js';
import { WorkflowResultLifecycle } from '../application/WorkflowResultLifecycle.js';
import { WorkflowGenerationEvents } from '../application/WorkflowGenerationEvents.js';
import { ComfyDocumentCanvasHost } from './ComfyDocumentCanvasHost.js';
import { WorkflowCanvasCoordinator } from '../application/WorkflowCanvasCoordinator.js';
import type { CanvasLayerHost } from '../../core/embedded/CanvasRuntime.js';
import type { NativeSurfaceDiscovery } from '../../core/embedded/EmbeddedCanvasConnection.js';
import { ComfyWorkflowSessionAdapter } from './ComfyWorkflowSessionAdapter.js';
import { ComfyWorkflowEventAdapter } from './ComfyWorkflowEventAdapter.js';
import { ComfyWorkflowHistoryAdapter } from './ComfyWorkflowHistoryAdapter.js';
import { ComfyWorkflowQueueReconciler } from './ComfyWorkflowQueueReconciler.js';
import { ComfyPromptSubmissionObserver } from './ComfyPromptSubmissionObserver.js';
import { ComfyWorkflowPreviewDelivery } from './ComfyWorkflowPreviewDelivery.js';
import { ComfyWorkflowOutputProjection } from './ComfyWorkflowOutputProjection.js';
import { createComfyWorkflowLoadObserver } from './ComfyWorkflowLoadObserver.js';
import { createComfyPromptConstructionObserver } from './ComfyPromptConstructionObserver.js';
import { restoreComfyWorkflowSnapshot } from './ComfyWorkflowSnapshotRestore.js';
import { decodeComfyWorkflowSources } from './ComfyWorkflowSourceDecoder.js';
import { decodeComfyMedia } from './ComfyMediaDecoder.js';
import { findRunImages, runImagesBySource, type RunImage } from './RunImages.js';
import { ComfyApiRequests } from '../../core/ComfyApiRequests.js';
import type { ExecutionClock } from '../domain/WorkflowExecutionEvent.js';
import {
  ComfyCubeLivePreview,
  type CubePreviewUrlPort,
  type CubePreviewVisibilityPort,
} from './ComfyCubeLivePreview.js';
import { workflowSessionKey } from './WorkflowSessionKey.js';
import { ComfyPromptChoices } from '../../graph/ComfyPromptChoices.js';
import { isRecord } from '../../types/common.js';
import type { ComfyNode } from '../../types/graph.js';
import type { WorkflowSessionId } from '../domain/ExecutionIdentity.js';
import type { WorkflowSubmissionContext } from '../domain/WorkflowSubmission.js';
import type { WorkflowGenerationEvent } from '../domain/WorkflowGenerationEvent.js';
import type { WorkflowRun } from '../domain/WorkflowRun.js';

export interface ComfyWorkflowExecutionRuntimeOptions {
  readonly sceneFailureHost?: SceneFailureHost;
  readonly app: unknown;
  readonly api: unknown;
  readonly logger: Pick<Console, 'error' | 'warn'>;
  readonly nextKey: () => string;
  readonly clock: ExecutionClock;
  readonly canvasTargets?: () => readonly string[];
  readonly previewUrls: CubePreviewUrlPort;
  readonly previewVisibility: CubePreviewVisibilityPort;
  /** Tell the user why a run was not queued, through the product's notification owner. */
  readonly notify?: (severity: 'error' | 'warn', title: string, message: string) => void;
  /** Create a ComfyUI node outside every graph, or null when ComfyUI cannot. */
  readonly createNode: (type: string) => ComfyNode | null;
  /** Whether a queued run has its prompts' wildcards resolved; when false they run as written. */
  readonly resolveWildcards: () => boolean;
  readonly promptOrder?: ComfyPromptOrder;
}

/** Supply one result/session authority to all views and one observer to the existing queue bridge. */
export class ComfyWorkflowExecutionRuntime {
  readonly sessions = new WorkflowSessionStore();
  readonly results = new WorkflowResultStore();
  readonly seeds = new WorkflowSeedHistory();
  readonly activity = new WorkflowOutputActivity();
  readonly progress = new WorkflowProgressStore((id) => this.#runs.read(id));
  readonly previews: ComfyWorkflowPreviewDelivery;
  readonly outputs: ComfyWorkflowOutputProjection;
  readonly submissionObserver: ComfyPromptSubmissionObserver;
  /** The presses of ComfyUI's Run whose prompts the queue bridge sends. */
  readonly presses = new ComfyQueuePresses(() => this.options.app);
  /** Split constructed prompts into one prompt per authored prompt scene. */
  readonly scenes: ComfyWorkflowScenePrompts;
  readonly sceneFailures: ComfySceneFailures;
  /** The user's wildcard folder: its files, its catalog for editors and its candidates. */
  readonly wildcardFiles: ComfyWildcardFiles;
  readonly wildcardLibrary: WildcardLibrary;
  /** Resolve the wildcards of each queued run's prompt texts. */
  readonly wildcards: ComfyWildcardPrompts;
  readonly canvases: WorkflowCanvasCoordinator<Blob>;
  /** Expose only supported document-boundary access while this runtime retains adapter lifecycle ownership. */
  readonly workflowDocuments = Object.freeze({
    readHostWorkflow: (session: WorkflowSessionId): unknown =>
      this.#adapter?.readHostWorkflow(session) ?? null,
    readStoredWorkflow: (session: WorkflowSessionId): unknown =>
      this.#adapter?.readStoredWorkflow(session) ?? null,
    identifyHostWorkflow: (workflow: unknown): WorkflowSessionId | null =>
      this.#adapter?.identifyHostWorkflow(workflow) ?? null,
    refresh: (): boolean => this.#adapter?.refresh() ?? false,
    readLoadSequence: (): number => this.#adapter?.readLoadSequence() ?? 0,
  });
  readonly #generation: WorkflowGenerationEvents;
  readonly #cubePreviews: ComfyCubeLivePreview;
  readonly #runs = new WorkflowRunRegistry();
  readonly #contexts = new WorkflowSubmissionContexts();
  readonly #ingestor: WorkflowExecutionIngestor;
  readonly #connections = new Set<(connected: boolean) => void>();
  readonly #stopSeeds: () => void;
  #adapter: ComfyWorkflowSessionAdapter | null = null;
  #events: ComfyWorkflowEventAdapter | null = null;
  #history: ComfyWorkflowHistoryAdapter | null = null;
  #queue: ComfyWorkflowQueueReconciler | null = null;
  #loads: ReturnType<typeof createComfyWorkflowLoadObserver> | null = null;
  #construction: ReturnType<typeof createComfyPromptConstructionObserver> | null = null;
  #lifecycle: WorkflowResultLifecycle | null = null;
  #canvasDelivery: ComfyDocumentCanvasHost | null = null;
  #installed = false;
  #disposed = false;
  #connected = true;
  #documentRevision: ((session: WorkflowSessionId) => number) | null = null;

  /** Construct pure owners immediately and defer public-host capability access until extension setup. */
  constructor(private readonly options: ComfyWorkflowExecutionRuntimeOptions) {
    this.sceneFailures = new ComfySceneFailures(
      this.#runs,
      this.presses,
      options.logger,
      options.sceneFailureHost,
    );
    this.#generation = new WorkflowGenerationEvents((error) =>
      options.logger.error('SugarCubes generation lifecycle consumer failed.', { error }),
    );
    this.canvases = new WorkflowCanvasCoordinator(
      this.#generation,
      this.results,
      (error) => options.logger.error('SugarCubes canvas coordination failed.', { error }),
      options.canvasTargets ??
        (() => (this.#canvasDelivery?.available ? ['web', 'embedded-document'] : ['web'])),
    );
    this.#stopSeeds = this.sessions.subscribe((snapshot) => {
      this.seeds.synchronize(snapshot);
      this.activity.synchronize(snapshot);
    });
    this.#ingestor = new WorkflowExecutionIngestor({
      runs: this.#runs,
      generation: this.#generation,
      results: this.results,
      clock: options.clock,
      logger: options.logger,
      imageAccepted: (id) => this.activity.record(id),
      recover: (id) => {
        void this.#history?.reconcile(id);
      },
    });
    this.submissionObserver = new ComfyPromptSubmissionObserver({
      contexts: this.#contexts,
      logger: options.logger,
      seeds: this.seeds,
      submitting: (context) => this.#ingestor.submitting(context),
      rejected: (context, reason) => this.#ingestor.rejected(context, reason),
      accepted: (context, id) => {
        this.#ingestor.accepted(context, id);
        this.progress.refresh();
      },
    });
    this.scenes = new ComfyWorkflowScenePrompts(
      () => options.app as ComfySceneApp | null | undefined,
      this.#contexts,
      { pushToast: (severity, title, message) => options.notify?.(severity, title, message) },
      this.presses,
      undefined,
      options.promptOrder,
    );
    const account = new ComfyUserFiles<WildcardApiResponse>(() => options.api);
    this.wildcardFiles = new ComfyWildcardFiles((path, init) => account.fetch(path, init));
    this.wildcardLibrary = new WildcardLibrary(this.wildcardFiles, (error) =>
      options.logger.error('SugarCubes could not read the wildcard folder.', { error }),
    );
    this.wildcards = new ComfyWildcardPrompts(
      () => options.app as ComfySceneApp | null | undefined,
      this.wildcardLibrary,
      new ComfyPromptChoices(options.createNode),
      options.resolveWildcards,
    );
    this.previews = new ComfyWorkflowPreviewDelivery(this.results, options.logger, (frame) =>
      this.canvases.preview(frame),
    );
    this.#cubePreviews = new ComfyCubeLivePreview(
      this.sessions,
      this.results,
      this.previews,
      options.previewUrls,
      () => options.clock.now(),
      options.previewVisibility,
    );
    this.outputs = new ComfyWorkflowOutputProjection(
      this.#cubePreviews,
      this.sessions,
      this.results,
    );
  }

  /** Observe host loading and execution before the queue bridge begins accepting requests. */
  install(): void {
    if (this.#disposed) throw new Error('Workflow execution runtime is disposed.');
    if (this.#installed) return;
    try {
      const adapter = new ComfyWorkflowSessionAdapter({
        app: this.options.app,
        sessions: this.sessions,
        nextKey: this.options.nextKey,
        logger: this.options.logger,
      });
      this.#adapter = adapter;
      const history = new ComfyWorkflowHistoryAdapter({
        api: this.options.api,
        runs: this.#runs,
        results: this.results,
        ingestor: this.#ingestor,
        logger: this.options.logger,
        unsuccessful: (run, status, entry) =>
          this.sceneFailures.recovered(run.promptId, status, entry),
      });
      this.#history = history;
      const queue = new ComfyWorkflowQueueReconciler({
        api: this.options.api,
        runs: this.#runs,
        ingestor: this.#ingestor,
        logger: this.options.logger,
        recover: (id) => history.reconcile(id),
      });
      this.#queue = queue;
      this.#loads = createComfyWorkflowLoadObserver(
        this.options.app,
        this.sessions,
        adapter,
        this.options.logger,
      );
      this.#construction = createComfyPromptConstructionObserver(
        this.options.app,
        this.sessions,
        this.#contexts,
        this.options.logger,
        (context) => this.#documentRevision?.(context.sessionId),
      );
      this.#lifecycle = new WorkflowResultLifecycle({
        sessions: this.sessions,
        results: this.results,
        ingestor: this.#ingestor,
        cancelRecovery: (id) => history.cancelSession(id),
        restore: (context) => restoreComfyWorkflowSnapshot(context, adapter, this.results),
      });
      this.#events = new ComfyWorkflowEventAdapter({
        api: this.options.api,
        ingestor: this.#ingestor,
        progress: this.progress,
        logger: this.options.logger,
        preview: (source, blob) => this.previews.deliver(source, blob),
        connection: (connected) => this.#setConnected(connected),
        reconnect: () => history.reconnect(),
        unsuccessful: (id, status, event) => this.sceneFailures.execution(id, status, event),
        queue: (remaining) => queue.remaining(remaining),
      });
      this.#lifecycle.install();
      this.#loads.install();
      this.#construction.install();
      adapter.install();
      this.sceneFailures.install();
      this.#events.install();
      this.#installed = true;
    } catch (error: unknown) {
      this.dispose();
      throw error;
    }
  }

  /** Read connection state independently of whichever workflow or image is mounted. */
  get connected(): boolean {
    return this.#connected;
  }

  /** Bind a supported canvas directly to generation without acquiring any output-viewer authority. */
  bindCanvas(
    canvas: CanvasLayerHost & NativeSurfaceDiscovery,
    window: Window,
    notify: (message: string) => void,
  ): void {
    if (this.#disposed || this.#canvasDelivery)
      throw new Error('Canvas delivery is already bound or disposed.');
    this.#canvasDelivery = new ComfyDocumentCanvasHost(
      this.canvases,
      canvas,
      window,
      this.options.logger,
      notify,
    );
  }

  /** Read the stored state of every open workflow other than the one owning the live graph. */
  peerWorkflowStates(): readonly unknown[] {
    return this.#adapter?.readPeerWorkflowStates() ?? [];
  }

  /** Record the live graph in its owning workflow's change tracker. */
  commitLoadedWorkflowState(): void {
    this.#adapter?.commitLoadedWorkflowState();
  }

  /**
   * Bring a dropped generated image's run back to the output canvas of the workflow it just
   * opened: the image and the other images of its run saved beside it. Returns how many outputs
   * received images; none when the image is not one saved here.
   */
  async restoreDroppedImage(intent: WorkflowFileIntent, runId: string): Promise<number> {
    const requests = new ComfyApiRequests(this.options.api);
    if (!requests.available) return 0;
    const before = this.sessions.read();
    const target = before.active;
    if (!target || before.loading) return 0;
    const workflow = this.workflowDocuments.readHostWorkflow(target.sessionId);
    if (!workflow) return 0;
    const images = await findRunImages(requests, intent.file, runId, () => {
      intent.requireCurrent();
    });
    intent.requireCurrent();
    const after = this.sessions.read();
    if (
      after.loading ||
      after.active?.sessionId !== target.sessionId ||
      after.active.generation !== target.generation ||
      this.workflowDocuments.readHostWorkflow(target.sessionId) !== workflow
    )
      return 0;
    return this.restoreRunImages(runId, images);
  }

  /**
   * Show a run's saved images on the output canvas of the workflow now open, each under the
   * output that made it, as the workflow's own stored outputs would be shown. Returns how many
   * outputs received images.
   */
  restoreRunImages(runId: string, images: readonly RunImage[]): number {
    const context = this.sessions.read().active;
    const workflow = context ? this.#adapter?.readStoredWorkflow(context.sessionId) : null;
    if (!context || !workflow) return 0;
    let restored = 0;
    for (const group of runImagesBySource(decodeComfyWorkflowSources(workflow), images)) {
      const media = decodeComfyMedia({ images: group.images });
      if (media && this.results.restore(context, group.source, media.payload, `image:${runId}`))
        restored += 1;
    }
    return restored;
  }

  /** Report whether the bound document canvas concluded native output discovery. */
  get canvasSurfaceDiscovered(): boolean {
    return this.#canvasDelivery?.surfaceDiscovered ?? false;
  }

  /** Read submission intent through the shared run registry, including outstanding queue receipts. */
  latestSubmissionOrder(session: WorkflowSessionId): number {
    return this.#runs.latestOrder(session);
  }

  /** Resume the queue frontier above restored submissions and finals. */
  restoreSubmissionOrder(session: WorkflowSessionId, submitted: number, started: number): void {
    this.#runs.restoreOrder(session, submitted, started);
  }

  /** Follow the jobs restored workflows left with ComfyUI, without submitting anything. */
  resumeJobs(jobs: readonly RestoredWorkflowJob[]): void {
    if (this.#disposed) return;
    this.#queue?.resume(jobs);
    this.progress.refresh();
  }

  /** Capture only currently accepted live associations for checkpoint reachability and cancellation fencing. */
  outstandingRuns(): readonly WorkflowRun[] {
    return this.#runs.outstanding();
  }

  /** Let durable semantic observers see acceptance before early final replay without owning execution. */
  subscribeGeneration(listener: (event: WorkflowGenerationEvent) => void): () => void {
    return this.#generation.subscribe(listener);
  }

  /** Bind the document revision owner before graphToPrompt enters asynchronous widget construction. */
  bindDocumentRevision(read: (session: WorkflowSessionId) => number): () => void {
    if (this.#documentRevision)
      throw new Error('Workflow document revision owner is already bound.');
    this.#documentRevision = read;
    return () => {
      if (this.#documentRevision === read) this.#documentRevision = null;
    };
  }

  /** Read immutable construction ownership without inferring identity from the currently active graph. */
  submissionContext(payload: unknown): WorkflowSubmissionContext | null {
    return isRecord(payload) ? this.#contexts.read(payload) : null;
  }

  /** Refuse live-graph preparation when an observed construction now names another workflow or load. */
  assertCurrentPrompt(payload: unknown): void {
    const captured = isRecord(payload) ? this.#contexts.read(payload) : null;
    if (!captured) return;
    const active = this.sessions.read().active;
    if (
      active?.sessionId !== captured.session.sessionId ||
      active.generation !== captured.session.generation
    )
      throw new Error('The workflow changed while preparing this run. Select it and run again.');
  }

  /** Subscribe a view to connection transitions with explicit surface-owned teardown. */
  subscribeConnection(listener: (connected: boolean) => void): () => void {
    this.#connections.add(listener);
    return () => {
      this.#connections.delete(listener);
    };
  }

  /** Stop all incoming adapters before releasing result metadata and pending transport. */
  dispose(): void {
    if (this.#disposed) return;
    this.#disposed = true;
    this.#installed = false;
    this.#events?.dispose();
    this.sceneFailures.dispose();
    this.progress.dispose();
    this.#construction?.dispose();
    this.#loads?.dispose();
    this.#adapter?.dispose();
    this.#lifecycle?.dispose();
    this.#history?.dispose();
    this.#cubePreviews.dispose();
    this.previews.dispose();
    this.#ingestor.dispose();
    this.#canvasDelivery?.dispose();
    this.canvases.dispose();
    this.#generation.dispose();
    this.#contexts.dispose();
    this.#runs.dispose();
    this.results.dispose();
    this.#stopSeeds();
    this.seeds.dispose();
    this.activity.dispose();
    this.sessions.dispose();
    this.#connections.clear();
    this.#documentRevision = null;
  }

  /** Publish connection changes without clearing another workflow's durable results. */
  #setConnected(connected: boolean): void {
    if (this.#connected === connected) return;
    this.#connected = connected;
    for (const listener of this.#connections) listener(connected);
  }
}

/** Supply browser identity and timer capabilities at the infrastructure composition boundary. */
export function createComfyWorkflowExecutionRuntime(
  options: Pick<
    ComfyWorkflowExecutionRuntimeOptions,
    | 'app'
    | 'api'
    | 'logger'
    | 'notify'
    | 'createNode'
    | 'resolveWildcards'
    | 'promptOrder'
    | 'sceneFailureHost'
  >,
): ComfyWorkflowExecutionRuntime {
  return new ComfyWorkflowExecutionRuntime({
    ...options,
    previewUrls: {
      create: (blob) => URL.createObjectURL(blob),
      revoke: (url) => URL.revokeObjectURL(url),
    },
    previewVisibility: {
      read: () => !document.hidden,
      subscribe(listener) {
        document.addEventListener('visibilitychange', listener);
        return () => document.removeEventListener('visibilitychange', listener);
      },
    },
    nextKey: workflowSessionKey,
    clock: {
      now: () => Date.now(),
      later(delay, callback) {
        const handle = setTimeout(callback, delay);
        return () => clearTimeout(handle);
      },
    },
  });
}
