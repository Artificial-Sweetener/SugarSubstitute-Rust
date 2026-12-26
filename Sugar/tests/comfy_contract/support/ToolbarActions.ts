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
/** Compare each live takeover with an unmodified host of the same distribution. */
import type { Page } from '@playwright/test';
import { expect } from './LiveComfy.js';
import { waitForWorkflowRestore } from './NativeWorkflow.js';
import { pointAt } from './ToolbarInput.js';

/** Open the frame command that represents the installed Manager button. */
export async function extensionsEntry(page: Page) {
  await page
    .locator('header.sc-substitute-frame .sc-app-orb[aria-label="Application menu"]')
    .click();
  return page.getByRole('menuitem', { name: 'Extensions', exact: true });
}

/** Record native offers on a clean page before any extension takeover, and again after late setup. */
export async function nativeToolbar(page: Page) {
  const bare = await page.context().newPage();
  await bare.route('**/*', async (route) => {
    const path = new URL(route.request().url()).pathname;
    if (path.endsWith('/extensions')) {
      const response = await route.fetch();
      const scripts = (await response.json()) as string[];
      await route.fulfill({
        response,
        json: scripts.filter((script) => !script.toLowerCase().includes('sugarcubes')),
      });
    } else if (path.toLowerCase().startsWith('/extensions/sugarcubes/')) {
      await route.fulfill({ contentType: 'text/javascript', body: '' });
    }
    // Every other request takes the answers each live page gets, remote services included.
    else await route.fallback();
  });
  try {
    await bare.goto('/', { waitUntil: 'domcontentloaded' });
    await waitForWorkflowRestore(bare);
    await expect(bare.getByTestId('queue-overlay-toggle')).toBeVisible();
    const initial = await buttons(bare);
    await bare.evaluate(async () => {
      const { app } = await import('/scripts/app.js');
      const node = window.LiteGraph?.createNode('KSampler');
      if (!node) throw new Error('Missing native KSampler');
      app.graph.add(node);
      await new Promise((resolve) => requestAnimationFrame(() => requestAnimationFrame(resolve)));
    });
    const settled = await buttons(bare);
    expect(await bare.evaluate(() => !!window.SugarCubes)).toBe(false);
    return { initial, settled };
  } finally {
    await bare.close();
    await page.bringToFront();
  }
}

/** Inventory enabled and disabled native controls, including unfamiliar first-party contributions. */
async function buttons(page: Page) {
  return page
    .locator('#graph-canvas-container .actionbar-container button:visible')
    .evaluateAll((buttons) =>
      buttons.map((button) => ({
        id: button.getAttribute('data-testid'),
        name: button.getAttribute('aria-label'),
        icon: button.querySelector('i')?.className ?? null,
        disabled: button.matches(':disabled'),
      })),
    );
}

type Inventory = Awaited<ReturnType<typeof buttons>>;

function projection(offer: Inventory[number]): string {
  if (offer.id === 'queue-button' || offer.id === 'queue-mode-menu-trigger') return 'Generate';
  if (!offer.id) {
    if (offer.name === 'Increment') return 'Increase generation batch';
    if (offer.name === 'Decrement') return 'Decrease generation batch';
    if (offer.name === 'Cancel current run') return 'Skip generation';
  }
  throw new Error('Unmapped action hidden by generation controls ' + JSON.stringify(offer));
}

/** Match each offered action in order, including recovery and deploy variants when present. */
export async function verifyNative(page: Page, inventory: Inventory, framed: boolean) {
  const bar = page.locator('#graph-canvas-container .actionbar-container');
  const actions = bar.locator('button:not(.sc-overrides-toolbar *)');
  const originals = await actions.evaluateAll((buttons, offers) => {
    let next = 0;
    return offers.map((offer) => {
      const index = buttons.findIndex(
        (button, i) =>
          i >= next &&
          (offer.id
            ? button.getAttribute('data-testid') === offer.id
            : offer.name
              ? button.getAttribute('aria-label') === offer.name
              : (button.querySelector('i')?.className ?? null) === offer.icon),
      );
      if (index >= 0) next = index + 1;
      return index;
    });
  }, inventory);
  for (const [i, offer] of inventory.entries()) {
    const index = originals[i] ?? -1;
    expect(index, 'Native toolbar order ' + JSON.stringify(offer)).toBeGreaterThanOrEqual(0);
    const native = actions.nth(index);
    if (
      framed &&
      offer.name === 'Extensions' &&
      offer.icon?.split(/\s+/).includes('icon-[comfy--extensions-blocks]')
    ) {
      // Some frontends seat the Manager inside the action bar instead of beside it.
      await expect(native).toHaveAttribute('data-sc-substitute-extensions', '');
      await expect(native).toBeHidden();
      const entry = await extensionsEntry(page);
      await expect(entry).toBeEnabled();
      await pointAt(page, entry);
      await page.keyboard.press('Escape');
      await expect(entry).toHaveCount(0);
      continue;
    }
    if (
      framed &&
      (await native.evaluate((button) => !!button.closest('[data-sc-generation-native]')))
    ) {
      const target = page.getByRole('button', { name: projection(offer), exact: true });
      await expect(target).toBeVisible();
      if (offer.id === 'queue-mode-menu-trigger') {
        const { x, y } = await pointAt(page, target);
        await page.mouse.click(x, y, { button: 'right' });
        const menu = page.getByRole('menu', { name: 'Generation mode' });
        await expect(menu).toBeVisible();
        await page.keyboard.press('Escape');
        await expect(menu).toHaveCount(0);
      }
      continue;
    }
    await expect(native, JSON.stringify(offer)).toBeVisible();
    if (!offer.disabled) {
      await expect(native).toBeEnabled();
      await pointAt(page, native);
    }
  }
}
