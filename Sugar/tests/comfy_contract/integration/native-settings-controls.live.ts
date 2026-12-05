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
/** Exercise the select and multi-value entry SugarCubes borrows from the installed Settings family. */
import { test, expect } from '../support/LiveComfy.js';

test('a SugarCubes settings select offers its options through the installed select and reports the choice', async ({
  loaded: page,
}) => {
  await page.evaluate(async () => {
    const url = '/extensions/SugarCubes/comfyui/ui/controls/ComfySettingsSelect.js';
    const {
      ComfySettingsSingleSelectControl,
      InstalledComfySettingsSelectRenderer,
    }: typeof import('../../../frontend/comfyui/ui/controls/ComfySettingsSelect.js') = await import(
      url
    );
    const host = document.createElement('div');
    host.id = 'sc-settings-select-scenario';
    host.style.cssText = 'position:fixed;left:40px;top:40px;width:260px;z-index:5000';
    const control = new ComfySettingsSingleSelectControl(
      document,
      new InstalledComfySettingsSelectRenderer(document),
      {
        ariaLabel: 'Destination',
        options: [
          { label: 'Personal', value: 'user' },
          { label: 'Shared', value: 'shared' },
        ],
        value: 'user',
        onChange: (value) => {
          host.dataset.chosen = value;
        },
      },
    );
    host.append(control.element);
    document.body.append(host);
  });
  const host = page.locator('#sc-settings-select-scenario');
  const trigger = host.getByRole('combobox');
  await expect(trigger, 'The installed select mounts with the current option').toContainText(
    'Personal',
  );
  await trigger.click();
  await page.getByRole('option', { name: 'Shared', exact: true }).click();
  await expect(host, 'The chosen option reaches the application').toHaveAttribute(
    'data-chosen',
    'shared',
  );
  await expect(trigger).toContainText('Shared');
  await expect(host.locator('[data-comfy-settings-control-state="unavailable"]')).toHaveCount(0);
});

test(
  'a SugarCubes multi-value entry shows its values and accepts a typed one from the installed control',
  { tag: '@browser' },
  async ({ loaded: page }) => {
    await page.evaluate(async () => {
      const url = '/extensions/SugarCubes/comfyui/ui/controls/ComfySettingsSelect.js';
      const {
        ComfySettingsAutocompleteControl,
        InstalledComfySettingsSelectRenderer,
      }: typeof import('../../../frontend/comfyui/ui/controls/ComfySettingsSelect.js') =
        await import(url);
      const host = document.createElement('div');
      host.id = 'sc-settings-tags-scenario';
      host.style.cssText = 'position:fixed;left:40px;top:120px;width:320px;z-index:5000';
      const control = new ComfySettingsAutocompleteControl(
        document,
        new InstalledComfySettingsSelectRenderer(document),
        {
          ariaLabel: 'Supported models',
          options: ['SDXL', 'Flux'],
          placeholder: 'Type a model family and press Enter',
          values: ['SD 1.5'],
          onChange: (values) => {
            host.dataset.values = JSON.stringify(values);
          },
        },
      );
      host.append(control.element);
      document.body.append(host);
    });
    const host = page.locator('#sc-settings-tags-scenario');
    await expect(host, 'The installed control shows the current value').toContainText('SD 1.5');
    const field = host.locator('input');
    await field.click();
    await field.pressSequentially('Flux');
    await field.press('Enter');
    await expect(host, 'The typed value reaches the application').toHaveAttribute(
      'data-values',
      JSON.stringify(['SD 1.5', 'Flux']),
    );
    await expect(host).toContainText('Flux');
    await expect(host.locator('[data-comfy-settings-control-state="unavailable"]')).toHaveCount(0);
  },
);
