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
/** Bind enhanced model picker behavior and its setting row to one boolean preference. */
import { ComfySettingMethods, comfySettingsRecord } from '../core/ComfyUiSettings.js';
import { ComfySettingStore } from '../settings/workspace/ComfySettingStore.js';
import { settingsCatalogFor } from '../settings/workspace/SettingsCatalog.js';
import { isRecord } from '../types/common.js';

/** Persist model-picker presentation separately from visual style. */
const enhancedPicker = {
  id: 'SugarCubes.Models.EnhancedPicker',
  defaultValue: true,
  decode(value: unknown): boolean {
    return typeof value === 'boolean' ? value : this.defaultValue;
  },
};

/** Apply the stored preference and route both readers and writers through its definition. */
export function registerModelPickerPreference(
  appValue: unknown,
  apply: (enabled: boolean) => void,
): void {
  const app = isRecord(appValue) ? appValue : {};
  const methods = new ComfySettingMethods(comfySettingsRecord(app));
  if (!methods.register) throw new Error('Comfy settings are unavailable for model pickers.');
  methods.register({
    id: enhancedPicker.id,
    name: 'Enhanced model pickers',
    type: 'hidden',
    defaultValue: enhancedPicker.defaultValue,
    onChange: (value: unknown) => apply(enhancedPicker.decode(value)),
  });
  settingsCatalogFor(appValue).contribute('model_sources.model_library.enhanced_picker', {
    controls: [
      {
        kind: 'switch',
        value: new ComfySettingStore(appValue).value(enhancedPicker.id, (value) =>
          enhancedPicker.decode(value),
        ),
      },
    ],
  });
  apply(enhancedPicker.decode(methods.read?.(enhancedPicker.id)));
}
