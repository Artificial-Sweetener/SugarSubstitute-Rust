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
/** Exercise Comfy's native sampler combobox as presented in the Fluent global overrides toolbar. */
import { test, expect } from '../support/LiveComfy.js';
import { loadWorkflow, setting, waitForWorkflowRestore } from '../support/NativeWorkflow.js';

test(
  'Fluent sampler search follows its native field, accepts the highlighted option and releases the popup',
  { tag: '@browser' },
  async ({ loaded: page }, info) => {
    await waitForWorkflowRestore(page);
    await setting(page, 'Comfy.VueNodes.Enabled', true);
    await setting(page, 'SugarCubes.Appearance.VisualStyle', 'fluent');
    await loadWorkflow(page);
    const id = await page.evaluate(async () => {
      const { app } = await import('/scripts/app.js');
      const node = window.LiteGraph?.createNode('KSampler');
      if (!node) throw Error('Expected the installed KSampler node definition');
      node.pos = [480, 110];
      app.graph.add(node);
      return String(node.id);
    });
    const card = page.locator('.lg-node[data-node-id="' + id + '"]');
    const trigger = page
      .getByRole('toolbar', { name: 'Global overrides' })
      .getByRole('combobox', { name: 'Sampler', exact: true });
    await expect(card).toHaveAttribute('data-sc-style-node', '');
    await expect(
      trigger,
      'Adding KSampler exposes its native Sampler combobox in the Global overrides toolbar',
    ).toBeVisible();
    await trigger.click();
    // The overlay is the listbox itself on one host form and holds an inner option listbox beside
    // its search input on another.
    const list = page
      .getByTestId('widget-select-default-overlay')
      .filter({ has: page.getByTestId('widget-select-default-search-input') });
    await expect(list, 'The sampler opens its own visible native listbox').toBeVisible();
    const search = list.getByTestId('widget-select-default-search-input');
    await expect(
      search,
      'The search input acquires the inline presentation on its native popup',
    ).toHaveAttribute('data-sc-inline-search', '');
    const owned = await list.evaluateHandle((popup) => {
      const trigger = [
        ...document.querySelectorAll('[aria-expanded="true"][role="combobox"]'),
      ].find((element) => {
        const controlled = document.getElementById(element.getAttribute('aria-controls') ?? '');
        return controlled !== null && popup.contains(controlled);
      });
      return { popup, trigger, search: popup.querySelector('[data-sc-inline-search]') };
    });
    const measure = () =>
      owned.evaluate(({ popup, trigger, search }) => {
        const field = trigger?.closest('[data-capture-wheel]')?.getBoundingClientRect();
        const button = trigger?.getBoundingClientRect();
        const input = search?.getBoundingClientRect();
        return {
          popupStyled: popup.hasAttribute('data-sc-style-popup'),
          label: search?.getAttribute('aria-label'),
          aligned:
            field && input
              ? Math.abs(input.left - field.left) <= 2 && Math.abs(input.top - field.top) <= 2
              : false,
          sized:
            button && field && input
              ? Math.abs(input.width - button.width) <= 2 &&
                Math.abs(input.height - field.height) <= 2
              : false,
          field: field?.toJSON(),
          button: button?.toJSON(),
          input: input?.toJSON(),
        };
      });
    try {
      await info.attach('measured-host-state', {
        body: JSON.stringify(await measure()),
        contentType: 'application/json',
      });
      await expect
        .poll(measure, {
          message:
            'Fluent links the styled sampler list to the original labeled field and aligns its search input',
        })
        .toMatchObject({
          popupStyled: true,
          label: 'Sampler',
          aligned: true,
          sized: true,
        });
      await search.fill('heunpp');
      const option = list.getByRole('option', { name: 'heunpp2', exact: true });
      await expect(option).toBeVisible();
      await option.hover();
      await expect(
        list.locator('.sc-inline-search-ghost__rest'),
        'The native highlight completes the typed sampler name',
      ).toHaveText('2');
      await search.press('End');
      await search.press('ArrowRight');
      await expect(
        trigger,
        'Accepting the suggestion commits the native sampler selection',
      ).toHaveText('heunpp2');
      await expect(list).toBeHidden();
      await expect
        .poll(
          () =>
            owned.evaluate(({ popup, search, trigger }) => ({
              popup: popup.hasAttribute('data-sc-style-popup'),
              search: search?.hasAttribute('data-sc-inline-search'),
              trigger: trigger?.hasAttribute('data-sc-inline-search-target'),
            })),
          { message: 'Closing the sampler releases the original popup, search and trigger' },
        )
        .toEqual({
          popup: false,
          search: false,
          trigger: false,
        });
    } finally {
      await owned.dispose();
    }
  },
);
