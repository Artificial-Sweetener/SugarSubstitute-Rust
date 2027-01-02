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
/** Coordinate workflow relation discovery and presentation across native host lifecycles. */
import type { WorkflowExecutionRoute } from '../execution/domain/WorkflowPreparation.js';
import { optionalComfyGraphSnapshot } from '../graph/ComfyGraphSerialization.js';
import { optionalComfyApplicationGraph } from '../core/ComfyApplicationGraph.js';
import { hasNativeGraphTopology } from '../graph/ComfyGraphTopology.js';
import { hasNativeNodeSubgraph, nativeNodeSubgraph } from '../graph/ComfyNodeSubgraph.js';
import {
  COMFY_CARD_FIELDS,
  COMFY_IDENTIFIED_NODE_CARD,
  isWorkflowEditTarget,
} from '../core/ComfyNodeCardLandmarks.js';
import { preferredGraphNodes } from '../graph/GraphQuery.js';
import { observeToolbar } from '../core/ToolbarSurface.js';
import type { ComfyApplication, ComfyGraph } from '../types/graph.js';
import { HostSurfaceObserver } from '../core/HostSurfaceObserver.js';
import type { HostSurfaceChange } from '../core/HostSurfaceObserver.js';
import { NativeSubgraphChangeObserver } from '../surface/NativeSubgraphChangeObserver.js';
import {
  closingPromptEdit,
  type PresentedPromptEdit,
} from '../prompt_editor/PromptWidgetBinding.js';
import { subscribeNativeNodeCardRefresh } from '../surface/NativeNodeCardRefresh.js';
import { WorkflowRelations } from './application/WorkflowRelations.js';
import { NativeRelationWorkflowPort } from './infrastructure/NativeRelationWorkflowPort.js';
import { NativeRelationExecution } from './infrastructure/NativeRelationExecution.js';
import { NativeRelationViews } from './infrastructure/NativeRelationViews.js';
import { NativeSharedSeedModes } from './infrastructure/NativeSharedSeedModes.js';
import { NativeWorkflowSeedReuse } from './infrastructure/NativeWorkflowSeedReuse.js';
import { NativeJobSeedAdoption } from './infrastructure/NativeJobSeedAdoption.js';
import { NativeExactSeeds } from './infrastructure/NativeExactSeeds.js';
import { NativeSeedMenuHost } from '../surface/appearance/NativeSeedMenuHost.js';
import type { AppearanceSource } from '../surface/appearance/AppearanceState.js';
import type { WorkflowSeedHistory } from '../execution/application/WorkflowSeedHistory.js';
import type { WorkflowSessionStore } from '../execution/application/WorkflowSessionStore.js';
import { NativeRelationWidgetRenderer } from './infrastructure/NativeRelationWidgetRenderer.js';
import { NativeRelationVisibility } from './infrastructure/NativeRelationVisibility.js';
import { NativeOverrideGraphSurface } from './infrastructure/NativeOverrideGraphSurface.js';
import { NativeOverrideToolbarHost } from './infrastructure/NativeOverrideToolbarHost.js';
import { OverridePresentationHost } from './infrastructure/OverridePresentationHost.js';
import { createNativeOverrideToolbarState } from './infrastructure/NativeOverrideToolbarState.js';
import { GlobalOverrideToolbar } from './presentation/GlobalOverrideToolbar.js';
import { CubeRelationPresenter } from './presentation/CubeRelationPresenter.js';
import { ensureRelationStyles } from './presentation/RelationStyles.js';
import type { CubeFaceCardStateService } from '../surface/CubeFaceCardStateService.js';
import type { WorkflowNodeConnection } from '../surface/WorkflowNodeOrder.js';
import type { EmbeddedPresentationSource } from '../core/embedded/EmbeddedPresentation.js';

export interface RelationHostOptions {
  app: ComfyApplication | null;
  document: Document;
  logger: Pick<Console, 'warn'>;
  seeds: WorkflowSeedHistory;
  sessions: WorkflowSessionStore;
  appearance?(): AppearanceSource;
  getLiteGraph?(): unknown;
  reportError(error: unknown): void;
  getCardState(): CubeFaceCardStateService | null;
  getCubeOrder?(): readonly string[] | null;
  getConnections?(graph: ComfyGraph): readonly WorkflowNodeConnection[];
}

/** Own relation lifecycle while delegating policy, native interaction, persistence, and rendering. */
export class RelationHostLifecycle {
  readonly #port: NativeRelationWorkflowPort;
  readonly relations: WorkflowRelations;
  readonly seedReuse: NativeWorkflowSeedReuse;
  readonly exactSeeds: NativeExactSeeds;
  /** Takes a finished job's seeds into the shown workflow. */
  readonly jobSeeds: NativeJobSeedAdoption;
  readonly #seedMenus: NativeSeedMenuHost;
  readonly #execution: NativeRelationExecution;
  readonly #toolbar: GlobalOverrideToolbar;
  readonly #overrideGraph: NativeOverrideGraphSurface;
  readonly #overridePresentation: OverridePresentationHost;
  readonly #cards: CubeRelationPresenter;
  readonly #views: NativeRelationViews;
  readonly #visibility = new NativeRelationVisibility();
  readonly #seedModes = new NativeSharedSeedModes();
  readonly #graphs = new Map<ComfyGraph, NativeSubgraphChangeObserver>();
  #presence: HostSurfaceObserver | null = null;
  #stopToolbar: (() => void) | null = null;
  #chromePresence: HostSurfaceObserver | null = null;
  #pending = false;
  #valuesPending = false;
  #presented: PresentedPromptEdit | null = null;
  #active = false;
  #rendering = false;
  #configuring = false;
  #generation = 0;
  #unsubscribeChoices: (() => void) | null = null;
  #presentationFrame: number | null = null;
  #placementPending = true;

  /** Compose explicit collaborators against the root workflow rather than the navigated canvas graph. */
  constructor(private readonly options: RelationHostOptions) {
    this.#port = new NativeRelationWorkflowPort(
      () => optionalComfyApplicationGraph(options.app),
      options.document,
      options.logger,
      options.getCardState,
      options.getConnections,
      options.getCubeOrder,
    );
    this.relations = new WorkflowRelations(this.#port);
    this.seedReuse = new NativeWorkflowSeedReuse(
      options.app,
      options.sessions,
      options.seeds,
      this.relations,
      this.#port.inventorySource,
      options.document,
      options.reportError,
    );
    this.exactSeeds = new NativeExactSeeds(
      () => optionalComfyApplicationGraph(options.app),
      this.relations,
      this.#port.inventorySource,
    );
    this.jobSeeds = new NativeJobSeedAdoption(
      () => optionalComfyApplicationGraph(options.app),
      this.relations,
      this.#port.inventorySource,
    );
    this.#seedMenus = new NativeSeedMenuHost(
      options.app,
      options.document,
      (node, name) => this.seedReuse.field(node, name),
      options.reportError,
    );
    this.#execution = new NativeRelationExecution(
      this.relations,
      this.#port.inventorySource,
      options.logger,
      () => optionalComfyGraphSnapshot(optionalComfyApplicationGraph(options.app)),
    );
    const widgets = new NativeRelationWidgetRenderer(
      options.document,
      options.reportError,
      (key) => this.seedReuse.group(key),
      options.appearance,
      (key) => this.exactSeeds.group(key),
    );
    this.#views = new NativeRelationViews(options.document);
    this.#overrideGraph = new NativeOverrideGraphSurface(
      options.document,
      () => options.app,
      () => options.getLiteGraph?.(),
    );
    this.#toolbar = new GlobalOverrideToolbar(
      options.document,
      this.relations,
      options.reportError,
      widgets,
      new NativeOverrideToolbarHost(options.document, this.#overrideGraph),
      createNativeOverrideToolbarState(options.document, options.logger),
    );
    this.#overridePresentation = new OverridePresentationHost(this.#toolbar);
    this.#cards = new CubeRelationPresenter(
      options.document,
      this.relations,
      () => {
        const nodes = new Map(
          [...this.#port.inventorySource.owners.values()].map((owner) => [owner.nodeId, owner]),
        );
        return [...nodes].flatMap(([nodeId, owner]) =>
          nodeId
            ? this.#views.read(owner.face, owner.cubeId).map((surface) => ({
                nodeId,
                surface,
              }))
            : [],
        );
      },
      options.reportError,
      widgets,
    );
    this.relations.subscribe(() => this.#present());
  }

  /** Attach after Comfy initializes its root graph and shell. */
  setup(): void {
    if (this.#active) return;
    this.#active = true;
    this.#seedMenus.setup();
    ensureRelationStyles(this.options.document);
    const changed = (changes: readonly HostSurfaceChange[]): void => {
      this.#views.invalidate(changes.map((change) => change.element));
      if (!this.#toolbar.element.isConnected && changes.some((change) => change.kind === 'mounted'))
        this.#placementPending = true;
      if (!this.#rendering) this.#schedulePresentation();
    };
    this.#presence = new HostSurfaceObserver(
      this.options.document.body,
      `.sugarcubes-cube-face__node-card,${COMFY_IDENTIFIED_NODE_CARD},[data-sugarcubes-cube-face-projection]`,
      changed,
      {
        content: true,
        textContent: (target) => !!target.closest(COMFY_CARD_FIELDS.label),
        exclude: '.sc-field-relation,.sc-overrides-toolbar',
      },
    );
    const placeToolbar = (): void => {
      this.#placementPending = true;
      this.#schedulePresentation();
    };
    this.#stopToolbar = observeToolbar(this.options.document, placeToolbar);
    this.#chromePresence = new HostSurfaceObserver(
      this.options.document.body,
      '.sc-plugin-overrides-slot',
      placeToolbar,
    );
    this.options.document.addEventListener('input', this.#nativeEdit, true);
    this.options.document.addEventListener('change', this.#nativeEdit, true);
    this.#unsubscribeChoices = subscribeNativeNodeCardRefresh(this.options.document, [], () =>
      this.#schedule(),
    );
    this.#schedule();
  }

  /** Drop stale mounted views before another native workflow is configured. */
  beforeConfigureGraph(): void {
    this.#configuring = true;
    this.#overrideGraph.beforeConfigureGraph();
    this.#seedMenus.close();
    this.#generation++;
    if (this.#presentationFrame !== null)
      this.options.document.defaultView?.cancelAnimationFrame(this.#presentationFrame);
    this.#presentationFrame = null;
    this.#pending = false;
    this.#valuesPending = false;
    this.#presented = null;
    for (const observer of this.#graphs.values()) observer.dispose();
    this.#graphs.clear();
    this.#cards.dispose();
    this.#toolbar.retireWorkflowControls();
    this.#views.clear();
    this.#visibility.dispose();
    this.#seedModes.dispose();
    this.relations.invalidate();
  }

  /** Discover loaded instances without relying on whether their native cards have mounted. */
  afterConfigureGraph(): void {
    this.#configuring = false;
    if (!this.#active) return;
    try {
      this.#observeGraphs();
      this.#port.joinTransaction(() => this.relations.reconcile());
    } catch (error: unknown) {
      this.options.reportError(error);
    }
  }

  /**
   * Reconcile Cubes that were reordered or given their own identity, inside the graph mutation
   * owner's native history transaction.
   */
  reconcileCubeMembership(): void {
    this.#port.joinTransaction(() => this.relations.reconcile());
  }

  /** Finish identified topology and value consequences inside the native mutation's history entry. */
  readonly commitNativeTransaction = (): void => {
    if (!this.#active || this.#configuring || this.#port.editing) return;
    for (const observer of this.#graphs.values()) observer.flush();
    const discover = this.#pending;
    if (!discover && !this.#valuesPending) return;
    this.#pending = false;
    this.#valuesPending = false;
    this.#port.joinTransaction(() => {
      if (discover) this.#observeGraphs();
      this.#reconcileValues(discover);
    });
  };

  /** Prepare either queue path through the same workflow relation owner, once per submission. */
  prepare(payload: unknown, route: WorkflowExecutionRoute): unknown {
    return this.#execution.prepare(payload, route);
  }

  /** Present the authoritative override menu from an alternate frame affordance. */
  openOverrideMenu(trigger: HTMLElement): void {
    this.#toolbar.openMenu(trigger);
  }

  /** Delegate temporary embedding layout to the toolbar's presentation and preference owners. */
  setOverridesInline(inline: boolean): void {
    this.#overridePresentation.setInline(inline);
  }

  /** Restore override presentation preferences after host appearance settings are available. */
  setupOverridePresentation(embedded?: EmbeddedPresentationSource): void {
    this.#overridePresentation.setup(
      this.options.app,
      this.options.document,
      this.options.reportError,
      embedded,
    );
  }

  /** Suspend workflow-wide override presentation while retaining authoritative relation state. */
  setEditorActive(active: boolean): void {
    this.#toolbar.setSuspended(active);
  }

  /** Release all reversible host hooks and presentation at application teardown. */
  dispose(): void {
    this.#active = false;
    this.#seedMenus.dispose();
    this.#presence?.disconnect();
    this.#stopToolbar?.();
    this.#chromePresence?.disconnect();
    this.#unsubscribeChoices?.();
    this.#unsubscribeChoices = null;
    this.beforeConfigureGraph();
    this.#overridePresentation.dispose();
    this.#toolbar.dispose();
    this.options.document.removeEventListener('input', this.#nativeEdit, true);
    this.options.document.removeEventListener('change', this.#nativeEdit, true);
  }

  /** Coalesce native edits after their own promoted-widget forwarding callbacks. */
  readonly #nativeEdit = (event: Event): void => {
    if (!this.#active || this.#configuring) return;
    if (!isWorkflowEditTarget(event.target)) return;
    this.#scheduleValues();
  };

  /** Coalesce native value delivery without rebuilding validated topology bindings. */
  #scheduleValues(): void {
    if (!this.#active || this.#configuring) return;
    if (this.#valuesPending) return;
    this.#valuesPending = true;
    const generation = this.#generation;
    queueMicrotask(() =>
      queueMicrotask(() => {
        if (
          !this.#active ||
          this.#configuring ||
          generation !== this.#generation ||
          !this.#valuesPending
        )
          return;
        this.#valuesPending = false;
        try {
          this.#reconcileValues(false);
        } catch (error: unknown) {
          this.options.reportError(error);
        }
      }),
    );
  }

  /** A prompt commit already updated its editor. Other fields still need their native projection. */
  #reconcileValues(discover: boolean): void {
    const edit = this.#presented;
    this.#presented = null;
    if (!edit || discover) {
      this.relations.reconcile(discover);
      return;
    }
    this.relations.reconcile(false, (field) => {
      if (field.value !== edit.source) return false;
      const owner = this.#port.inventorySource.owners.get(field.id);
      return owner?.face === edit.node && owner.node === edit.node && owner.widget === edit.widget;
    });
  }

  /** Observe topology changes independently from the currently active graph or masonry surface. */
  #observeGraphs(): void {
    this.#placementPending = true;
    this.#overrideGraph.reconcile();
    const active = new Set<ComfyGraph>();
    const visit = (graph: ComfyGraph | null | undefined): void => {
      if (!graph || active.has(graph)) return;
      active.add(graph);
      for (const node of preferredGraphNodes(graph) ?? [])
        if (hasNativeNodeSubgraph(node)) visit(nativeNodeSubgraph(node));
      if (!this.#graphs.has(graph) && hasNativeGraphTopology(graph))
        this.#graphs.set(
          graph,
          new NativeSubgraphChangeObserver(
            graph,
            (changes) => {
              if (changes.some((change) => change.kind !== 'change')) this.#schedule();
              else this.#scheduleValues();
            },
            (kind) => {
              if (kind !== 'change') return true;
              if (this.#port.editing) return false;
              this.#presented = closingPromptEdit(this.options.document, graph);
              return true;
            },
          ),
        );
    };
    visit(optionalComfyApplicationGraph(this.options.app));
    for (const [graph, observer] of this.#graphs)
      if (!active.has(graph)) {
        observer.dispose();
        this.#graphs.delete(graph);
      }
  }

  /** Reconcile once per native event batch and report failures through SugarCubes feedback. */
  #schedule(): void {
    if (!this.#active || this.#configuring || this.#pending) return;
    this.#pending = true;
    const generation = this.#generation;
    queueMicrotask(() => {
      if (!this.#active || this.#configuring || generation !== this.#generation || !this.#pending)
        return;
      this.#pending = false;
      try {
        this.#observeGraphs();
        this.relations.reconcile();
      } catch (error: unknown) {
        this.options.reportError(error);
      }
    });
  }

  /** Render from a completed application snapshot without re-entering candidate discovery. */
  #present(): void {
    if (!this.#active || this.#configuring) return;
    this.#rendering = true;
    try {
      const snapshot = this.relations.snapshot();
      if (this.#seedModes.reconcile(snapshot, this.#port.inventorySource))
        this.#port.save(snapshot.state);
      const changed = this.#visibility.reconcile(snapshot, this.#port.inventorySource);
      if (changed.length) this.#port.refresh(changed);
      this.#schedulePresentation();
    } finally {
      this.#presence?.discardPending();
      this.#chromePresence?.discardPending();
      this.#rendering = false;
    }
  }

  /** Project settled native surfaces once per frame while keeping history and effective values immediate. */
  #schedulePresentation(): void {
    if (!this.#active || this.#configuring || this.#presentationFrame !== null) return;
    const generation = this.#generation;
    const render = (): void => {
      if (generation !== this.#generation) return;
      this.#presentationFrame = null;
      if (!this.#active || this.#configuring) return;
      this.#rendering = true;
      try {
        if (this.#placementPending) {
          this.#placementPending = false;
          this.#toolbar.reconcile();
        } else this.#toolbar.refreshValues();
        this.#cards.reconcile();
      } catch (error: unknown) {
        this.options.reportError(error);
      } finally {
        this.#presence?.discardPending();
        this.#chromePresence?.discardPending();
        this.#rendering = false;
      }
    };
    const windowRef = this.options.document.defaultView;
    if (windowRef) this.#presentationFrame = windowRef.requestAnimationFrame(render);
    else {
      this.#presentationFrame = -1;
      queueMicrotask(render);
    }
  }
}
