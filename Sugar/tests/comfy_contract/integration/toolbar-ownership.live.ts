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
import { nativeToolbar, verifyNative } from '../support/ToolbarActions.js';
import { connectDesktop } from '../support/DesktopPeer.js';
import {
  editOverrides,
  pointAt,
  toolbarContext,
  values,
  type WitnessSink,
} from '../support/ToolbarInput.js';
import type { Page } from '@playwright/test';
import { test, expect } from '../support/LiveComfy.js';
import {
  command,
  loadWorkflow,
  setting,
  waitForWorkflowRestore,
} from '../support/NativeWorkflow.js';
import { observeInstalledBehavior, WitnessLog } from '../support/InstalledObservation.js';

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

async function enableFields(page: Page) {
  for (const name of ['Steps', 'CFG']) await overrideMenu(page, name, true);
}

async function checkFields(page: Page) {
  const toolbar = page.getByRole('toolbar', { name: 'Global overrides' });
  for (const key of ['sampler_name', 'scheduler', 'seed', 'sampler_name']) {
    const field = toolbar.locator('[data-override-key="' + key + '"]');
    await pointAt(
      page,
      field.locator(key === 'seed' ? 'input[role="spinbutton"]' : '[role="combobox"]'),
    );
  }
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
    const log = new WitnessLog();
    await checkFields(page);
    await restoreFields(page, id, (witness) => log.add('graph', witness));
    await command(page, 'SugarCubes.ToggleMasonry');
    await expect(page.locator('.sugarcubes-workflow-masonry')).toBeVisible();
    await editOverrides(page, id, 1, (witness) => log.add('masonry', witness));
    await command(page, 'SugarCubes.ToggleMasonry');
    await expect(page.locator('.sugarcubes-workflow-masonry')).toHaveCount(0);
    await editOverrides(page, id, 2, (witness) => log.add('graph', witness));
    await observeInstalledBehavior(
      info,
      { id, witnesses: log.witnesses },
      { graph: true, masonry: true },
    );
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
    const log = new WitnessLog();
    await checkFields(page);
    await restoreFields(page, id, (witness) => log.add('web', witness));
    const grip = page.getByRole('button', { name: 'Move global overrides' });
    const toolbar = page.getByRole('toolbar', { name: 'Global overrides' });
    await expect(toolbar).toHaveAttribute('data-placement', 'docked');
    await grip.press('Enter');
    await expect(toolbar).toHaveAttribute('data-placement', 'floating');
    await editOverrides(page, id, 1, (witness) => log.add('floating', witness));
    await grip.press('Enter');
    await expect(toolbar).toHaveAttribute('data-placement', 'docked');
    await editOverrides(page, id, 2, (witness) => log.add('web', witness));
    await observeInstalledBehavior(
      info,
      { id, witnesses: log.witnesses },
      { web: true, floating: true },
    );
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

async function restoreFields(page: Page, id: string, witness?: WitnessSink) {
  const seed = page
    .getByRole('toolbar', { name: 'Global overrides' })
    .locator('[data-override-key="seed"]');
  const original = await values(page, id);
  await enableFields(page);
  const edited = await editOverrides(page, id, 0, witness);
  for (const [name, key] of [
    ['Steps', 'steps'],
    ['CFG', 'cfg'],
    ['Seed', 'seed'],
  ] as const) {
    await overrideMenu(page, name, false);
    await expect(
      page
        .getByRole('toolbar', { name: 'Global overrides' })
        .locator('[data-override-key="' + key + '"]'),
    ).toHaveCount(0);
    await expect.poll(async () => (await values(page, id))[key]).toEqual(original[key]);
    await overrideMenu(page, name, true);
    await expect.poll(() => values(page, id)).toMatchObject(edited);
  }
  await expect(seed).toBeVisible();
}

test(
  'Native actions survive frame transitions, late extensions and toolbar overflow',
  { tag: '@browser' },
  async ({ loaded: page }, info) => {
    const { initial, settled } = await nativeToolbar(page);
    await waitForWorkflowRestore(page);
    await verifyNative(page, initial, false);
    const id = await samplerScene(page, false);
    const cloud = page.getByTestId('cloud-button');
    const offered = settled.some((button) => button.id === 'cloud-button');
    await verifyNative(page, settled, false);
    await enableFields(page);
    let clicks = 0;
    const log = new WitnessLog();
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
                const state = document.body.dataset;
                state.lastToolbarAction = label;
                state.toolbarInvocations = String(Number(state.toolbarInvocations ?? 0) + 1);
              },
            },
          ],
        });
      }, label);
    }
    const activate = async (label: string, outcome: string) => {
      const action = page.getByRole('button', { name: label, exact: true });
      await expect(action).toHaveCount(1);
      const { x, y, receiver, width, height } = await pointAt(page, action);
      if (label === 'Late action') {
        await action.focus();
        await expect(action).toBeFocused();
        await page.keyboard.press('Enter');
      } else await page.mouse.click(x, y);
      await expect(page.locator('body')).toHaveAttribute(
        'data-toolbar-invocations',
        String(++clicks),
      );
      await expect(page.locator('body')).toHaveAttribute('data-last-toolbar-action', label);
      log.add(outcome, {
        context: await toolbarContext(page),
        subject: label,
        receiver,
        width,
        height,
        requested: label,
        observed: [await page.locator('body').getAttribute('data-last-toolbar-action')],
      });
    };
    await register('Early action');
    await activate('Early action', 'retained');
    const early = await page
      .getByRole('button', { name: 'Early action' })
      .evaluateHandle((element) => element);
    const states = [];
    for (const [i, enabled] of [true, false, true, false].entries()) {
      await page.evaluate((on) => window.SugarCubes.setSubstituteFrame(on), enabled);
      await expect(page.locator('[data-sc-substitute-toolbar]')).toHaveCount(enabled ? 1 : 0);
      if (i === 0) await register('Late action');
      await activate('Late action', 'lateAction');
      await activate('Early action', 'retained');
      await verifyNative(page, settled, enabled);
      expect(await early.evaluate((element) => element.isConnected)).toBe(true);
      const order = await page
        .locator('.actionbar-container button[aria-label$=" action"]')
        .evaluateAll((buttons) => buttons.map((b) => b.getAttribute('aria-label')));
      expect(order).toEqual(['Early action', 'Late action']);
      const bar = page.getByRole('toolbar', { name: 'Global overrides' });
      await expect(bar).toHaveAttribute('data-presentation', enabled ? 'substitute' : 'comfy');
      await page.setViewportSize({ width: i < 2 ? 1440 : 1190, height: 900 });
      await editOverrides(page, id, i);
      states.push({
        enabled,
        cloud: await cloud.isVisible(),
        width: await bar.evaluate((e) => e.clientWidth),
      });
      if (enabled) {
        await page.setViewportSize({ width: 640, height: 800 });
        for (const key of ['seed', 'sampler_name']) {
          const field = bar.locator('[data-override-key="' + key + '"]');
          const { receiver, width, height } = await pointAt(page, field);
          log.add('overflow', {
            context: await toolbarContext(page),
            subject: key,
            receiver,
            width,
            height,
          });
        }
        await activate('Late action', 'overflow');
        await activate('Early action', 'overflow');
        await page.setViewportSize({ width: 1440, height: 900 });
      }
    }
    await observeInstalledBehavior(
      info,
      { offered, initial, settled, states, witnesses: log.witnesses },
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
    await enableFields(page);
    let edited = await editOverrides(page, id, 0);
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
    let pass = 0;
    const log = new WitnessLog();
    for (const [enabled, width] of [
      [false, 1440],
      [true, 1440],
      [false, 1190],
      [true, 1190],
      [false, 920],
      [true, 920],
      [false, 1440],
    ] as const) {
      await page.setViewportSize({ width, height: 900 });
      await page.evaluate((on) => window.SugarCubes.setSubstituteFrame(on), enabled);
      await expect(toolbar).toHaveAttribute('data-presentation', enabled ? 'substitute' : 'comfy');
      await expect.poll(() => values(page, id)).toMatchObject(edited);
      edited = await editOverrides(page, id, ++pass, (witness) => log.add('restored', witness));
    }
    await observeInstalledBehavior(info, { id, witnesses: log.witnesses }, { restored: true });
  },
);
