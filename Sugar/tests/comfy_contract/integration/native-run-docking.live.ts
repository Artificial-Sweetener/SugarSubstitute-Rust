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

import type { Page } from '@playwright/test';
import { test, expect } from '../support/LiveComfy.js';
import { setting, waitForWorkflowRestore } from '../support/NativeWorkflow.js';
import { observeInstalledBehavior } from '../support/InstalledObservation.js';

async function settle(page: Page) {
  await page.evaluate(
    () =>
      new Promise<void>((resolve) =>
        requestAnimationFrame(() =>
          requestAnimationFrame(() => requestAnimationFrame(() => resolve())),
        ),
      ),
  );
}
async function frame(page: Page, on: boolean) {
  await page.evaluate((on) => window.SugarCubes.setSubstituteFrame(on), on);
  await settle(page);
}
async function dragRun(page: Page, dock: boolean) {
  const grip = page.locator('.actionbar').locator('.drag-handle').first();
  const bounds = await grip.boundingBox();
  if (!bounds) throw new Error('The installed Run drag handle has no bounds');
  const x = bounds.x + bounds.width / 2,
    y = bounds.y + bounds.height / 2;
  await page.mouse.move(x, y);
  await page.mouse.down();
  try {
    await page.mouse.move(x - 75, y + 65, { steps: 8 });
    if (dock) {
      const target = page.getByText('Dock to top', { exact: true });
      await expect(target).toBeVisible();
      const b = await target.boundingBox();
      if (!b) throw new Error('The native dock target has no bounds');
      await page.mouse.move(b.x + b.width / 2, b.y + b.height / 2, { steps: 12 });
    } else await page.mouse.move(x - 160, y + 195, { steps: 12 });
  } finally {
    await page.mouse.up();
  }
  await settle(page);
}
async function installSampler(page: Page) {
  await page.evaluate(async () => {
    const { app } = await import('/scripts/app.js');
    const sampler = window.LiteGraph?.createNode('KSampler');
    if (!sampler) throw new Error('Missing installed sampler for Global overrides');
    app.graph.add(sampler);
  });
  await settle(page);
}
async function runGeometry(page: Page) {
  return page.evaluate(() => {
    const native = document.querySelector<HTMLElement>('.actionbar')!,
      controls = document.querySelector<HTMLElement>('.sc-overrides-toolbar');
    const r = controls?.getBoundingClientRect(),
      n = native.getBoundingClientRect();
    return {
      position: getComputedStyle(native).position,
      docked: localStorage.getItem('Comfy.MenuPosition.Docked'),
      maxWidth: controls ? parseFloat(getComputedStyle(controls).maxWidth) : null,
      box: r ? [r.x, r.y, r.width, r.height] : [],
      native: [n.x, n.y, n.width, n.height],
      slot: controls?.parentElement?.classList.contains('sc-overrides-dock-slot') ?? false,
      fields: controls?.contains(document.querySelector('.sc-overrides-fields')) ?? false,
    };
  });
}
test(
  'docking the real Run bar restores the width budget of its neighboring Global overrides',
  { tag: '@browser' },
  async ({ loaded: page }, info) => {
    await waitForWorkflowRestore(page);
    await frame(page, false);
    await installSampler(page);
    const initial = await runGeometry(page);
    await dragRun(page, false);
    const floating = await runGeometry(page);
    await dragRun(page, true);
    const restored = await runGeometry(page);
    const actual = {
      nativeModes: [initial, floating, restored].map((g) => g.docked),
      positions: [initial, floating, restored].map((g) =>
        ['absolute', 'fixed'].includes(g.position),
      ),
      moreSpace:
        floating.maxWidth !== null &&
        initial.maxWidth !== null &&
        floating.maxWidth > initial.maxWidth,
      originalBudget:
        restored.maxWidth !== null &&
        initial.maxWidth !== null &&
        Math.abs(restored.maxWidth - initial.maxWidth) <= 1,
      fields: [initial, floating, restored].every((g) => g.slot && g.fields && g.box[2]! > 0),
    };
    await observeInstalledBehavior(info, { initial, floating, restored }, actual);
    expect(
      actual,
      'S52: undocking native Run frees width for the same Global overrides fields and redocking restores the original pixel budget',
    ).toEqual({
      nativeModes: ['true', 'false', 'true'],
      positions: [false, true, false],
      moreSpace: true,
      originalBudget: true,
      fields: true,
    });
  },
);
test(
  'native Run and batch controls survive a floating Run strip and frame takeover',
  { tag: '@browser' },
  async ({ loaded: page }, info) => {
    await waitForWorkflowRestore(page);
    await frame(page, false);
    const run = page.locator('.actionbar').getByTestId('queue-button'),
      batch = page.locator('.actionbar').getByRole('textbox', { name: 'Batch Count', exact: true });
    const first = await batch.inputValue(),
      runOwner = await run.elementHandle(),
      batchOwner = await batch.elementHandle();
    if (!runOwner || !batchOwner) throw new Error('Native Run and batch controls are required');
    await dragRun(page, false);
    const floated = await runGeometry(page);
    await frame(page, true);
    const plus = page.getByRole('button', { name: 'Increase generation batch', exact: true });
    if (await plus.isEnabled()) await plus.click();
    const frameCount = await page
      .getByRole('spinbutton', { name: 'Generation batch count', exact: true })
      .inputValue();
    const taken = await batchOwner.evaluate((e) => !!e.closest('[data-sc-generation-native]'));
    await frame(page, false);
    await dragRun(page, true);
    const restored = await runGeometry(page);
    const actual = {
      floated: floated.docked,
      returned: restored.docked,
      taken,
      frameChanged: Number(frameCount) === Number(first) + 1,
      batchCount: (await batch.inputValue()) === frameCount,
      sameRun: await run.evaluate((e, ref) => e === ref, runOwner),
      sameBatch: await batch.evaluate((e, ref) => e === ref, batchOwner),
      released:
        (await run.isVisible()) &&
        (await batch.isVisible()) &&
        !(await batchOwner.evaluate((e) => !!e.closest('[data-sc-generation-native]'))),
    };
    await observeInstalledBehavior(info, { first, frameCount, floated, restored }, actual);
    expect(
      actual,
      'S117: both native controls retain identity, the framed batch change reaches the field, and both controls return to the dock',
    ).toEqual({
      floated: 'false',
      returned: 'true',
      taken: true,
      frameChanged: true,
      batchCount: true,
      sameRun: true,
      sameBatch: true,
      released: true,
    });
  },
);
test(
  'visible legacy extension content alone reserves width beside native Run',
  { tag: '@browser' },
  async ({ loaded: page }, info) => {
    await waitForWorkflowRestore(page);
    await frame(page, false);
    const legacy = page.getByTestId('legacy-topbar-container');
    const button = await legacy.evaluateHandle((e) => {
      const group = e.querySelector('.comfyui-button-group');
      if (!group) throw new Error('Missing installed legacy extension button group');
      const button = document.createElement('button');
      button.textContent = 'Legacy extension control';
      button.hidden = true;
      group.append(button);
      return button;
    });
    const sample = async () => {
      await settle(page);
      return legacy.evaluate((e) => ({
        empty: e.hasAttribute('data-sc-empty-run-content'),
        width: e.getBoundingClientRect().width,
      }));
    };
    const states = [await sample()];
    await button.evaluate((b) => (b.hidden = false));
    states.push(await sample());
    await button.evaluate((b) => (b.hidden = true));
    states.push(await sample());
    await button.evaluate((b) => b.remove());
    states.push(await sample());
    const actual = states.map((s) => ({ empty: s.empty, space: s.width > 0 }));
    await observeInstalledBehavior(info, { states }, actual);
    expect(
      actual,
      'S118: a visible legacy extension button reserves native strip width; hiding and removing it each release all empty space',
    ).toEqual([false, true, false, false].map((space) => ({ empty: !space, space })));
  },
);
test(
  'docked native queue hides only its adjacent splitter gutter and restores it on exit',
  { tag: '@browser' },
  async ({ loaded: page }, info) => {
    await waitForWorkflowRestore(page);
    await setting(page, 'Comfy.Queue.QPOV2', true);
    await frame(page, true);
    const select = async (id: string) => {
      await page.evaluate(async (id) => {
        const { app } = await import('/scripts/app.js');
        (
          app as unknown as { extensionManager: { sidebarTab: { activeSidebarTabId: string } } }
        ).extensionManager.sidebarTab.activeSidebarTabId = id;
      }, id);
      await expect(page.getByTestId('job-history-sidebar')).toHaveCount(
        id === 'job-history' ? 1 : 0,
      );
      await settle(page);
    };
    const sample = () =>
      page.evaluate(() => {
        const adjacent = document.querySelector<HTMLElement>(
            '.side-bar-panel + :is(.p-splitter-gutter,[role="separator"])',
          ),
          other = document.querySelector<HTMLElement>(
            '.graph-canvas-panel + :is(.p-splitter-gutter,[role="separator"])',
          );
        const state = (g: HTMLElement | null) =>
          g
            ? {
                display: getComputedStyle(g).display,
                width: g.getBoundingClientRect().width,
                height: g.getBoundingClientRect().height,
              }
            : null;
        return { adjacent: state(adjacent), other: state(other) };
      });
    await select('node-library');
    const before = await sample();
    await select('job-history');
    const docked = await sample();
    await select('node-library');
    const after = await sample();
    const actual = {
      before: !!before.adjacent && before.adjacent.width > 0,
      hidden:
        docked.adjacent === null ||
        (docked.adjacent.display === 'none' && docked.adjacent.width === 0),
      restored:
        after.adjacent?.display === before.adjacent?.display &&
        after.adjacent?.width === before.adjacent?.width,
      other:
        !!before.other &&
        [docked, after].every(
          (v) =>
            v.other?.display === before.other?.display && v.other?.width === before.other?.width,
        ),
    };
    await observeInstalledBehavior(info, { before, docked, after }, actual);
    expect(
      actual,
      'splitter-gutter: opening the installed job history hides its resize gutter, preserves the separate graph gutter and restores the sidebar gutter on exit',
    ).toEqual({ before: true, hidden: true, restored: true, other: true });
  },
);
