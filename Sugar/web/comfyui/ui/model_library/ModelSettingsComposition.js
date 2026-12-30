import { ModelLibrarySettings } from './ModelLibrarySettings.js';
import { ModelProviderCacheClient } from './ModelProviderCacheClient.js';
import { ModelProviderCacheSettings } from './ModelProviderCacheSettings.js';
import { ModelProviderPreferenceClient } from './ModelProviderPreferences.js';
import { ModelProviderSettings } from './ModelProviderSettings.js';
import { ModelRootClient } from './ModelRootClient.js';
import { ModelUpdateSettings } from './ModelUpdateSettings.js';
/** Every page of these settings reports a refusal under its own title. */
export function createModelSettings(fetchApi, options) {
    const { app, catalog, updates, reads, feedback } = options;
    const library = new ModelLibrarySettings({
        app,
        catalog,
        roots: new ModelRootClient(fetchApi),
        reads,
        reportError: feedback.failure('SugarCubes model library settings failed', 'Model library unavailable'),
    });
    const updateChecks = new ModelUpdateSettings(updates, reads, feedback.failure('SugarCubes model update failed', 'Model updates unavailable'));
    const providers = new ModelProviderSettings(new ModelProviderPreferenceClient(fetchApi), reads, feedback.failure('SugarCubes model provider settings failed', 'Model provider settings'));
    const providerCache = new ModelProviderCacheSettings(new ModelProviderCacheClient(fetchApi), feedback.failure('SugarCubes model cache settings failed', 'Model cache'));
    return {
        setup() {
            library.setup();
            updateChecks.setup(app);
            providers.setup(app);
            providerCache.setup(app);
        },
    };
}
