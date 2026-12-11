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
/** Exercise the enhanced picker preference through both Comfy settings consumers. */
import { expect, jest, test } from '@jest/globals';
import { registerModelPickerPreference } from '../../../frontend/comfyui/ui/model_library/ModelPickerPreference.js';
import { drawRows, settle } from '../../settings/support/SettingsRowHarness.js';

test.each([undefined, false, true, { malformed: true }])(
  'the picker and settings agree on stored %j and subsequent changes',
  async (stored) => {
    const id = 'SugarCubes.Models.EnhancedPicker';
    let value: unknown = stored;
    let onChange: (next: unknown) => void = () => undefined;
    const uiSettings = new EventTarget();
    const app = {
      ui: {
        settings: Object.assign(uiSettings, {
          addSetting: (definition: { onChange(next: unknown): void }) => {
            onChange = definition.onChange;
          },
          getSettingValue: () => value,
        }),
      },
      extensionManager: {
        setting: {
          get: () => value,
          set: (_id: string, next: unknown) => {
            value = next;
            onChange(next);
            uiSettings.dispatchEvent(new CustomEvent(id + '.change', { detail: { value: next } }));
          },
          settings: {},
        },
      },
    };
    const apply = jest.fn<(enabled: boolean) => void>();
    registerModelPickerPreference(app, apply);
    const settings = drawRows(app, ['model_sources.model_library.enhanced_picker'], jest.fn());
    try {
      const toggle = settings.root.querySelector<HTMLButtonElement>('[role="switch"]');
      if (!toggle) throw new Error('Missing enhanced picker switch.');
      expect(apply).toHaveBeenLastCalledWith(stored !== false);
      expect(toggle.getAttribute('aria-checked')).toBe(String(stored !== false));
      toggle.click();
      await settle();
      expect(apply).toHaveBeenLastCalledWith(stored === false);
      expect(toggle.getAttribute('aria-checked')).toBe(String(stored === false));
      app.extensionManager.setting.set(id, 'malformed');
      await settle();
      expect(apply).toHaveBeenLastCalledWith(true);
      expect(toggle.getAttribute('aria-checked')).toBe('true');
    } finally {
      settings.dispose();
    }
  },
);
