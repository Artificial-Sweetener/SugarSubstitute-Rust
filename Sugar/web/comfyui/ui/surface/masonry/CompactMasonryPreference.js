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
/** Own the style-independent compact masonry preference and its layout signal. */
import { ComfySettingMethods, comfySettingsRecord } from '../../core/ComfyUiSettings.js';
import { ComfySettingStore } from '../../settings/workspace/ComfySettingStore.js';
import { settingsCatalogFor } from '../../settings/workspace/SettingsCatalog.js';
/** Persist density outside Cube documents. */
export const COMPACT_MASONRY_SETTING = 'SugarCubes.Appearance.CompactMasonry';
/** Notify mounted masonry surfaces to recompute their geometry. */
export const COMPACT_MASONRY_CHANGE = 'sugarcubes-compact-masonry-change';
/** Restore one validated setting without storing density in workflow documents. */
export function registerCompactMasonryPreference(app, documentRef, report) {
    const methods = new ComfySettingMethods(comfySettingsRecord(app));
    const read = methods.read;
    const register = methods.register;
    const initial = read?.(COMPACT_MASONRY_SETTING) === true;
    const accept = (value) => {
        documentRef.documentElement.toggleAttribute('data-sc-compact-masonry', value);
        documentRef.dispatchEvent(new Event(COMPACT_MASONRY_CHANGE));
    };
    if (register) {
        register({
            id: COMPACT_MASONRY_SETTING,
            name: 'Compact masonry',
            type: 'hidden',
            defaultValue: initial,
            onChange: (value) => {
                if (typeof value === 'boolean')
                    accept(value);
                else
                    report(new TypeError('Compact masonry must be enabled or disabled.'));
            },
        });
        settingsCatalogFor(app).contribute('appearance.layout.compact_masonry', {
            controls: [
                {
                    kind: 'switch',
                    value: new ComfySettingStore(app).value(COMPACT_MASONRY_SETTING, (value) => value === true),
                },
            ],
        });
    }
    else
        report(new Error('Comfy settings registration is unavailable for compact masonry.'));
    accept(initial);
    return () => documentRef.documentElement.removeAttribute('data-sc-compact-masonry');
}
