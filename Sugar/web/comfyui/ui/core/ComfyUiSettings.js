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
/** Locate the settings registry exposed through Comfy's UI object. */
import { isRecord } from '../types/common.js';
/** Read one already validated UI object's current settings, including event targets. */
export function rawComfyUiSettings(ui) {
    return ui.settings;
}
/** Re-read the native property after validation so a replaced live registry supplies the methods. */
export function comfySettingsInUi(ui, unavailable) {
    return isRecord(ui.settings) ? ui.settings : unavailable;
}
/** Validate the current app, UI and settings at the point of use. */
export function comfySettingsRecord(app, unavailable = {}) {
    const host = isRecord(app) ? app : {};
    const ui = isRecord(host.ui) ? host.ui : {};
    return comfySettingsInUi(ui, unavailable);
}
/** Inspect the current UI and settings once each when binding registration or an event target. */
export function currentComfyUiSettings(app) {
    const ui = isRecord(app) ? app.ui : null;
    return isRecord(ui) ? rawComfyUiSettings(ui) : null;
}
/** Return the live palette value table after validating the native store's current value. */
export function comfySettingsValues(app) {
    const registry = comfySettingsRecord(app);
    return isRecord(registry.settingsValues) ? registry.settingsValues : null;
}
/** The callable operations on Comfy's UI registry, bound to the registry that supplied them. */
export class ComfySettingMethods {
    registry;
    constructor(registry) {
        this.registry = registry;
    }
    /** Read a setting with the host's native distinction between omitted and explicit defaults. */
    get read() {
        return this.#bind(this.registry.getSettingValue);
    }
    /** Change a persisted value through the writer exposed at lookup time. */
    get write() {
        return this.#bind(this.registry.setSettingValue);
    }
    /** Register a definition and preserve Comfy's synchronous onChange behavior. */
    get register() {
        return this.#bind(this.registry.addSetting);
    }
    #bind(method) {
        if (typeof method !== 'function')
            return undefined;
        return (...args) => method.call(this.registry, ...args);
    }
}
