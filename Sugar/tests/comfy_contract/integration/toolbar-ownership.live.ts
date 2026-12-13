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
/** Exercise the actual mounted overrides, including the clipping ancestors around native controls. */
import { connectDesktop } from '../support/DesktopPeer.js';
import type { Locator, Page } from '@playwright/test';
import { test, expect } from '../support/LiveComfy.js';
import {
  command,
  loadWorkflow,
  setting,
  waitForWorkflowRestore,
} from '../support/NativeWorkflow.js';
import { observeInstalledBehavior } from '../support/InstalledObservation.js';

async function samplerScene(page: Page, inline: boolean, vue = true) {
  await waitForWorkflowRestore(page);
  await setting(page, 'Comfy.VueNodes.Enabled', vue);
  await setting(page, 'SugarCubes.Appearance.VisualStyle', 'fluent');
  await page.evaluate((on) => window.SugarCubes.setSubstituteFrame(on), inline);
  if (inline) {
    await setting(page, 'SugarCubes.Appearance.SubstituteFrame', true);
    await connectDesktop(page, true);
    await expect(page.locator('[data-sc-substitute-toolbar]')).toBeVisible();
  }
  await loadWorkflow(page);
  return page.evaluate(async () => {
    const { app } = await import('/scripts/app.js');
    const node = window.LiteGraph?.createNode('KSampler');
    if (!node) throw new Error('Missing KSampler');
    app.graph.add(node);
    return String(node.id);
  });
}

async function hit(field: Locator) {
  return field.evaluate((element) => {
    const r = element.getBoundingClientRect();
    const strip = element.closest('.sc-overrides-fields');
    return {
      width: Math.round(r.width),
      strip: strip?.clientWidth,
      reachable:
        r.width > 0 &&
        r.height > 0 &&
        element.contains(document.elementFromPoint(r.x + r.width / 2, r.y + r.height / 2)),
    };
  });
}

async function checkFields(page: Page, { crowdedWeb = false, restoredSteps = false } = {}) {
  const toolbar = page.getByRole('toolbar', { name: 'Global overrides' });
  const keys = ['sampler_name', 'scheduler'];
  if (restoredSteps) keys.push('steps');
  keys.push('seed');
  // Return to the first field with real input before Playwright can auto-scroll it on click.
  if (crowdedWeb) keys.push('sampler_name');
  for (const key of keys) {
    const field = toolbar.locator('[data-override-key="' + key + '"]');
    await locateField(page, field, crowdedWeb);
    await expect
      .poll(() => hit(field), {
        message: key + ' must receive pointer input inside the override strip',
      })
      .toMatchObject({ reachable: true });
  }
  const sampler = toolbar.getByRole('combobox', { name: 'Sampler', exact: true });
  await sampler.click();
  await expect(
    page.getByTestId('widget-select-default-overlay').filter({ visible: true }).first(),
  ).toBeVisible();
  await page.keyboard.press('Escape');
}

test(
  'Substitute inline overrides receive input in graph and masonry',
  { tag: '@browser' },
  async ({ loaded: page }, info) => {
    const id = await samplerScene(page, true);
    await expect(page.locator('.sc-overrides-fields')).toBeVisible();
    await info.attach('desktop-toolbar', {
      body: await page
        .locator('[data-sc-substitute-toolbar-line]')
        .screenshot({ animations: 'disabled' }),
      contentType: 'image/png',
    });
    await checkFields(page);
    await editOverrides(page, id);
    await command(page, 'SugarCubes.ToggleMasonry');
    await expect(page.locator('.sugarcubes-workflow-masonry')).toBeVisible();
    await checkFields(page);
    await observeInstalledBehavior(info, { id }, { graph: true, masonry: true });
  },
);

test(
  'Comfy Web overrides receive input independently of the sampler card',
  { tag: '@browser' },
  async ({ loaded: page }, info) => {
    const id = await samplerScene(page, false);
    await expect(page.locator('.sc-overrides-fields')).toBeVisible();
    await info.attach('web-toolbar', {
      body: await page
        .getByRole('toolbar', { name: 'Global overrides' })
        .screenshot({ animations: 'disabled' }),
      contentType: 'image/png',
    });
    await checkFields(page);
    await editOverrides(page, id);
    const grip = page.getByRole('button', { name: 'Move global overrides' });
    const toolbar = page.getByRole('toolbar', { name: 'Global overrides' });
    await expect(toolbar).toHaveAttribute('data-placement', 'docked');
    await grip.press('Enter');
    await expect(toolbar).toHaveAttribute('data-placement', 'floating');
    await checkFields(page);
    await grip.press('Enter');
    await expect(toolbar).toHaveAttribute('data-placement', 'docked');
    await observeInstalledBehavior(info, { id }, { web: true, floating: true });
  },
);

async function overrideMenu(page: Page, name: string, enabled: boolean) {
  const trigger = page.locator('[aria-label="Set Global Override"]:visible');
  await trigger.click();
  const item = page.getByRole('menuitemcheckbox', { name: new RegExp(name + '$') });
  await expect(item).toBeVisible();
  if ((await item.getAttribute('aria-checked')) !== String(enabled)) await item.click();
  if (await item.isVisible()) await page.keyboard.press('Escape');
}

async function editOverrides(page: Page, id: string) {
  const toolbar = page.getByRole('toolbar', { name: 'Global overrides' });
  const value = async (key: string) =>
    page.evaluate(
      async ({ id, key }) => {
        const { app } = await import('/scripts/app.js');
        const graph = app.graph as unknown as {
          _nodes: { id: number; widgets?: { name: string; value: unknown }[] }[];
        };
        return graph._nodes.find((n) => String(n.id) === id)?.widgets?.find((w) => w.name === key)
          ?.value;
      },
      { id, key },
    );
  for (const name of ['Steps', 'CFG']) await overrideMenu(page, name, true);
  for (const [key, name] of [
    ['steps', 'Steps'],
    ['cfg', 'CFG'],
  ] as const) {
    const field = toolbar.locator('[data-override-key="' + key + '"]');
    await expect.poll(() => hit(field)).toMatchObject({ reachable: true });
    await overrideMenu(page, name, false);
    await expect(field).toHaveCount(0);
  }
  const sampler = toolbar.getByRole('combobox', { name: 'Sampler', exact: true });
  await sampler.click();
  const search = page
    .getByTestId('widget-select-default-search-input')
    .filter({ visible: true })
    .first();
  await search.fill('heunpp');
  const option = page.getByRole('option', { name: 'heunpp2', exact: true });
  await option.click();
  await expect.poll(() => value('sampler_name')).toBe('heunpp2');
  const seed = toolbar.locator('[data-semantic="seed"] input[role=spinbutton]');
  const originalSeed = await value('seed');
  await seed.fill('314159');
  await seed.press('Enter');
  await expect.poll(() => value('seed')).toBe(314159);
  await overrideMenu(page, 'Seed', false);
  await expect(seed).toHaveCount(0);
  await expect.poll(() => value('seed')).toBe(originalSeed);
  await overrideMenu(page, 'Seed', true);
  await expect(seed).toBeVisible();
  await expect.poll(() => value('seed')).toBe(314159);
}

test(
  'Native actions survive frame transitions, late extensions and toolbar overflow',
  { tag: '@browser' },
  async ({ loaded: page }, info) => {
    await samplerScene(page, false);
    const cloud = page.getByTestId('cloud-button');
    const offered = await cloud.isVisible();
    async function register(label: string) {
      await page.evaluate(async (label) => {
        const { app } = await import('/scripts/app.js');
        const host = app as unknown as { registerExtension(extension: object): void };
        host.registerExtension({
          name: 'SugarCanary.' + label,
          actionBarButtons: [
            {
              tooltip: label,
              icon: 'icon-[lucide--star]',
              onClick: () => {
                document.body.dataset.lastToolbarAction = label;
              },
            },
          ],
        });
      }, label);
    }
    const activate = async (label: string) => {
      const action = page.getByRole('button', { name: label, exact: true });
      await expect(action).toHaveCount(1);
      await action.click();
      await expect(page.locator('body')).toHaveAttribute('data-last-toolbar-action', label);
    };
    await register('Early action');
    await activate('Early action');
    const states = [];
    for (const [i, enabled] of [true, false, true, false].entries()) {
      await page.evaluate((on) => window.SugarCubes.setSubstituteFrame(on), enabled);
      await expect(page.locator('[data-sc-substitute-toolbar]')).toHaveCount(enabled ? 1 : 0);
      if (i === 0) await register('Late action');
      await activate('Late action');
      await activate('Early action');
      if (offered) {
        await cloud.scrollIntoViewIfNeeded();
        await expect.poll(() => hit(cloud)).toMatchObject({ reachable: true });
      }
      const bar = page.getByRole('toolbar', { name: 'Global overrides' });
      await expect(bar).toHaveAttribute('data-presentation', enabled ? 'substitute' : 'comfy');
      await checkFields(page, { crowdedWeb: !enabled });
      states.push({
        enabled,
        cloud: await cloud.isVisible(),
        width: await bar.evaluate((e) => e.clientWidth),
      });
      if (enabled) {
        await page.setViewportSize({ width: 640, height: 800 });
        for (const key of ['seed', 'sampler_name']) {
          const field = bar.locator('[data-override-key="' + key + '"]');
          await field.scrollIntoViewIfNeeded();
          await expect.poll(() => hit(field)).toMatchObject({ reachable: true });
        }
        await activate('Late action');
        await activate('Early action');
        await page.setViewportSize({ width: 1440, height: 900 });
      }
    }
    await observeInstalledBehavior(
      info,
      { offered, states },
      { retained: true, lateAction: true, overflow: true },
    );
  },
);

test(
  'LiteGraph retains working overrides across workflow replay and frame changes',
  { tag: '@browser' },
  async ({ loaded: page }, info) => {
    const id = await samplerScene(page, false, false);
    await checkFields(page);
    const toolbar = page.getByRole('toolbar', { name: 'Global overrides' });
    await overrideMenu(page, 'Steps', true);
    const saved = await page.evaluate(async () => {
      const { app } = await import('/scripts/app.js');
      return (app.graph as unknown as { serialize(): unknown }).serialize();
    });
    await loadWorkflow(page);
    await expect(toolbar.locator('[data-override-key="steps"]')).toHaveCount(0);
    await page.evaluate(async (data) => {
      const { app } = await import('/scripts/app.js');
      await (app as unknown as { loadGraphData(value: unknown): Promise<void> }).loadGraphData(
        data,
      );
    }, saved);
    for (const [enabled, width] of [
      [false, 1440],
      [true, 1440],
      [false, 1190],
    ] as const) {
      await page.setViewportSize({ width, height: 900 });
      await page.evaluate((on) => window.SugarCubes.setSubstituteFrame(on), enabled);
      await expect(toolbar).toHaveAttribute('data-presentation', enabled ? 'substitute' : 'comfy');
      await checkFields(page, { crowdedWeb: !enabled, restoredSteps: true });
    }
    await observeInstalledBehavior(info, { id }, { restored: true });
  },
);

/** Exercise real horizontal input when extra actions or overrides fill the Web row. */
async function locateField(page: Page, field: Locator, crowdedWeb: boolean) {
  await expect(field).toHaveCount(1);
  if (!crowdedWeb || (await hit(field)).reachable) return;
  const strip = page
    .getByRole('toolbar', { name: 'Global overrides' })
    .locator('.sc-overrides-fields');
  const overflow = await strip.evaluate((element) => ({
    mode: getComputedStyle(element).overflowX,
    width: element.clientWidth,
    extra: element.scrollWidth - element.clientWidth,
  }));
  expect(overflow.mode).toMatch(/^(auto|scroll)$/);
  expect(overflow.width).toBeGreaterThan(0);
  expect(overflow.extra).toBeGreaterThan(0);
  await strip.hover();
  const distance = await field.evaluate((element) => {
    const viewport = element.closest('.sc-overrides-fields')!.getBoundingClientRect();
    const target = element.getBoundingClientRect();
    return target.left + target.width / 2 - (viewport.left + viewport.width / 2);
  });
  await page.mouse.wheel(Math.round(distance), 0);
}
