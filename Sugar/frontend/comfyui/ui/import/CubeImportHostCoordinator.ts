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

import { nullableComfyApplicationGraph } from '../core/ComfyApplicationGraph.js';
import { comfyCommandIds } from '../core/ComfyCommandIds.js';
import { comfyCommandServiceOr, rawComfyCommandExecutor } from '../core/ComfyCommandService.js';
import { comfyExtensionManager } from '../core/ComfyExtensionManager.js';
import type { SugarCubesUI } from '../SugarCubesUI.js';
import type { ComfyCubeRuntime } from '../cube/ComfyCubeRuntimeContract.js';
import { CubeHostFeedback } from '../core/CubeHostFeedback.js';
import type { ComfyApplication } from '../types/graph.js';
import type { Vec2 } from '../types/common.js';
import {
  ComfyCanvasDropOriginAdapter,
  type CubePlacementCanvas,
} from './ComfyCanvasDropOriginAdapter.js';
import { SugarScriptAuthoringApi } from '../sugarscript/SugarScriptAuthoringApi.js';
import { SugarScriptFileDropAdapter } from '../sugarscript/SugarScriptFileDropAdapter.js';
import { WorkflowFileDragAcceptor } from './WorkflowFileDragAcceptor.js';
import { SugarScriptImportService } from '../sugarscript/SugarScriptImportService.js';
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
  markUnsavedOutputs,
  readUnsavedOutputInstances,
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
  openSugarScriptFile(name: string, source: string): Promise<unknown>;
  /** Bring a dropped generated image's run back to the output canvas of the workflow it opened. */
  restoreRun(file: File, runId: string): Promise<unknown>;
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
  readonly #sugarScriptImages: SugarScriptImageFileHostAdapter | null;

  constructor(options: CubeImportHostCoordinatorOptions) {
    this.#ui = options.ui;
    this.#app = options.app;
    this.#feedback = options.feedback;
    this.#getRuntime = options.getRuntime;
    this.#relations = options.relations;
    const { adapter } = this.#ui;
    this.#dropOrigin = new ComfyCanvasDropOriginAdapter({
      getCanvas: () => adapter.getCanvas() as CubePlacementCanvas | null,
      logger: options.logger,
    });
    this.#sugarScriptApi = new SugarScriptAuthoringApi(this.#ui.api);
    this.#legacyWorkflowApi = new LegacyWorkflowAuthoringApi(this.#ui.api);
    const document = adapter.getDocument();
    this.#sugarScriptFiles = document
      ? new SugarScriptFileDropAdapter({
          document,
          openFile: (name, source) => options.openSugarScriptFile(name, source),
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
          importSource: (source) => this.importSugarScript(source),
          importWorkflow: (workflow, source) => this.openLegacyWorkflow(workflow, source),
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
    const runtime = this.#getRuntime();
    runtime.graphScope.assertCurrentRoot('SugarScript import');
    const graph = this.#app?.graph;
    if (!graph) throw new Error('Comfy root graph is unavailable.');
    return new SugarScriptImportService(
      this.#sugarScriptApi,
      this.#nativeWorkflowMaterializer(runtime, graph),
      {
        recordExact: (fields) => recordExactIntegers(graph, fields),
        adoptNodeLinks: (instanceIds, links) =>
          this.#relations().adoptNodeLinks(instanceIds, links),
        adoptRelations: (instanceIds, script) =>
          this.#relations().adoptScriptRelations(instanceIds, script),
        carry: (workflow) => {
          carryScriptComposition(graph, workflow);
          markUnsavedOutputs(graph, readUnsavedOutputInstances(workflow));
        },
      },
    ).import(source, origin);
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
    source?: string,
  ): Promise<NativeWorkflowMaterializationResult> {
    return this.#legacyWorkflows().open(workflow, source, async () => {
      await this.#openBlankWorkflow();
      return this.computeDropOrigin();
    });
  }

  /** Ask Comfy for a new blank workflow and wait until it is the one on screen. */
  async #openBlankWorkflow(): Promise<void> {
    const app: unknown = this.#app;
    const manager = comfyExtensionManager(app, null);
    const command = comfyCommandServiceOr(manager, null);
    const execute = command == null ? undefined : rawComfyCommandExecutor(command);
    if (!command || typeof execute !== 'function')
      throw new Error('Comfy cannot open a new workflow for this file.');
    await Reflect.apply(execute, command, [comfyCommandIds.newBlankWorkflow]);
  }

  /** Bind the persisted-workflow import to the current root graph. */
  #legacyWorkflows(): LegacyWorkflowImportService {
    const runtime = this.#getRuntime();
    runtime.graphScope.assertCurrentRoot('persisted Cube workflow import');
    const graph = this.#app?.graph;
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
