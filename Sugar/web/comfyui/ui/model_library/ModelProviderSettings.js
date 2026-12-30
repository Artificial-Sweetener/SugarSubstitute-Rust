import { settingsCatalogFor } from '../settings/workspace/SettingsCatalog.js';
import { modelThumbnailSafetyChoices, } from './ModelProviderPreferences.js';
/** Show provider policy without manufacturing defaults or persisting browser-local choices. */
export class ModelProviderSettings {
    client;
    reads;
    report;
    #listeners = new Set();
    #value = null;
    #busy = false;
    #registered = false;
    constructor(client, reads, report) {
        this.client = client;
        this.reads = reads;
        this.report = report;
    }
    /** Contribute the rows and read the current policy. */
    setup(app) {
        if (this.#registered)
            return;
        this.#registered = true;
        const catalog = settingsCatalogFor(app);
        const toggles = [
            ['generation.missing_models.lookup', 'missingModelLookupEnabled'],
            ['generation.missing_models.downloads', 'downloadsEnabled'],
            ['model_sources.civitai_lookup.local_metadata', 'metadataLookupEnabled'],
            ['model_sources.safety.civitai_thumbnails', 'thumbnailDownloadsEnabled'],
        ];
        for (const [row, key] of toggles)
            catalog.contribute(row, {
                controls: [{ kind: 'switch', value: this.#field(key, (value) => value[key]) }],
                enabled: this.#ready(() => true),
            });
        catalog.contribute('model_sources.safety.civitai_thumbnail_policy', {
            controls: [
                {
                    kind: 'choice',
                    value: this.#field('thumbnailSafety', (value) => value.thumbnailSafety),
                    choices: {
                        read: () => modelThumbnailSafetyChoices.map(({ value, label }) => ({ value, label })),
                        subscribe: () => () => undefined,
                    },
                },
            ],
            // Thumbnail safety applies only while thumbnails are downloaded.
            enabled: this.#ready((value) => value.thumbnailDownloadsEnabled),
        });
        catalog.contribute('model_sources.safety.civitai_thumbnail_reveal', {
            controls: [
                {
                    kind: 'switch',
                    value: this.#field('thumbnailRevealOnHover', (value) => value.thumbnailRevealOnHover),
                },
            ],
            // There is something to reveal only while thumbnails are shown blurred.
            enabled: this.#ready((value) => value.thumbnailDownloadsEnabled && value.thumbnailSafety === 'blur'),
        });
        this.#load();
    }
    /** A live value for one policy field, written as one change to the server. */
    #field(key, read) {
        return {
            read: () => (this.#value ? read(this.#value) : false),
            write: (next) => this.#configure({ [key]: next }),
            subscribe: (listener) => this.#subscribe(listener),
        };
    }
    /** Controls work once the policy is known and no change is in flight. */
    #ready(when) {
        return {
            read: () => !this.#busy && this.#value !== null && when(this.#value),
            subscribe: (listener) => this.#subscribe(listener),
        };
    }
    #configure(patch) {
        if (this.#busy || !this.#value)
            return Promise.resolve();
        this.#busy = true;
        this.#changed();
        return this.client
            .configure(patch)
            .then((value) => {
            this.#value = value;
        })
            .finally(() => {
            this.#busy = false;
            this.#changed();
        });
    }
    #load() {
        void this.reads.start('model provider settings', async () => {
            this.#value = await this.client.load();
            this.#changed();
        }, this.report);
    }
    #subscribe(listener) {
        this.#listeners.add(listener);
        return () => {
            this.#listeners.delete(listener);
        };
    }
    #changed() {
        for (const listener of [...this.#listeners])
            listener();
    }
}
