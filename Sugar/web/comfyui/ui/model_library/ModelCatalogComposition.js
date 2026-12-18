import { ModelCatalogClient } from './ModelCatalogClient.js';
import { ModelDiscoveryClient } from './ModelDiscoveryClient.js';
import { refreshComfyModelChoices, refreshDiscoveredModelChoices } from './ComfyModelChoices.js';
/** Keep explicit installation feedback separate from routine file discovery. */
export function createModelCatalogServices(app, fetchApi, reportFailure) {
    const modelCatalog = new ModelCatalogClient(fetchApi, () => refreshDiscoveredModelChoices(app, () => reportFailure('ComfyUI could not update the model choices. Refresh the model list to try again.')));
    const modelDiscovery = new ModelDiscoveryClient(fetchApi, async () => {
        await refreshComfyModelChoices(app);
        await modelCatalog.load(true);
    });
    return { modelCatalog, modelDiscovery };
}
