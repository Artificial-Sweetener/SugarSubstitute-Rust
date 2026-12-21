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
/** Coordinate native workflow imports and SugarScript host adapters. */

import type { WorkflowFileIntent } from '../core/file_drag/DraggedFiles.js';
import {
  nullableComfyApplicationGraph,
  optionalComfyApplicationGraph,
} from '../core/ComfyApplicationGraph.js';
import type { SugarCubesUI } from '../SugarCubesUI.js';
import type { ComfyCubeRuntime } from '../cube/ComfyCubeRuntimeContract.js';
import { CubeHostFeedback } from '../core/CubeHostFeedback.js';
import type { ComfyApplication } from '../types/graph.js';
import type { Vec2 } from '../types/common.js';
import { ComfyCanvasDropOriginAdapter } from './ComfyCanvasDropOriginAdapter.js';
import { SugarScriptAuthoringApi } from '../sugarscript/SugarScriptAuthoringApi.js';
import { SugarScriptFileDropAdapter } from '../sugarscript/SugarScriptFileDropAdapter.js';
import { WorkflowFileDragAcceptor } from './WorkflowFileDragAcceptor.js';
import {
  SugarScriptCompileError,
  SugarScriptImportService,
} from '../sugarscript/SugarScriptImportService.js';
import {
  isSugarScriptFileHost,
  SugarScriptImageFileHostAdapter,
} from '../sugarscript/SugarScriptImageFileHostAdapter.js';
import type { NativeWorkflowMaterializationResult } from '../workflow/NativeWorkflowMaterializer.js';
import { SugarScriptWorkflowArtifactCompanionService } from '../sugarscript/SugarScriptWorkflowArtifactCompanionService.js';
import { NativeWorkflowMaterializer } from '../workflow/NativeWorkflowMaterializer.js';
import { LegacyWorkflowAuthoringApi } from '../workflow/LegacyWorkflowAuthoringApi.js';
import type { ImportedNodeLink } from '../workflow/ImportedNodeLinks.js';
import { LegacyWorkflowImportService } from '../workflow/LegacyWorkflowImportService.js';
import { recordExactIntegers } from '../workflow/ExactIntegerRelations.js';
import {
  carryScriptComposition,
  applyScriptOutputChoices,
  type ImportedScriptRelations,
} from '../workflow/ImportedScriptState.js';

interface ImportLogger {
  warn(...values: unknown[]): void;
}

interface CubeImportHostCoordinatorOptions {
  ui: SugarCubesUI;
  app: ComfyApplication | null;
  feedback: CubeHostFeedback;
  getRuntime: () => ComfyCubeRuntime;
  logger: ImportLogger;
  /** Resolve the owner of the values Cubes share, once the workflow's relations exist. */
  relations: () => ImportedCubeRelations;
  /** Open a dropped Sugar script, by its file name and text, in a workflow tab of its own. */
  beginFile(file: File, active: () => boolean): WorkflowFileIntent;
  openSugarScriptFile(name: string, source: string, intent: WorkflowFileIntent): Promise<unknown>;
  /** Bring a dropped generated image's run back to the output canvas of the workflow it opened. */
  restoreRun(intent: WorkflowFileIntent, runId: string): Promise<unknown>;
  openWorkflow<T>(name: string, build: () => T, intent: WorkflowFileIntent): Promise<T>;
}

/** What importing Cubes asks of the owner of the values Cubes share. */
export interface ImportedCubeRelations {
  /** Give the named Cube instances exactly the node links their file recorded. */
  adoptNodeLinks(instanceIds: readonly string[], links: readonly ImportedNodeLink[]): void;
  /** Give the named Cube instances the overrides, own values and fixed seeds of their script. */
  adoptScriptRelations(instanceIds: readonly string[], script: ImportedScriptRelations): void;
}

/** Own native workflow import entrypoints and their file adapters. */
export class CubeImportHostCoordinator {
  readonly #ui: SugarCubesUI;
  readonly #app: ComfyApplication | null;
  readonly #feedback: CubeHostFeedback;
  readonly #getRuntime: () => ComfyCubeRuntime;
  readonly #relations: () => ImportedCubeRelations;
  readonly #dropOrigin: ComfyCanvasDropOriginAdapter;
  readonly #sugarScriptApi: SugarScriptAuthoringApi;
  readonly #legacyWorkflowApi: LegacyWorkflowAuthoringApi;
  readonly #sugarScriptFiles: SugarScriptFileDropAdapter | null;
  readonly #openWorkflow: CubeImportHostCoordinatorOptions['openWorkflow'];
  readonly #sugarScriptImages: SugarScriptImageFileHostAdapter | null;

  constructor(options: CubeImportHostCoordinatorOptions) {
    this.#ui = options.ui;
    this.#app = options.app;
    this.#feedback = options.feedback;
    this.#getRuntime = options.getRuntime;
    this.#relations = options.relations;
    this.#openWorkflow = options.openWorkflow;
    const { adapter } = this.#ui;
    this.#dropOrigin = new ComfyCanvasDropOriginAdapter({
      getCanvas: () => adapter.getCanvas(),
      logger: options.logger,
    });
    this.#sugarScriptApi = new SugarScriptAuthoringApi(this.#ui.api);
    this.#legacyWorkflowApi = new LegacyWorkflowAuthoringApi(this.#ui.api);
    const document = adapter.getDocument();
    this.#sugarScriptFiles = document
      ? new SugarScriptFileDropAdapter({
          document,
          beginFile: options.beginFile,
          openFile: options.openSugarScriptFile,
          feedback: this.#ui.toast,
          readErrorMessage: (error) => this.#feedback.readErrorMessage(error),
        })
      : null;
    this.#sugarScriptFiles?.setup();
    // After the SugarScript owner, so a `.sugar` file is still answered by it first.
    if (document) new WorkflowFileDragAcceptor(document).setup();
    this.#sugarScriptImages = isSugarScriptFileHost(this.#app)
      ? new SugarScriptImageFileHostAdapter({
          host: this.#app,
          beginFile: options.beginFile,
          importSource: (source, intent) =>
            options.openSugarScriptFile(
              intent.file.name.replace(/\.png$/i, '') + '.sugar',
              source,
              intent,
            ),
          importWorkflow: (workflow, source, intent) =>
            this.openLegacyWorkflow(workflow, source, intent),
          validateWorkflow: (workflow) => this.#legacyWorkflowApi.compile(workflow),
          retainWorkflowSource: (source) =>
            new SugarScriptWorkflowArtifactCompanionService(this.#sugarScriptApi, () =>
              nullableComfyApplicationGraph(this.#app),
            ).retain(source),
          restoreRun: options.restoreRun,
          feedback: this.#ui.toast,
          readErrorMessage: (error) => this.#feedback.readErrorMessage(error),
        })
      : null;
    this.#sugarScriptImages?.setup();
  }

  /** Return the current graph-space drop origin. */
  computeDropOrigin(): Vec2 {
    return this.#dropOrigin.compute();
  }

  /** Compile source and atomically create a self-contained native Cube workflow. */
  async importSugarScript(
    source: string,
    origin: Vec2 = this.computeDropOrigin(),
  ): Promise<NativeWorkflowMaterializationResult> {
    const graph = nullableComfyApplicationGraph(this.#app);
    const build = await this.prepareSugarScript(source);
    if (nullableComfyApplicationGraph(this.#app) !== graph)
      throw new Error('The workflow changed before import.');
    return build(origin);
  }

  /** Compile a script before any destination is opened and bind its graph only at build time. */
  async prepareSugarScript(
    source: string,
  ): Promise<(origin?: Vec2) => NativeWorkflowMaterializationResult> {
    const response = await this.#sugarScriptApi.compile(source);
    if (!response.plan) throw new SugarScriptCompileError(response.diagnostics);
    return (origin = this.computeDropOrigin()) => this.#buildScript(response, source, origin);
  }

  /** Materialize in the currently committed destination. */
  #buildScript(
    response: Awaited<ReturnType<SugarScriptAuthoringApi['compile']>>,
    source: string,
    origin: Vec2,
  ): NativeWorkflowMaterializationResult {
    const runtime = this.#getRuntime();
    runtime.graphScope.assertCurrentRoot('SugarScript import');
    const graph = optionalComfyApplicationGraph(this.#app);
    if (!graph) throw new Error('Comfy root graph is unavailable.');
    return new SugarScriptImportService(this.#nativeWorkflowMaterializer(runtime, graph), {
      recordExact: (fields) => recordExactIntegers(graph, fields),
      adoptNodeLinks: (instanceIds, links) => this.#relations().adoptNodeLinks(instanceIds, links),
      adoptRelations: (instanceIds, script) =>
        this.#relations().adoptScriptRelations(instanceIds, script),
      carry: (workflow, unsavedOutputs, unpublishedOutputs) => {
        carryScriptComposition(graph, workflow);
        applyScriptOutputChoices(graph, unsavedOutputs, unpublishedOutputs);
      },
    }).materialize(response, source, origin);
  }

  /** Reconcile and atomically import a persisted group-era Cube workflow. */
  async importLegacyWorkflow(
    workflow: Record<string, unknown>,
    origin: Vec2 = this.computeDropOrigin(),
    source?: string,
  ): Promise<NativeWorkflowMaterializationResult> {
    return this.#legacyWorkflows().import(workflow, origin, source);
  }

  /**
   * Open a workflow a file carries in a workflow of its own, as Comfy opens any workflow file.
   * The file's Cubes keep their identities, so adding them to the workflow already open would
   * merge two workflows, or fail where both hold the same Cube.
   */
  async openLegacyWorkflow(
    workflow: Record<string, unknown>,
    source: string | undefined,
    intent: WorkflowFileIntent,
  ): Promise<NativeWorkflowMaterializationResult> {
    const response = await this.#legacyWorkflowApi.compile(workflow, source);
    if (!response.plan) throw new Error('Persisted Cube workflow produced no native plan.');
    const title = intent.file.name.replace(/\.(json|png|webp)$/i, '') || 'Imported Workflow';
    return this.#openWorkflow(
      title,
      () => this.#legacyWorkflows().materialize(response, this.computeDropOrigin(), workflow),
      intent,
    );
  }

  /** Bind the persisted-workflow import to the current root graph. */
  #legacyWorkflows(): LegacyWorkflowImportService {
    const runtime = this.#getRuntime();
    runtime.graphScope.assertCurrentRoot('persisted Cube workflow import');
    const graph = optionalComfyApplicationGraph(this.#app);
    if (!graph) throw new Error('Comfy root graph is unavailable.');
    return new LegacyWorkflowImportService(
      this.#legacyWorkflowApi,
      this.#nativeWorkflowMaterializer(runtime, graph),
      (fields) => recordExactIntegers(graph, fields),
      (instanceIds, links) => this.#relations().adoptNodeLinks(instanceIds, links),
    );
  }

  /** Build the shared native workflow mutation owner for one root graph. */
  #nativeWorkflowMaterializer(
    runtime: ComfyCubeRuntime,
    graph: NonNullable<ComfyApplication['graph']>,
  ): NativeWorkflowMaterializer {
    return new NativeWorkflowMaterializer(runtime.placement, graph, {
      register: (payload) => runtime.registerSubgraphs(payload),
      discard: (ids) => runtime.discardSubgraphs(ids),
    });
  }
}
