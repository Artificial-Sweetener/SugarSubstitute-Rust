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
/**
 * Own the SugarCubes UI orchestration layer in `frontend/comfyui/ui/SugarCubesUI.js`.
 */

import { availableComfyApplicationGraph } from './core/ComfyApplicationGraph.js';
import { comfyNodeProperties } from './graph/ComfyNodeProperties.js';
import { createLiveComfyNode } from './graph/ComfyNodeFactoryHost.js';
import { ComfyAdapter } from './core/ComfyAdapter.js';
import type { ComfyAdapterOptions } from './core/ComfyAdapter.js';
import { EventBus } from './core/EventBus.js';
import { Scheduler } from './core/Scheduler.js';
import { ToastService } from './core/ToastService.js';
import { StorageService } from './core/StorageService.js';
import { CubeLibraryApi } from './core/CubeLibraryApi.js';
import { OverlayManager } from './overlays/OverlayManager.js';
import { CubeLibraryCatalog } from './core/CubeLibraryCatalog.js';
import { CubeModelSuggestions } from './core/CubeModelSuggestions.js';
import { ConfirmDialog } from './dialogs/ConfirmDialog.js';
import { ModalService } from './dialogs/ModalService.js';
import { VersionDialog } from './dialogs/VersionDialog.js';
import { LegacyMarkerWorkspace } from './graph/LegacyMarkerWorkspace.js';
import { ensureGroupSerialization } from './graph/ComfyGroupSerialization.js';
import type { InstanceRefreshOptions } from './graph/InstanceManagerContracts.js';
import type { DirtyRefreshOptions } from './graph/DirtyRefreshScheduler.js';
import { CubeSaveService } from './save/CubeSaveService.js';
import { CubeSavePreflightService } from './save/CubeSavePreflightService.js';
import { CubeDefaultReviewService } from './save/CubeDefaultReviewService.js';
import { CubeEditorSaveService } from './save/CubeEditorSaveService.js';
import { CubeLayoutService } from './layout/CubeLayoutService.js';
import { CubeContainmentService } from './layout/CubeContainmentService.js';
import { CubeCollisionService } from './layout/CubeCollisionService.js';
import { CubeBoundsReconciler } from './layout/CubeBoundsReconciler.js';
import { FlavorService } from './flavors/FlavorService.js';
import { CubeDefinitionStore } from './graph/CubeDefinitionStore.js';
import { CubeSaveReconciler } from './save/CubeSaveReconciler.js';
import { CubeCreationService } from './create/CubeCreationService.js';
import type { CubeCreationAuthoring } from './create/CubeCreationService.js';
import { CubeAuthoringService } from './create/CubeAuthoringService.js';
import { ComfyCubeSaveAdapter } from './cube/node/ComfyCubeSaveAdapter.js';
import type { CubeNodeCatalog } from './cube/node/CubeNodeCatalog.js';
import { CubePackService } from './packs/CubePackService.js';
import { RendererGeometryCoordinator } from './geometry/RendererGeometryCoordinator.js';
import type { CubeDefinitionEntry } from './graph/CubeDefinitionStore.js';
import type { UnknownRecord } from './types/common.js';
import { CubeWorkflowLibraryState } from './workflow/CubeWorkflowLibraryState.js';
import { MemoryBudgetRegistry } from './core/memory/MemoryBudgetRegistry.js';
import { ComfyCubeRuntimeCaches } from './cube/ComfyCubeRuntimeCaches.js';
import { CubeWorkflowLibraryActions } from './workflow/CubeWorkflowLibraryActions.js';
import { CubeWorkflowLibraryPresentation } from './workflow/CubeWorkflowLibraryPresentation.js';
import { CubeWorkflowPreconfiguration } from './cube/CubeWorkflowPreconfiguration.js';
import { CubeWorkflowNodePackMetadata } from './cube/node/CubeWorkflowNodePackMetadata.js';
import { CubeSerializedWidgetRehydrator } from './cube/CubeSerializedWidgetRehydrator.js';
import { isCanvasSuppliedField } from './input_canvas/infrastructure/InputBindingMetadata.js';

interface SugarCubesUIOptions extends UnknownRecord {
  adapter?: ComfyAdapter;
  adapterOptions?: ComfyAdapterOptions;
  events?: EventBus;
  scheduler?: Scheduler;
  storage?: StorageService;
  cubeApi?: CubeLibraryApi;
  dialogs?: ModalService;
  toast?: ToastService;
  getCubeAuthoring?: () => CubeCreationAuthoring;
  getCubeNodeCatalog?: () => CubeNodeCatalog | null;
  validateCubePersistence?: () => void;
  invalidateCubeCatalogs?: () => Promise<void>;
}

/**
 * Coordinate sugar cubes ui behavior for the SugarCubes UI.
 */
export class SugarCubesUI {
  readonly adapter: ComfyAdapter;
  readonly events: EventBus;
  readonly scheduler: Scheduler;
  readonly storage: StorageService;
  readonly api: CubeLibraryApi;
  readonly dialogs: ModalService;
  readonly toast: ToastService;
  readonly confirmDialog: ConfirmDialog;
  readonly versionDialog: VersionDialog;
  readonly libraryCatalog: CubeLibraryCatalog;
  readonly modelSuggestions: CubeModelSuggestions;
  readonly definitionStore: CubeDefinitionStore;
  readonly legacyMarkers: LegacyMarkerWorkspace;
  readonly flavorService: FlavorService;
  readonly saveReconciler: CubeSaveReconciler;
  readonly packService: CubePackService;
  readonly cubeSave: CubeSavePreflightService;
  readonly cubeAuthoring: CubeAuthoringService;
  readonly cubeCreation: CubeCreationService;
  readonly cubeEditorSave: CubeEditorSaveService;
  readonly layoutService: CubeLayoutService;
  readonly containmentService: CubeContainmentService;
  readonly collisionService: CubeCollisionService;
  readonly boundsReconciler: CubeBoundsReconciler;
  readonly rendererGeometry: RendererGeometryCoordinator;
  readonly workflowLibraryState: CubeWorkflowLibraryState;
  /** Share canonical workflow analyses across runtimes so unchanged switches issue no request. */
  /** Enforce one page allowance across every SugarCubes in-memory cache. */
  readonly memory = new MemoryBudgetRegistry();
  /** Keep workflow-independent Cube runtime caches across workflow switches. */
  readonly runtimeCaches: ComfyCubeRuntimeCaches;
  readonly workflowLibraryActions: CubeWorkflowLibraryActions;
  readonly workflowLibraryPresentation: CubeWorkflowLibraryPresentation;
  readonly workflowPreconfiguration: CubeWorkflowPreconfiguration;
  readonly workflowNodePackMetadata: CubeWorkflowNodePackMetadata;
  readonly overlayManager: OverlayManager;
  private installed = false;
  private setupTask: Promise<void> | null = null;
  private releaseInstanceRefresh: (() => void) | null = null;
  private disposed = false;
  private releaseGroupSerialization: (() => void) | null = null;

  constructor(options: SugarCubesUIOptions = {}) {
    this.adapter = options.adapter || new ComfyAdapter(options.adapterOptions);
    this.events = options.events || new EventBus();
    this.scheduler = options.scheduler || new Scheduler(this.adapter);
    this.storage = options.storage || new StorageService(this.adapter);
    this.api = options.cubeApi || new CubeLibraryApi(this.adapter);
    this.dialogs = options.dialogs || new ModalService({ adapter: this.adapter });
    this.toast = options.toast || new ToastService(this.adapter, { dialogs: this.dialogs });
    this.confirmDialog = this.dialogs.confirmDialog || new ConfirmDialog({ adapter: this.adapter });
    this.versionDialog = new VersionDialog({ adapter: this.adapter, storage: this.storage });

    this.workflowNodePackMetadata = new CubeWorkflowNodePackMetadata();
    this.workflowLibraryState = new CubeWorkflowLibraryState(
      this.api,
      this.adapter.getConsole?.() ?? console,
    );
    this.runtimeCaches = new ComfyCubeRuntimeCaches(
      this.memory,
      this.api,
      this.adapter.getConsole?.() ?? console,
    );
    this.workflowLibraryActions = new CubeWorkflowLibraryActions({
      api: this.api,
      state: this.workflowLibraryState,
      host: this.adapter,
      dialogs: this.dialogs,
      feedback: this.toast,
    });

    this.libraryCatalog = new CubeLibraryCatalog({
      api: this.api,
      logger: this.adapter.getConsole() ?? console,
      onUpdated: (entries) =>
        this.legacyMarkers
          .forGraph(availableComfyApplicationGraph(this.adapter.getApp?.()))
          ?.dirty.updateKnownCubes(entries),
    });
    this.modelSuggestions = new CubeModelSuggestions(
      this.adapter.getFetch(),
      this.adapter.getConsole() ?? console,
    );

    this.definitionStore = new CubeDefinitionStore({
      api: this.api,
      logger: this.adapter?.getConsole?.(),
      onUpdate: (definitionKey, entry) => this.handleDefinitionUpdate(definitionKey, entry),
    });
    this.workflowPreconfiguration = CubeWorkflowPreconfiguration.withEmbeddedDefinitions(
      this.definitionStore,
      this.workflowLibraryState,
      new CubeSerializedWidgetRehydrator(
        (type) => createLiveComfyNode(this.adapter.getLiteGraph(), type),
        (node, field) => isCanvasSuppliedField(comfyNodeProperties(node), field),
      ),
    );

    this.legacyMarkers = new LegacyMarkerWorkspace(
      {
        adapter: this.adapter,
        events: this.events,
        scheduler: this.scheduler,
        libraryCatalog: this.libraryCatalog,
        definitionStore: this.definitionStore,
      },
      () => availableComfyApplicationGraph(this.adapter.getApp()),
    );
    const legacyFor = (graph: import('./types/graph.js').ComfyGraph) =>
      this.legacyMarkers.forGraph(graph);
    const markerChanges = {
      requestRefresh: (options: DirtyRefreshOptions) => this.scheduleCubeDirtyRefresh(options),
    };

    const invalidateCatalogs =
      options.invalidateCubeCatalogs ??
      (async () => {
        await this.libraryCatalog.refresh({ force: true });
      });
    this.flavorService = new FlavorService({
      adapter: this.adapter,
      dialogs: this.dialogs,
      events: this.events,
      storage: this.storage,
      toast: this.toast,
      api: this.api,
      dirtyManager: markerChanges,
      invalidateCatalogs,
    });

    const getCubeNodeCatalog = options.getCubeNodeCatalog ?? (() => null);
    const cubeNodeSave = new ComfyCubeSaveAdapter({ getCatalog: getCubeNodeCatalog });

    this.saveReconciler = new CubeSaveReconciler({
      definitionStore: this.definitionStore,
      legacyFor,
      flavorService: this.flavorService,
      cubeNodeSave,
    });

    this.packService = new CubePackService({
      api: this.api,
      dialogs: this.dialogs,
      toast: this.toast,
    });
    this.workflowLibraryPresentation = new CubeWorkflowLibraryPresentation(
      this.workflowLibraryState,
      this.packService,
    );

    const captureWorkflow = () => {
      const graph = availableComfyApplicationGraph(this.adapter.getApp());
      const current = this.workflowLibraryState.captureWorkflow();
      return () => current() && availableComfyApplicationGraph(this.adapter.getApp()) === graph;
    };
    const cubeSaveWorkflow = new CubeSaveService({
      captureWorkflow,
      adapter: this.adapter,
      api: this.api,
      toast: this.toast,
      legacyFor,
      libraryCatalog: this.libraryCatalog,
      versionDialog: this.versionDialog,
      dialogs: this.dialogs,
      saveReconciler: this.saveReconciler,
      cubeNodeSave,
      defaultReview: new CubeDefaultReviewService({ api: this.api, dialogs: this.dialogs }),
      catalogInvalidator: {
        invalidate: invalidateCatalogs,
      },
    });
    this.cubeSave = new CubeSavePreflightService({
      workflow: cubeSaveWorkflow,
      validate: options.validateCubePersistence ?? (() => undefined),
      feedback: this.toast,
    });

    this.cubeAuthoring = new CubeAuthoringService({
      catalog: this.libraryCatalog,
      modelSuggestions: this.modelSuggestions,
      dialogs: this.dialogs,
      packService: this.packService,
      toast: this.toast,
    });

    this.cubeCreation = new CubeCreationService({
      captureWorkflow,
      authoring: this.cubeAuthoring,
      getAuthoring:
        options.getCubeAuthoring ??
        (() => {
          throw new Error('SugarCubes native authoring is unavailable.');
        }),
      cubeSave: this.cubeSave,
      toast: this.toast,
      logger: this.adapter.getConsole?.(),
    });

    this.cubeEditorSave = new CubeEditorSaveService({
      getCatalog: getCubeNodeCatalog,
      authoring: this.cubeAuthoring,
      cubeCreation: this.cubeCreation,
      cubeSave: this.cubeSave,
    });

    this.layoutService = new CubeLayoutService({
      adapter: this.adapter,
      instanceManager: { scheduleRefresh: (options) => this.scheduleCubeInstanceRefresh(options) },
      dirtyManager: markerChanges,
    });

    this.containmentService = new CubeContainmentService();
    this.collisionService = new CubeCollisionService();
    this.boundsReconciler = new CubeBoundsReconciler();
    this.rendererGeometry = new RendererGeometryCoordinator({
      adapter: this.adapter,
      scheduler: this.scheduler,
      onStabilized: (graph) => {
        this.legacyMarkers
          .forGraph(graph)
          ?.instances.refresh({ graph, reason: 'renderer-geometry', force: true });
        this.scheduleCubeDirtyRefresh({ graph, reason: 'renderer-geometry' });
      },
    });

    this.overlayManager = new OverlayManager({
      adapter: this.adapter,
      events: this.events,
      scheduler: this.scheduler,
      storage: this.storage,
      libraryCatalog: this.libraryCatalog,
      saveService: this.cubeSave,
      saveDraft: (instanceId, graphSummary) =>
        this.cubeCreation.saveDraft(instanceId, graphSummary ?? {}),
      toast: this.toast,
      requestDirtyRefresh: (opts: DirtyRefreshOptions) => this.scheduleCubeDirtyRefresh(opts),
      layoutService: this.layoutService,
      containmentService: this.containmentService,
      collisionService: this.collisionService,
      boundsReconciler: this.boundsReconciler,
      workflowLibraryState: this.workflowLibraryState,
      workflowLibraryActions: this.workflowLibraryActions,
      icons: this.runtimeCaches.images.icons,
    });
  }

  /** Publish definition updates to consumers without assigning them cache ownership. */
  handleDefinitionUpdate(definitionKey: string, entry: CubeDefinitionEntry): void {
    const graph = availableComfyApplicationGraph(this.adapter?.getApp?.());
    if (entry?.status === 'ready' && entry?.payload) {
      this.events?.emit?.('cube:definition:loaded', {
        cubeId: entry.cubeId,
        definitionKey,
        entry,
        graph,
      });
    }
    if (graph) {
      this.scheduleCubeDirtyRefresh({ graph, reason: 'definition-update' });
    }
  }

  /** Report completed installation to the desktop startup probe for this UI lifetime. */
  get _setupDone(): boolean {
    return this.installed && !this.disposed;
  }

  /** Share installation across concurrent callers, releasing acquired hooks on failure. */
  setup(): Promise<void> {
    if (this.disposed) return Promise.reject(new Error('SugarCubes UI was disposed.'));
    this.setupTask ??= this.install().catch((error: unknown) => {
      this.releaseGraphHooks();
      this.setupTask = null;
      throw error;
    });
    return this.setupTask;
  }

  private async install(): Promise<void> {
    // Native configuration must restore metadata before we can detect a managed group.
    this.releaseGroupSerialization = ensureGroupSerialization(this.adapter);
    const metadataResult = await this.api.getStatus();
    if (this.disposed) return;
    if (!metadataResult.response.ok) {
      throw new Error('SugarCubes workflow node-pack metadata could not be loaded.');
    }
    this.workflowNodePackMetadata.updateFromStatus(metadataResult.data);
    await Promise.all([this.modelSuggestions.setup(), this.libraryCatalog.refresh()]);
    if (this.disposed) return;
    await this.flavorService.setup();
    if (this.disposed) return;
    this.rendererGeometry.setup();
    this.releaseInstanceRefresh = this.events.on('cube:instances:refresh', (options: unknown) => {
      if (!options || typeof options !== 'object') {
        return;
      }
      this.scheduleCubeInstanceRefresh(options as InstanceRefreshOptions);
    });
    this.overlayManager.setup();
    this.installed = true;
  }

  private releaseGraphHooks(): void {
    this.releaseInstanceRefresh?.();
    this.releaseInstanceRefresh = null;
    this.releaseGroupSerialization?.();
    this.releaseGroupSerialization = null;
  }

  /** Retire workflow results derived from a catalog that a local mutation just changed. */
  retireWorkflowCatalogResults(): void {
    this.workflowLibraryState.invalidateCatalog();
    this.runtimeCaches.invalidateLibrary();
  }

  dispose(): void {
    this.disposed = true;
    try {
      this.workflowLibraryState.clear();
      this.rendererGeometry.dispose();
      this.overlayManager.dispose();
      this.libraryCatalog.dispose();
      this.legacyMarkers.dispose();
      this.flavorService.dispose();
    } finally {
      this.releaseGraphHooks();
    }
  }

  async listCubes(): Promise<UnknownRecord> {
    const { data } = await this.api.list();
    return data;
  }

  async previewCube(cubeId: string): Promise<UnknownRecord> {
    const { data } = await this.api.preview(cubeId);
    return data;
  }

  scheduleCubeInstanceRefresh(options: InstanceRefreshOptions = {}): void {
    this.legacyMarkers.forGraph(options.graph)?.instances.scheduleRefresh(options);
  }

  scheduleCubeDirtyRefresh(options: DirtyRefreshOptions = {}): void {
    this.legacyMarkers.forGraph(options.graph)?.dirty.requestRefresh(options);
  }
}
