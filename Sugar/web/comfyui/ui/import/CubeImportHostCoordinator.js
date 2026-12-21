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
import { nullableComfyApplicationGraph, optionalComfyApplicationGraph, } from '../core/ComfyApplicationGraph.js';
import { ComfyCanvasDropOriginAdapter } from './ComfyCanvasDropOriginAdapter.js';
import { SugarScriptAuthoringApi } from '../sugarscript/SugarScriptAuthoringApi.js';
import { SugarScriptFileDropAdapter } from '../sugarscript/SugarScriptFileDropAdapter.js';
import { WorkflowFileDragAcceptor } from './WorkflowFileDragAcceptor.js';
import { SugarScriptCompileError, SugarScriptImportService, } from '../sugarscript/SugarScriptImportService.js';
import { isSugarScriptFileHost, SugarScriptImageFileHostAdapter, } from '../sugarscript/SugarScriptImageFileHostAdapter.js';
import { SugarScriptWorkflowArtifactCompanionService } from '../sugarscript/SugarScriptWorkflowArtifactCompanionService.js';
import { NativeWorkflowMaterializer } from '../workflow/NativeWorkflowMaterializer.js';
import { LegacyWorkflowAuthoringApi } from '../workflow/LegacyWorkflowAuthoringApi.js';
import { LegacyWorkflowImportService } from '../workflow/LegacyWorkflowImportService.js';
import { recordExactIntegers } from '../workflow/ExactIntegerRelations.js';
import { carryScriptComposition, applyScriptOutputChoices, } from '../workflow/ImportedScriptState.js';
/** Own native workflow import entrypoints and their file adapters. */
export class CubeImportHostCoordinator {
    #ui;
    #app;
    #feedback;
    #getRuntime;
    #relations;
    #dropOrigin;
    #sugarScriptApi;
    #legacyWorkflowApi;
    #sugarScriptFiles;
    #openWorkflow;
    #sugarScriptImages;
    constructor(options) {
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
        if (document)
            new WorkflowFileDragAcceptor(document).setup();
        this.#sugarScriptImages = isSugarScriptFileHost(this.#app)
            ? new SugarScriptImageFileHostAdapter({
                host: this.#app,
                beginFile: options.beginFile,
                importSource: (source, intent) => options.openSugarScriptFile(intent.file.name.replace(/\.png$/i, '') + '.sugar', source, intent),
                importWorkflow: (workflow, source, intent) => this.openLegacyWorkflow(workflow, source, intent),
                validateWorkflow: (workflow) => this.#legacyWorkflowApi.compile(workflow),
                retainWorkflowSource: (source) => new SugarScriptWorkflowArtifactCompanionService(this.#sugarScriptApi, () => nullableComfyApplicationGraph(this.#app)).retain(source),
                restoreRun: options.restoreRun,
                feedback: this.#ui.toast,
                readErrorMessage: (error) => this.#feedback.readErrorMessage(error),
            })
            : null;
        this.#sugarScriptImages?.setup();
    }
    /** Return the current graph-space drop origin. */
    computeDropOrigin() {
        return this.#dropOrigin.compute();
    }
    /** Compile source and atomically create a self-contained native Cube workflow. */
    async importSugarScript(source, origin = this.computeDropOrigin()) {
        const graph = nullableComfyApplicationGraph(this.#app);
        const build = await this.prepareSugarScript(source);
        if (nullableComfyApplicationGraph(this.#app) !== graph)
            throw new Error('The workflow changed before import.');
        return build(origin);
    }
    /** Compile a script before any destination is opened and bind its graph only at build time. */
    async prepareSugarScript(source) {
        const response = await this.#sugarScriptApi.compile(source);
        if (!response.plan)
            throw new SugarScriptCompileError(response.diagnostics);
        return (origin = this.computeDropOrigin()) => this.#buildScript(response, source, origin);
    }
    /** Materialize in the currently committed destination. */
    #buildScript(response, source, origin) {
        const runtime = this.#getRuntime();
        runtime.graphScope.assertCurrentRoot('SugarScript import');
        const graph = optionalComfyApplicationGraph(this.#app);
        if (!graph)
            throw new Error('Comfy root graph is unavailable.');
        return new SugarScriptImportService(this.#nativeWorkflowMaterializer(runtime, graph), {
            recordExact: (fields) => recordExactIntegers(graph, fields),
            adoptNodeLinks: (instanceIds, links) => this.#relations().adoptNodeLinks(instanceIds, links),
            adoptRelations: (instanceIds, script) => this.#relations().adoptScriptRelations(instanceIds, script),
            carry: (workflow, unsavedOutputs, unpublishedOutputs) => {
                carryScriptComposition(graph, workflow);
                applyScriptOutputChoices(graph, unsavedOutputs, unpublishedOutputs);
            },
        }).materialize(response, source, origin);
    }
    /** Reconcile and atomically import a persisted group-era Cube workflow. */
    async importLegacyWorkflow(workflow, origin = this.computeDropOrigin(), source) {
        return this.#legacyWorkflows().import(workflow, origin, source);
    }
    /**
     * Open a workflow a file carries in a workflow of its own, as Comfy opens any workflow file.
     * The file's Cubes keep their identities, so adding them to the workflow already open would
     * merge two workflows, or fail where both hold the same Cube.
     */
    async openLegacyWorkflow(workflow, source, intent) {
        const response = await this.#legacyWorkflowApi.compile(workflow, source);
        if (!response.plan)
            throw new Error('Persisted Cube workflow produced no native plan.');
        const title = intent.file.name.replace(/\.(json|png|webp)$/i, '') || 'Imported Workflow';
        return this.#openWorkflow(title, () => this.#legacyWorkflows().materialize(response, this.computeDropOrigin(), workflow), intent);
    }
    /** Bind the persisted-workflow import to the current root graph. */
    #legacyWorkflows() {
        const runtime = this.#getRuntime();
        runtime.graphScope.assertCurrentRoot('persisted Cube workflow import');
        const graph = optionalComfyApplicationGraph(this.#app);
        if (!graph)
            throw new Error('Comfy root graph is unavailable.');
        return new LegacyWorkflowImportService(this.#legacyWorkflowApi, this.#nativeWorkflowMaterializer(runtime, graph), (fields) => recordExactIntegers(graph, fields), (instanceIds, links) => this.#relations().adoptNodeLinks(instanceIds, links));
    }
    /** Build the shared native workflow mutation owner for one root graph. */
    #nativeWorkflowMaterializer(runtime, graph) {
        return new NativeWorkflowMaterializer(runtime.placement, graph, {
            register: (payload) => runtime.registerSubgraphs(payload),
            discard: (ids) => runtime.discardSubgraphs(ids),
        });
    }
}
