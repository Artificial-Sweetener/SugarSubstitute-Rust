import { ComfyPresetRepository } from './infrastructure/ComfyPresetRepository.js';
import { ComfyApiRequests } from '../core/ComfyApiRequests.js';
import { ComfyUserFiles } from '../core/user_files/ComfyUserFileTransport.js';
import { EditorActionsRuntime } from './EditorActionsRuntime.js';
import { editorActionFeedback } from './infrastructure/EditorActionFeedback.js';
import { CanvasDimensionCommands } from './application/CanvasDimensionCommands.js';
import { ComfyDimensionDiscovery } from './infrastructure/ComfyDimensionDiscovery.js';
import { ComfySpatialProbeClient } from './infrastructure/ComfySpatialProbeClient.js';
/** Keep host registration thin while retaining native backend addressing and per-user context. */
export function createEditorActionsRuntime(adapter, catalog, logger, feedback, models, dimension, preparePrompt, reads) {
    const document = adapter.getDocument(), requests = new ComfyApiRequests(adapter.getApi());
    if (!document || !requests.available)
        throw new Error('Comfy editor actions require a document and API adapter.');
    const fetch = (path, options) => requests.fetchApi(path, options);
    const discovery = new ComfyDimensionDiscovery(adapter.getApp(), preparePrompt, new ComfySpatialProbeClient(fetch, (error) => {
        logger.warn('SugarCubes spatial probe cleanup failed', { error });
    }));
    const account = new ComfyUserFiles(() => adapter.getApi());
    return new EditorActionsRuntime({
        document,
        app: adapter.getApp(),
        catalog,
        dimensions: new CanvasDimensionCommands(() => dimension.canvases.geometryHost(), discovery),
        workflowContext: () => dimension.sessions.read().active,
        ...(dimension.contributions ? { dimensionContributions: dimension.contributions } : {}),
        modelContributions: (root) => models.contextContributions(root),
        reads,
        presets: new ComfyPresetRepository((path, init) => account.fetch(path, init)),
        ...editorActionFeedback(logger, feedback),
    });
}
