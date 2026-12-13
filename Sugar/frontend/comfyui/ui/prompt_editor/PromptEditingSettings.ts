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
/** Contribute Prompt Editing's preference switches to SugarCubes' settings. */
import { settingsCatalogFor } from '../settings/workspace/SettingsCatalog.js';
import type { SettingsValue } from '../settings/workspace/SettingsModel.js';
import { featureDefinitions, type PromptEditorPreferences } from './PromptEditorPreferences.js';
import { promptFeatureSetting } from '../settings/workspace/layout/PromptEditingPageLayout.js';

/** Give every preference row its switch; the returned function withdraws them. */
export function registerPromptEditingSettings(
  app: unknown,
  preferences: PromptEditorPreferences,
): () => void {
  const catalog = settingsCatalogFor(app);
  const toggle = (id: string, value: SettingsValue<boolean>): (() => void) =>
    catalog.contribute(id, { controls: [{ kind: 'switch', value }] });
  const withdrawals = [
    toggle('prompt_editing.interaction.wheel_hover', preferences.wheelHover()),
    toggle('prompt_editing.features.filter_lora_completions', preferences.filterLoraCompletions()),
    toggle('prompt_editing.wildcards.resolve', preferences.resolveOnGeneration()),
    ...featureDefinitions.map(({ id }) =>
      toggle(promptFeatureSetting(id), preferences.feature(id)),
    ),
  ];
  return () => {
    for (const withdraw of withdrawals) withdraw();
  };
}
