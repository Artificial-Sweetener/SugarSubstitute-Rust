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
 * Own the SugarCubes host integration layer in `frontend/comfyui/ui.js`.
 */
import { optionalComfyApplicationCanvas } from './ui/core/ComfyApplicationCanvas.js';
import { optionalComfyApplicationGraph } from './ui/core/ComfyApplicationGraph.js';
import { redrawAttachedComfyCanvas } from './ui/graph/ComfyGraphRedraw.js';
import { activeComfyGraph } from './ui/graph/ComfyActiveGraph.js';
import { app } from '/scripts/app.js';
import { HostGraphConfigurationSequence } from './ui/cube/HostGraphConfigurationSequence.js';
import { api } from '/scripts/api.js';
import { announcedSetup } from './ui/core/updates/PageLoadReport.js';
import { createEditorActionsRuntime } from './ui/editor_actions/EditorActionsComposition.js';
import { createComfyCubeRuntime } from './ui/cube/ComfyCubeRuntime.js';
import { ComfyCubeRuntimeLifecycle } from './ui/cube/ComfyCubeRuntimeLifecycle.js';
import { projectCubeProximityPreviewLinks } from './ui/surface/CubeProximityPreviewLinks.js';
import { CubeAuthoringHostCommands } from './ui/cube/CubeAuthoringHostCommands.js';
import { createCubeHostExecution } from './ui/cube/execution/CubeHostExecutionComposition.js';
import { createWorkflowCanvasComposition } from './ui/relations/WorkflowCanvasComposition.js';
import { ComfyCanvasHistoryAdapter } from './ui/surface/ComfyCanvasHistoryAdapter.js';
import { proximityWorkflowConnections } from './ui/overlays/proximity/ProximityWorkflowConnections.js';
import { NativeSubgraphBoundaryResolver } from './ui/cube/graph/NativeSubgraphBoundaryResolver.js';
import { buildShiftedPlacementPayload } from './ui/import/PlacementPayload.js';
import { CubeImportHostCoordinator } from './ui/import/CubeImportHostCoordinator.js';
import { createProjects } from './ui/projects/ProjectComposition.js';
import { sugarCubesCommandRegistration } from './ui/SugarCubesCommands.js';
import { createPublicApi, getSugarCubesUI } from './ui/index.js';
import { createHostSettingsComposition } from './ui/settings/HostSettingsComposition.js';
import { attachSavingRunContext } from './ui/output_saving/ComfySavingRunContext.js';
import { CubeHostAffordanceController } from './ui/affordance/CubeHostAffordanceController.js';
import { CubeAffordanceHostLifecycle } from './ui/affordance/CubeAffordanceHostLifecycle.js';
import { notifyComfyGraphCleared } from './ui/affordance/ComfyGraphClearNotifier.js';
import { createComfyCubePickerIntegration } from './ui/picker/ComfyCubePickerComposition.js';
import { CubeCatalogInvalidationCoordinator } from './ui/core/CubeCatalogInvalidationCoordinator.js';
import { CubeGraphInventory } from './ui/cube/node/CubeGraphInventory.js';
import { CubeGraphConfigurationLifecycle } from './ui/cube/CubeGraphConfigurationLifecycle.js';
import { CubeExtensionSetupLifecycle } from './ui/cube/CubeExtensionSetupLifecycle.js';
import { CubeHostFeedback } from './ui/core/CubeHostFeedback.js';
import { createSugarCubesDebugApi } from './ui/debug/SugarCubesDebugApi.js';
import { createCubeStackCommands } from './ui/surface/stack/CubeStackCommands.js';
import { ScrollSurfaceWheelHost } from './ui/surface/ScrollSurfaceWheelHost.js';
import { ModelPickerHost } from './ui/model_library/ModelPickerHost.js';
import { ComfyOutputThumbnailSource } from './ui/model_library/ComfyOutputThumbnailSource.js';
import { modelBackgroundReporter } from './ui/model_library/ModelBackgroundDiagnostics.js';
import { ModelUpdateClient } from './ui/model_library/ModelUpdateClient.js';
import { ModelUpdateLifecycle } from './ui/model_library/ModelUpdateLifecycle.js';
import { ModelUpdateSettings } from './ui/model_library/ModelUpdateSettings.js';
import { ModelProviderSettings } from './ui/model_library/ModelProviderSettings.js';
import { ModelProviderCacheSettings } from './ui/model_library/ModelProviderCacheSettings.js';
import { ModelProviderCacheClient } from './ui/model_library/ModelProviderCacheClient.js';
import { ModelProviderPreferenceClient } from './ui/model_library/ModelProviderPreferences.js';
import { createModelCatalogServices } from './ui/model_library/ModelCatalogComposition.js';
import { CubePromptEditorHost } from './ui/prompt_editor/CubePromptEditorHost.js';
import { setupPromptEditing } from './ui/prompt_editor/PromptEditingSetup.js';
import { OwnedSurfaceAppearance } from './ui/surface/appearance/OwnedSurfaceAppearance.js';
import { ModelDetectorClient } from './ui/model_library/ModelDetectorClient.js';
import { refreshNativeNodeCards } from './ui/surface/NativeNodeCardRefresh.js';
import { CivitaiCredentialClient } from './ui/model_library/CivitaiCredentialClient.js';
import { ModelRootClient } from './ui/model_library/ModelRootClient.js';
import { ModelLibrarySettings } from './ui/model_library/ModelLibrarySettings.js';
import { desktopSessionFailureReporter } from './ui/workflow/application/DesktopSessionFailureNotice.js';
let invalidateCubeCatalogs = async () => undefined;
/** Provide the authoritative UI service graph for this host extension instance. */
const ui = getSugarCubesUI({
    forceNew: true,
    adapterOptions: { app, api },
    getCubeAuthoring: () => requireCubeRuntime().authoring,
    getCubeNodeCatalog: () => cubeRuntimeLifecycle.current()?.nodes ?? null,
    validateCubePersistence: () => assertNoNestedCubes('save SugarCubes'),
    invalidateCubeCatalogs: () => invalidateCubeCatalogs(),
});
export { buildShiftedPlacementPayload, ui as sugarCubesUI };
const cubeAuthoringCommands = new CubeAuthoringHostCommands({
    canAuthor: () => requireCubeRuntime().graphScope.isCurrentRoot(),
    createCubeFromSelection: () => ui.cubeCreation.startCreateCubeFromSelection(),
    createCubeFromSubgraph: () => ui.cubeCreation.startCreateCubeFromSelectedSubgraph(),
    createEmptyCube: () => ui.cubeCreation.startCreateEmptyCube(),
});
const { adapter, overlayManager, workflowPreconfiguration: cubePreconfiguration } = ui;
const appRef = adapter.getApp();
const windowRef = adapter.getWindow();
const documentRef = adapter.getDocument();
const logger = adapter.getConsole() ?? console;
const hostFeedback = new CubeHostFeedback({ toast: ui.toast });
const cubeRuntimeLifecycle = new ComfyCubeRuntimeLifecycle(createCubeRuntime);
const { workflowExecution, workflowFields, canvasInputs, editorDimensions, prompts, workspace: createWorkflowWorkspace, } = createWorkflowCanvasComposition({
    api,
    notify: (severity, title, message) => pushToastMessage(severity, title, message),
    hostNotices: hostFeedback,
    app: appRef,
    document: documentRef ?? document,
    getLiteGraph: () => adapter.getLiteGraph?.(),
    stackControls: () => workflowWorkspace.masonry.stackControls(),
    getCubeOrder: () => cubeRuntimeLifecycle.current()?.chain.order() ?? null,
    getCardState: () => cubeRuntimeLifecycle.current()?.cardState ?? null,
    getConnections: (graph) => proximityWorkflowConnections(overlayManager.proximity, graph),
    logger,
    memory: ui.memory,
    reportPresentationError: (error) => {
        logger.error('SugarCubes presentation failed', { error });
        pushToastMessage('error', 'Interface unavailable', readErrorMessage(error));
    },
    reportRelationError: (error) => {
        logger.error('SugarCubes workflow relations failed', { error });
        pushToastMessage('error', 'Shared field unavailable', readErrorMessage(error));
    },
});
const { appearance, relations, frame, setupPresentation } = workflowFields;
const cubePicker = createComfyCubePickerIntegration({
    appearance: appearance.state,
    onStackApplied: () => workflowWorkspace.masonry.refresh(),
    api: ui.api,
    app,
    document: documentRef ?? document,
    getLiteGraph: () => adapter.getLiteGraph?.(),
    getNodeRenderer: () => adapter.getNodeRenderer?.(),
    getRuntime: requireCubeRuntime,
    logger,
    reportError: (summary, detail) => pushToastMessage('error', summary, detail),
    isProximityStrict: () => Boolean(overlayManager.proximity.settings.strict),
});
const cubeCatalogInvalidation = new CubeCatalogInvalidationCoordinator({
    refreshPicker: () => cubePicker.refresh(),
    refreshLibrary: () => ui.libraryCatalog.refresh({ force: true }),
    retireCatalogResults: () => ui.retireWorkflowCatalogResults(),
    logger,
});
invalidateCubeCatalogs = () => cubeCatalogInvalidation.invalidate();
const nativeBoundaryResolver = new NativeSubgraphBoundaryResolver(logger);
const { queue: promptQueueBridge, prepareAnalysisPrompt } = createCubeHostExecution({
    api,
    execution: workflowExecution,
    logger,
    boundaryResolver: nativeBoundaryResolver,
    getGraph: () => optionalComfyApplicationGraph(appRef),
    getCubes: () => cubeRuntimeLifecycle.current()?.nodes.list() ?? [],
    getStack: () => cubeRuntimeLifecycle.current()?.chain.view() ?? null,
    applyProximity: (payload) => overlayManager.proximity.applyProximityToPrompt(payload),
    prepareCanvasInputs: (payload) => canvasInputs.preparation.prepare(payload),
    prepareRelations: (payload, submission) => {
        try {
            workflowExecution.assertCurrentPrompt(payload);
            return attachSavingRunContext(relations.prepare(payload, submission), workflowExecution.submissionContext(payload));
        }
        catch (error) {
            pushToastMessage('error', 'Workflow run not queued', readErrorMessage(error));
            throw error;
        }
    },
    preflight: () => {
        try {
            assertNoNestedCubes('run this workflow');
        }
        catch (error) {
            pushToastMessage('error', 'SugarCube execution blocked', readErrorMessage(error));
            throw error;
        }
    },
});
/** Validate persisted nesting without requiring renderer or node-factory capabilities. */
function assertNoNestedCubes(action) {
    const rootGraph = optionalComfyApplicationGraph(appRef);
    if (!rootGraph)
        return;
    new CubeGraphInventory(rootGraph).assertNoNestedCubes(action);
}
const cubeAffordanceController = new CubeHostAffordanceController({
    getRuntime: () => cubeRuntimeLifecycle.current(),
    cubeCreation: ui.cubeCreation,
    cubeSave: ui.cubeSave,
    confirm: ui.confirmDialog,
    feedback: ui.toast,
    prepareGraphClear: () => appRef?.clean?.(),
    markGraphDirty: () => {
        redrawAttachedComfyCanvas(optionalComfyApplicationCanvas(appRef));
        const graph = activeComfyGraph(appRef);
        ui.scheduleCubeDirtyRefresh({ ...(graph ? { graph } : {}), reason: 'cube-affordance' });
    },
    announceGraphCleared: () => notifyComfyGraphCleared(api, logger),
});
const cubeAffordances = new CubeAffordanceHostLifecycle({
    getDocument: () => documentRef,
    getCanvas: () => optionalComfyApplicationCanvas(appRef) ?? null,
    controller: cubeAffordanceController,
    logger,
    libraryActions: ui.workflowLibraryActions,
});
/** Construct graph-bound Cube collaborators only after Comfy initializes its graph. */
function createCubeRuntime() {
    const liteGraph = adapter.getLiteGraph?.();
    if (!appRef || !liteGraph || !documentRef) {
        throw new Error('SugarCubes native Cube runtime dependencies are unavailable.');
    }
    const runtime = createComfyCubeRuntime({
        app: appRef,
        api,
        caches: ui.runtimeCaches,
        proximityMatches: () => overlayManager.proximity.liveMatches(optionalComfyApplicationGraph(appRef)),
        isProximityStrict: () => Boolean(overlayManager.proximity.settings.strict),
        reconcileCubeMembership: () => relations.reconcileCubeMembership(),
        liteGraph,
        document: documentRef,
        logger,
        nodePackMetadata: ui.workflowNodePackMetadata,
        openAddCubeMenu: (metadata, anchor) => cubePicker.openAddMenu(metadata, anchor),
        editorMetadata: {
            canEdit: (node) => ui.workflowLibraryPresentation.canEdit(node),
            save: async (node, values) => ui.cubeEditorSave.save(node, values),
            modelSuggestions: () => ui.modelSuggestions.getModelSuggestions(),
        },
        feedback: ui.toast,
        boundaryResolver: nativeBoundaryResolver,
        getWorkflowOutput: (path) => workflowExecution.outputs.output(path),
        getWorkflowPreview: (path) => workflowExecution.outputs.livePreview(path),
        subscribePreviewChanges: (listener) => workflowExecution.outputs.subscribe(listener),
        revealImage: (target) => workflowWorkspace.canvas.reveal(target),
        presentationChanges: ui.workflowLibraryState,
        resolveIdentitySource: (metadata) => ui.workflowLibraryPresentation.resolveSource(metadata),
        onBoundaryGeometryChange: () => overlayManager.proximity.schedulePreview({ graph: activeComfyGraph(appRef) }),
        getPreviewLinks: () => projectCubeProximityPreviewLinks(overlayManager.proximity.settings.enabled, overlayManager.proximity.promptMatches),
    });
    overlayManager.proximity.setEndpointSource(runtime.proximityEndpoints);
    overlayManager.proximity.setMatchSink(runtime.proximityPresentation);
    return runtime;
}
/** Resolve the first-class Cube runtime only when the active graph requires it. */
function requireCubeRuntime() {
    return cubeRuntimeLifecycle.require();
}
const readErrorMessage = (error) => hostFeedback.readErrorMessage(error);
const pushToastMessage = hostFeedback.pushToast.bind(hostFeedback);
const hostSettingsController = createHostSettingsComposition({
    adapter,
    appRef,
    cubeApi: ui.api,
    ui,
    logger,
    pushToast: pushToastMessage,
    readErrorMessage,
    invalidateDependentCatalogs: () => void cubeCatalogInvalidation.invalidate(),
});
const importHostCoordinator = new CubeImportHostCoordinator({
    ui,
    app: appRef,
    feedback: hostFeedback,
    getRuntime: requireCubeRuntime,
    logger,
    relations: () => relations.relations,
    beginFile: (file, active) => projects.beginFile(file, active),
    openSugarScriptFile: (name, source, intent) => projects.open(name, source, intent),
    restoreRun: (intent, runId) => workflowExecution.restoreDroppedImage(intent, runId),
    openWorkflow: (name, build, intent) => projects.openWorkflow(name, build, intent),
});
const extensionSetupLifecycle = new CubeExtensionSetupLifecycle({
    api,
    app: appRef,
    ui,
    settings: hostSettingsController,
    promptQueue: promptQueueBridge,
    execution: workflowExecution,
    logger,
});
const workflowWorkspace = createWorkflowWorkspace({
    saving: hostSettingsController.outputSaving,
    report: (error) => {
        logger.error('SugarCubes output canvas failed', { error });
        pushToastMessage('error', 'Output canvas unavailable', readErrorMessage(error));
    },
    reportSession: desktopSessionFailureReporter(logger, pushToastMessage, readErrorMessage),
}, {
    stack: createCubeStackCommands({
        document: documentRef ?? document,
        appearance: appearance.state,
        frame: frame.mode,
        picker: cubePicker,
        library: ui.workflowLibraryActions,
        dialogs: ui.dialogs,
        getRuntime: () => cubeRuntimeLifecycle.current(),
        resolveSource: (metadata) => ui.workflowLibraryPresentation.resolveSource(metadata),
        reportError: (error) => {
            logger.error('SugarCubes stack action failed.', { error });
            pushToastMessage('error', 'Cube stack unavailable', readErrorMessage(error));
        },
    }),
    getCubes: () => cubeRuntimeLifecycle.current()?.nodes.list() ?? [],
    getCardState: () => cubeRuntimeLifecycle.current()?.cardState ?? null,
    getGraphChanges: () => cubeRuntimeLifecycle.current()?.graphChanges ?? null,
    getConnections: (graph) => proximityWorkflowConnections(overlayManager.proximity, graph),
    getRenderer: () => {
        const runtime = cubeRuntimeLifecycle.current();
        if (!runtime)
            throw new Error('SugarCubes native renderer is unavailable.');
        return runtime.getNativeRenderer();
    },
    notifyRendererFallback: () => pushToastMessage('info', 'Switched to graph view', 'Masonry requires Nodes 2.0.'),
    reportError: (error) => {
        logger.error('SugarCubes workflow masonry failed', { error });
        pushToastMessage('error', 'Masonry unavailable', readErrorMessage(error));
    },
});
const workflowHistory = new ComfyCanvasHistoryAdapter(appRef, documentRef ?? document, relations.commitNativeTransaction, workflowWorkspace.changeTracker);
/** Compose theme-independent native scroll input once for the host document. */
const scrollSurfaceInput = new ScrollSurfaceWheelHost(documentRef ?? document);
/** Compose shared model presentation while preserving the native widget owner. */
const { modelCatalog, modelDiscovery } = createModelCatalogServices(appRef, (path, options) => api.fetchApi(path, options), (message) => pushToastMessage('error', 'Model library', message));
/** Bind prompt editing to the same catalog used by native model controls. */
const promptEditors = new CubePromptEditorHost(documentRef ?? document, modelCatalog, modelBackgroundReporter(logger, 'prompt editor'), new OwnedSurfaceAppearance(document, appearance.state));
const graphConfigurationLifecycle = new CubeGraphConfigurationLifecycle({
    app: appRef,
    ui,
    runtimeLifecycle: cubeRuntimeLifecycle,
    requireRuntime: requireCubeRuntime,
    preconfiguration: cubePreconfiguration,
    affordances: cubeAffordances,
    overlays: overlayManager,
    feedback: hostFeedback,
    promptEditors,
    logger,
});
const modelUpdates = new ModelUpdateClient((path, options) => api.fetchApi(path, options));
const modelDetectors = new ModelDetectorClient((path, options) => api.fetchApi(path, options));
/** Route one kind of model failure through the established SugarCubes feedback owner. */
const reportModelFailure = (failure, title) => (error) => {
    logger.error(failure, { error });
    pushToastMessage('error', title, readErrorMessage(error));
};
const modelUpdateLifecycle = new ModelUpdateLifecycle(window, modelUpdates, modelBackgroundReporter(logger, 'model update lifecycle'));
const modelUpdateSettings = new ModelUpdateSettings(modelUpdates, reportModelFailure('SugarCubes model update failed', 'Model updates unavailable'));
const modelProviderSettings = new ModelProviderSettings(new ModelProviderPreferenceClient((path, options) => api.fetchApi(path, options)), reportModelFailure('SugarCubes model provider settings failed', 'Model provider settings'));
const modelProviderCacheSettings = new ModelProviderCacheSettings(new ModelProviderCacheClient((path, options) => api.fetchApi(path, options)), reportModelFailure('SugarCubes model cache settings failed', 'Model cache'));
const modelPickers = new ModelPickerHost({
    app: appRef,
    document: documentRef ?? document,
    catalog: modelCatalog,
    feedback: (severity, message) => pushToastMessage(severity, 'Model library', message),
    updates: modelUpdates,
    detectors: modelDetectors,
    outputs: new ComfyOutputThumbnailSource(appRef, documentRef ?? document, (executionId) => workflowExecution.outputs.output(executionId)),
    reportError: modelBackgroundReporter(logger, 'model picker'),
    discovery: {
        discovery: modelDiscovery,
        credentials: new CivitaiCredentialClient((path, options) => api.fetchApi(path, options)),
        cubes: () => cubeRuntimeLifecycle.current()?.nodes.list() ?? [],
    },
});
const editorActions = createEditorActionsRuntime(adapter, modelCatalog, logger, hostFeedback, modelPickers, editorDimensions, prepareAnalysisPrompt);
/** Compose shared model-root settings without duplicating persistence or dialog policy. */
const modelLibrarySettings = new ModelLibrarySettings({
    app: appRef,
    catalog: modelCatalog,
    roots: new ModelRootClient((path, options) => api.fetchApi(path, options)),
    reportError: (error) => {
        logger.error('SugarCubes model library settings failed', { error });
        pushToastMessage('error', 'Model library unavailable', readErrorMessage(error));
    },
});
const projects = createProjects({
    app: appRef,
    api,
    cubeApi: ui.api,
    dialogs: ui.dialogs,
    notify: pushToastMessage,
    describe: readErrorMessage,
    prepareScript: (source) => importHostCoordinator.prepareSugarScript(source),
    documentBuilt: () => workflowWorkspace.documentBuilt(),
    stack: () => cubeRuntimeLifecycle.current()?.chain.view() ?? null,
    prepareInputs: (payload) => canvasInputs.preparation.prepare(payload),
    hostDialog: workflowFields.fileChoice,
});
const graphConfiguration = new HostGraphConfigurationSequence({
    canvasInputs,
    history: workflowHistory,
    relations,
    masonry: workflowWorkspace.masonry,
    canvas: workflowWorkspace.canvas,
    picker: cubePicker,
    lifecycle: graphConfigurationLifecycle,
    boundElsewhere: (graph) => cubeRuntimeLifecycle.boundElsewhere(graph),
});
/** Define the ComfyUI extension lifecycle owned by SugarCubes. */
export const sugarCubesExtension = {
    name: 'SugarCubes.UI',
    ...sugarCubesCommandRegistration({
        openCart: () => cubePicker.openCart(),
        workspace: workflowWorkspace,
        projects: projects.commands,
    }),
    addCustomNodeDefs(definitions) {
        canvasInputs.define(definitions);
        return cubePicker.contribute(definitions);
    },
    beforeRegisterVueAppNodeDefs(definitions) {
        cubePicker.orderForVue(definitions);
    },
    registerCustomNodes() {
        cubePicker.activate();
    },
    loadedGraphNode(node) {
        canvasInputs.bindings.loaded(node);
    },
    refreshComboInNodes() {
        refreshNativeNodeCards(documentRef ?? document, { kind: 'reset', reason: 'native-choices' });
    },
    getCanvasMenuItems(canvas) {
        return cubeAuthoringCommands.getCanvasMenuItems(canvas);
    },
    getNodeMenuItems(node) {
        return canvasInputs.surfaces.withNodeMenuItems(node, cubeAffordances.getNodeMenuItems(node));
    },
    setup: announcedSetup(documentRef ?? document, async () => {
        setupPromptEditing({
            app: appRef,
            document: documentRef ?? document,
            logger,
            editors: promptEditors,
            regions: canvasInputs.surfaces.regions,
            prompts,
            models: modelPickers,
        });
        await extensionSetupLifecycle.setup();
        workflowHistory.install();
        relations.setup();
        workflowWorkspace.setup();
        scrollSurfaceInput.setup();
        setupPresentation();
        modelPickers.setup();
        canvasInputs.setup();
        await editorActions.setup();
        modelLibrarySettings.setup();
        modelUpdateSettings.setup(appRef);
        modelProviderSettings.setup(appRef);
        modelProviderCacheSettings.setup(appRef);
        modelUpdateLifecycle.start();
    }),
    beforeConfigureGraph: graphConfiguration.begin,
    afterConfigureGraph: graphConfiguration.finish,
    afterLoadGraph: () => graphConfiguration.adoptPresented(appRef),
};
app.registerExtension(sugarCubesExtension);
const debugApi = createSugarCubesDebugApi({
    ui,
    app: appRef,
    canvas: () => workflowWorkspace.canvas.diagnostics(),
});
if (windowRef) {
    Object.assign(windowRef, {
        SugarCubes: createPublicApi(ui, {
            setSubstituteFrame: (enabled) => frame.mode.setEnabled(enabled),
            desktopFrame: frame,
            openLibrary: () => cubePicker.openCart(),
            importSugarScript: (source) => importHostCoordinator.importSugarScript(source),
        }),
        SugarCubesDebug: debugApi,
    });
}
