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
import { observeInstalledBehavior } from '../support/InstalledObservation.js';
import { test, expect } from '../support/LiveComfy.js';
import { command } from '../support/NativeWorkflow.js';

test(
  'a SugarCubes settings select offers its options through the installed select and reports the choice',
  { tag: '@browser' },
  async ({ loaded: page }) => {
    const installed = await page.evaluateHandle(async () => {
      const url = '/extensions/SugarCubes/comfyui/ui/controls/ComfySettingsSelect.js';
      const {
        ComfySettingsSingleSelectControl,
        InstalledComfySettingsSelectRenderer,
      }: typeof import('../../../frontend/comfyui/ui/controls/ComfySettingsSelect.js') =
        await import(url);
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
      return control;
    });
    const host = page.locator('#sc-settings-select-scenario');
    const trigger = host.getByRole('combobox');
    await expect(trigger, 'The installed select mounts with the current option').toContainText(
      'Personal',
    );
    // PrimeVue frames the control's root, a later Comfy's select is its own trigger.
    const control = host.locator('.sugarcubes-comfy-settings-select');
    const frame = await control.evaluate((element) => {
      const { borderTopColor, borderTopWidth, borderRadius, backgroundColor } =
        getComputedStyle(element);
      return { borderTopColor, borderTopWidth, borderRadius, backgroundColor };
    });
    const primeVue = (await host.locator('.p-select').count()) > 0;
    await trigger.click();
    const shared = page.getByRole('option', { name: 'Shared', exact: true });
    await expect(shared).toBeVisible();
    await page.keyboard.press('End');
    // Reka transfers focus on its next task. PrimeVue keeps it on the active descendant.
    await expect
      .poll(() =>
        shared.evaluate((option) => {
          const focused = option.ownerDocument.activeElement;
          return (
            focused === option ||
            (!!option.id && focused?.getAttribute('aria-activedescendant') === option.id)
          );
        }),
      )
      .toBe(true);
    await page.keyboard.press('Enter');
    await expect(host, 'The chosen option reaches the application').toHaveAttribute(
      'data-chosen',
      'shared',
    );
    await expect(trigger).toContainText('Shared');
    const result = await installed.evaluate((control) => {
      const selected = control.value();
      control.dispose();
      return { selected, remaining: control.element.childElementCount };
    });
    await installed.dispose();
    await command(page, 'Comfy.ShowSettingsDialog');
    const settings = page.getByRole('dialog').last();
    await expect(
      settings.getByRole('combobox').first(),
      'S203: Comfy shows a select',
    ).toBeVisible();
    const settingsPrimeVue = (await settings.locator('.p-select').count()) > 0;
    const measured = { ...result, frame, primeVue, settingsPrimeVue };
    await observeInstalledBehavior(test.info(), measured, {
      ...result,
      frame,
      matchesSettings: primeVue === settingsPrimeVue,
    });
    expect(result).toEqual({ selected: 'shared', remaining: 0 });
    expect(primeVue, 'S203: it is the select Comfy draws its Settings with').toBe(settingsPrimeVue);
    expect(frame, 'S203: it has the same frame on every Comfy').toEqual({
      borderTopColor: 'rgb(82, 82, 91)',
      borderTopWidth: '1px',
      borderRadius: '6px',
      backgroundColor: 'rgb(9, 9, 11)',
    });
    await expect(host.locator('[data-comfy-settings-control-state="unavailable"]')).toHaveCount(0);
  },
);

test(
  'a SugarCubes multi-value entry shows its values and accepts a typed one from the installed control',
  { tag: '@browser' },
  async ({ loaded: page }) => {
    const installed = await page.evaluateHandle(async () => {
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
      return control;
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
    await field.click();
    await field.pressSequentially('Custom-X');
    await field.press('Enter');
    const expected = ['SD 1.5', 'Flux', 'Custom-X'];
    await expect(host).toHaveAttribute('data-values', JSON.stringify(expected));
    await expect(host).toContainText('Custom-X');
    const result = await installed.evaluate((control) => {
      const selected = control.values();
      control.dispose();
      return { selected, remaining: control.element.childElementCount };
    });
    await installed.dispose();
    await observeInstalledBehavior(test.info(), result, result);
    expect(result).toEqual({ selected: expected, remaining: 0 });
    await expect(host.locator('[data-comfy-settings-control-state="unavailable"]')).toHaveCount(0);
  },
);
