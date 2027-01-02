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
import type { Locator } from '@playwright/test';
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
    // The overlay is the listbox itself on one host form and holds an inner option listbox beside
    // its search input on another.
    const list = page
      .getByTestId('widget-select-default-overlay')
      .filter({ has: page.getByTestId('widget-select-default-search-input') });
    const scheduler = page
      .getByRole('toolbar', { name: 'Global overrides' })
      .getByRole('combobox', { name: 'Scheduler', exact: true });
    const text = await checkComboText(scheduler, list);
    await trigger.click();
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
        body: JSON.stringify({ ...(await measure()), text }),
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

/** Measure actual glyph ranges, including the two runs that form the highlighted completion. */
async function comboText(trigger: Locator) {
  return trigger.evaluate((button) => {
    const selection = button.querySelector(':scope > span') ?? button;
    const input = document.querySelector('[data-sc-inline-search]');
    const ghost = document.querySelector('[data-sc-inline-search-ghost]');
    const font = (element: Element) => {
      const style = getComputedStyle(element);
      return [
        style.fontFamily,
        style.fontSize,
        style.fontWeight,
        style.fontStyle,
        style.lineHeight,
        style.letterSpacing,
      ];
    };
    const bounds = (element: Element) => {
      const range = document.createRange();
      range.selectNodeContents(element);
      const { x, y, width, height } = range.getBoundingClientRect();
      return { x, y, width, height };
    };
    return {
      selection: bounds(selection),
      font: font(selection),
      color: getComputedStyle(selection).color,
      inputFont: input && font(input),
      inputStart:
        input &&
        input.getBoundingClientRect().left +
          parseFloat(getComputedStyle(input).paddingLeft) +
          parseFloat(getComputedStyle(input).borderLeftWidth),
      completion: ghost?.lastElementChild && bounds(ghost.lastElementChild),
      prefix: ghost?.firstElementChild && bounds(ghost.firstElementChild),
      completionFont: ghost?.lastElementChild && font(ghost.lastElementChild),
    };
  });
}

/** Follow one native value through dimming, matching, clearing and dismissal. */
async function checkComboText(trigger: Locator, list: Locator) {
  const input = list.getByTestId('widget-select-default-search-input');
  const ghost = list.locator('[data-sc-inline-search-ghost]');
  await trigger.click();
  await list.getByRole('option', { name: 'normal', exact: true }).click();
  await expect(list).toBeHidden();
  await expect(trigger).toHaveText('normal');
  const closed = await comboText(trigger);
  await trigger.click();
  await expect(trigger).toHaveAttribute('data-sc-inline-search-target', 'empty');
  await expect(ghost).toBeHidden();
  const open = await comboText(trigger);
  expect(open.selection).toEqual(closed.selection);
  expect(open.color).not.toBe(closed.color);
  expect(open.color).not.toBe('rgba(0, 0, 0, 0)');
  await input.fill('nor');
  await list.getByRole('option', { name: 'normal', exact: true }).hover();
  await expect(ghost).toHaveText('normal');
  await expect(ghost).toBeVisible();
  const typed = await comboText(trigger);
  expect(typed.inputFont).toEqual(closed.font);
  expect(typed.completionFont).toEqual(closed.font);
  expect(typed.inputStart).toBeCloseTo(closed.selection.x, 1);
  expect(typed.prefix).toMatchObject({
    x: closed.selection.x,
    y: closed.selection.y,
    height: closed.selection.height,
  });
  expect(typed.completion).toMatchObject({
    y: closed.selection.y,
    height: closed.selection.height,
  });
  expect(typed.completion!.x + typed.completion!.width).toBeCloseTo(
    closed.selection.x + closed.selection.width,
    0,
  );
  await input.fill('');
  await expect(trigger).toHaveAttribute('data-sc-inline-search-target', 'empty');
  await expect(ghost).toBeHidden();
  const cleared = await comboText(trigger);
  expect(cleared.selection).toEqual(closed.selection);
  expect(cleared.color).toBe(open.color);
  await input.press('Escape');
  await expect(list).toBeHidden();
  await expect(trigger).not.toHaveAttribute('data-sc-inline-search-target');
  const dismissed = await comboText(trigger);
  expect(dismissed.selection).toEqual(closed.selection);
  expect(dismissed.color).toBe(closed.color);
  return { closed, open, typed, cleared, dismissed };
}
