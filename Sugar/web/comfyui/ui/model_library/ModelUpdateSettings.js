import { settingsCatalogFor } from '../settings/workspace/SettingsCatalog.js';
import { SettingsState } from '../settings/workspace/SettingsModel.js';
/** Show durable opt-in and explicit checks through the shared update application boundary. */
export class ModelUpdateSettings {
    updates;
    reads;
    report;
    #loaded = new SettingsState(false);
    #registered = false;
    constructor(updates, reads, report) {
        this.updates = updates;
        this.reads = reads;
        this.report = report;
    }
    /** Contribute the row and read the server's consent; nothing writes an initial default. */
    setup(app) {
        if (this.#registered)
            return;
        this.#registered = true;
        const subscribe = (listener) => {
            const stopUpdates = this.updates.subscribe(listener);
            const stopLoaded = this.#loaded.subscribe(listener);
            return () => {
                stopUpdates();
                stopLoaded();
            };
        };
        settingsCatalogFor(app).contribute('generation.missing_models.update_notices', {
            controls: [
                {
                    kind: 'button',
                    button: {
                        label: 'Check for updates',
                        run: () => this.updates.check(),
                        enabled: { read: () => this.updates.read().enabled, subscribe },
                    },
                },
                {
                    kind: 'switch',
                    value: {
                        read: () => this.updates.read().enabled,
                        write: async (enabled) => {
                            await this.updates.setEnabled(enabled);
                            if (this.updates.read().enabled)
                                await this.updates.check();
                        },
                        subscribe,
                    },
                },
            ],
            enabled: { read: () => this.#loaded.read(), subscribe },
        });
        void this.reads.start('model updates', async () => {
            await this.updates.load();
            this.#loaded.set(true);
        }, this.report);
    }
}
