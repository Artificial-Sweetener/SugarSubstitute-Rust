import { createHostSettingsController, } from './HostSettingsController.js';
import { OutputSavingClient } from '../output_saving/OutputSavingClient.js';
import { OutputSavingSettings } from '../output_saving/OutputSavingSettings.js';
import { OutputSavingConfiguration } from '../output_saving/OutputSavingConfiguration.js';
import { OutputSavingCapabilitiesClient } from '../output_saving/OutputSavingCapabilitiesClient.js';
import { SourceSavingControls } from '../output_saving/SourceSavingControls.js';
import { SourceSavingDialog } from '../output_saving/SourceSavingDialog.js';
/** Preserve the host-facing settings lifecycle while delegating each feature to its authoritative controller. */
export function createHostSettingsComposition(dependencies, reads) {
    const repository = createHostSettingsController(dependencies);
    const document = dependencies.adapter.getDocument();
    const configuration = new OutputSavingConfiguration(new OutputSavingClient(dependencies.cubeApi));
    const controls = document
        ? new SourceSavingControls(configuration, new SourceSavingDialog(document, dependencies.adapter))
        : null;
    const outputSaving = {
        configuration,
        controls,
        capabilities: new OutputSavingCapabilitiesClient(dependencies.cubeApi),
        adapter: dependencies.adapter,
    };
    const saving = document
        ? new OutputSavingSettings(document, configuration, reads, (error) => {
            dependencies.logger.warn('SugarCubes output settings failed', { error });
            dependencies.pushToast('error', 'Output settings unavailable', dependencies.readErrorMessage(error));
        }, controls ? () => controls.open() : null)
        : null;
    return {
        outputSaving,
        register: () => {
            repository.register();
            saving?.register(dependencies.appRef);
        },
        refresh: async (options) => {
            await Promise.all([repository.refresh(options), saving?.refresh()]);
        },
        refreshUi: () => {
            repository.refreshUi();
        },
    };
}
