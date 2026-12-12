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
/** Store the desktop application's memory ceiling in Comfy's persisted settings. */
import { ComfySettingMethods, comfySettingsRecord } from '../core/ComfyUiSettings.js';
import { ComfySettingStore } from './workspace/ComfySettingStore.js';
import { settingsCatalogFor } from './workspace/SettingsCatalog.js';
import { fixed } from './workspace/SettingsModel.js';
import { MEMORY_POLICY as policy } from '../core/embedded/MemoryRuntime.js';
const MODE_ID = 'SugarCubes.Memory.Mode';
const SHARE_ID = 'SugarCubes.Memory.SharePercent';
const FIXED_ID = 'SugarCubes.Memory.FixedGiB';
const SHARE_MODE = 'Share of system memory';
const FIXED_MODE = 'Fixed size';
const GIB = 1024 * 1024 * 1024;
/** Register the memory settings once and report the preference they select. */
export class MemoryBudgetSettings {
    app;
    #listeners = new Set();
    #methods;
    /** Values delivered by change callbacks, which can precede Comfy's own store update. */
    #changed = new Map();
    #stops = [];
    #maxFixedBytes = 1024 * GIB;
    /** Register the three settings rows in Comfy's settings dialog. */
    constructor(app) {
        this.app = app;
        const settings = comfySettingsRecord(app, null);
        const methods = settings ? new ComfySettingMethods(settings) : null;
        if (!methods || !methods.register)
            throw new Error('Comfy settings are unavailable for the memory budget.');
        this.#methods = methods;
        const add = (definition) => {
            const register = methods.register;
            if (!register)
                throw new TypeError('Comfy settings.addSetting is no longer callable.');
            register({
                ...definition,
                onChange: (value) => {
                    this.#changed.set(definition.id, value);
                    const preference = this.read();
                    for (const listener of [...this.#listeners])
                        listener(preference);
                },
            });
        };
        add({
            id: MODE_ID,
            name: 'Application memory limit',
            type: 'hidden',
            defaultValue: SHARE_MODE,
        });
        add({
            id: SHARE_ID,
            name: 'Share of system memory (%)',
            type: 'hidden',
            defaultValue: policy.defaultShare,
        });
        add({
            id: FIXED_ID,
            name: 'Fixed size (GB)',
            type: 'hidden',
            defaultValue: policy.defaultFixedGiB,
        });
        this.#present();
    }
    /** Refresh machine-dependent bounds without changing a preference saved on another machine. */
    configure(allowance) {
        if (!allowance.totalBytes)
            return;
        const max = Math.floor((allowance.totalBytes * policy.maxShare) / 100);
        if (!max || max === this.#maxFixedBytes)
            return;
        this.#maxFixedBytes = max;
        this.dispose();
        this.#present();
    }
    #present() {
        const app = this.app;
        const store = new ComfySettingStore(app);
        const catalog = settingsCatalogFor(app);
        const mode = store.value(MODE_ID, (value) => (value === FIXED_MODE ? FIXED_MODE : SHARE_MODE));
        const showing = (wanted) => ({
            read: () => mode.read() === wanted,
            subscribe: (listener) => mode.subscribe(listener),
        });
        this.#stops.push(catalog.contribute('generation.memory.mode', {
            controls: [
                {
                    kind: 'choice',
                    value: mode,
                    choices: fixed([
                        { value: SHARE_MODE, label: SHARE_MODE },
                        { value: FIXED_MODE, label: FIXED_MODE },
                    ]),
                },
            ],
        }), catalog.contribute('generation.memory.share', {
            controls: [
                {
                    kind: 'slider',
                    value: store.value(SHARE_ID, (value) => this.#share(value)),
                    min: policy.minShare,
                    max: policy.maxShare,
                    step: 5,
                },
            ],
            visible: showing(SHARE_MODE),
        }), catalog.contribute('generation.memory.fixed', {
            controls: [
                {
                    kind: 'number',
                    value: store.value(FIXED_ID, (value) => this.#fixedBytes(value) / GIB),
                    min: Math.min(policy.minFixedGiB, this.#maxFixedBytes / GIB),
                    max: this.#maxFixedBytes / GIB,
                    step: 1,
                },
            ],
            visible: showing(FIXED_MODE),
        }));
    }
    /** Withdraw the rows, as when the desktop host's memory link ends. */
    dispose() {
        for (const stop of this.#stops.splice(0))
            stop();
    }
    /** The preference the stored settings select, with out-of-range values clamped. */
    read() {
        if (this.#value(MODE_ID) === FIXED_MODE) {
            return { mode: 'fixed', bytes: this.#fixedBytes(this.#value(FIXED_ID)) };
        }
        return { mode: 'share', percent: this.#share(this.#value(SHARE_ID)) };
    }
    #share(value) {
        const share = Number(value ?? policy.defaultShare);
        return Number.isFinite(share)
            ? Math.min(policy.maxShare, Math.max(policy.minShare, Math.round(share)))
            : policy.defaultShare;
    }
    #fixedBytes(value) {
        const gib = Number(value ?? policy.defaultFixedGiB);
        const requested = Number.isFinite(gib) ? gib : policy.defaultFixedGiB;
        return Math.min(this.#maxFixedBytes, Math.max(policy.minFixedGiB * GIB, Math.round(requested * GIB)));
    }
    /** Observe preference changes until the returned release is called. */
    subscribe(listener) {
        this.#listeners.add(listener);
        return () => this.#listeners.delete(listener);
    }
    #value(id) {
        if (this.#changed.has(id))
            return this.#changed.get(id);
        const get = this.#methods.read;
        return get ? get(id) : undefined;
    }
}
