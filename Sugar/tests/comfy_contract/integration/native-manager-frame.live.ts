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
import { waitForWorkflowRestore } from '../support/NativeWorkflow.js';
import { observeInstalledBehavior } from '../support/InstalledObservation.js';

async function menu(page: Page) {
  await page
    .locator('header.sc-substitute-frame .sc-app-orb[aria-label="Application menu"]')
    .click();
  return page.getByRole('menuitem', { name: 'Extensions', exact: true });
}
async function managerState(page: Page) {
  await waitForWorkflowRestore(page);
  const response = await page.request.get('/api/system_stats');
  await expect(response).toBeOK();
  const body = (await response.json()) as { system: { argv: string[] } };
  return {
    enabled: body.system.argv.includes('--enable-manager'),
    renderer: await page.evaluate(() => window.LiteGraph?.vueNodesMode ?? null),
  };
}
test(
  'the installed Manager toolbar button yields its row to the framed Extensions command and returns on release',
  { tag: '@browser' },
  async ({ loaded: page }, info) => {
    const state = await managerState(page);
    await page.evaluate(() => window.SugarCubes.setSubstituteFrame(false));
    const native = page.getByRole('button', { name: 'Extensions', exact: true });
    if (state.enabled)
      await expect(native)
        .toBeVisible()
        .catch(() => {});
    const before = await native.isVisible(),
      button = before ? await native.elementHandle() : null;
    const describe = async () =>
      button?.evaluate((b) => {
        // The frame hides the button's own box: its wrapper beside the action bar, or the button
        // itself where the frontend seats it inside the bar.
        const box = b.closest<HTMLElement>('[data-sc-substitute-extensions]');
        const r = b.getBoundingClientRect();
        return {
          marked: !!box,
          ownBox: !box || box === b || box.querySelectorAll('button').length === 1,
          display: getComputedStyle(box ?? b).display,
          reachable:
            r.width > 0 &&
            r.height > 0 &&
            b.contains(document.elementFromPoint(r.x + r.width / 2, r.y + r.height / 2)),
          row: !!b.closest('[data-sc-substitute-toolbar-line]'),
        };
      }) ?? null;
    const original = await describe();
    await page.evaluate(() => window.SugarCubes.setSubstituteFrame(true));
    const entry = await menu(page);
    const offered = await entry.isVisible();
    await page.keyboard.press('Escape');
    // The orb sits where the workflow tab returns on release; a resting pointer there raises the
    // tab's delayed tooltip over the Extensions button and takes the reachability hit test.
    await page.mouse.move(5, 895);
    const active = await describe();
    await page.evaluate(() => window.SugarCubes.setSubstituteFrame(false));
    if (button)
      await expect
        .poll(async () => (await describe())?.reachable ?? false)
        .toBe(true)
        .catch(() => {});
    const released = await describe();
    const actual = {
      nativeBefore: before,
      originalReachable: original?.reachable ?? false,
      offered,
      hiddenInRow: !!active?.marked && active.ownBox && active.row && active.display === 'none',
      originalRestored:
        !!released?.reachable && !released.marked && original?.display === released.display,
    };
    await observeInstalledBehavior(info, { state, original, active, released }, actual);
    expect(
      actual,
      'S171: an enabled Manager supplies a reachable toolbar button, the frame suppresses just that wrapper in favor of its own Extensions item, then restores its original layout',
    ).toEqual({
      nativeBefore: state.enabled,
      originalReachable: state.enabled,
      offered: true,
      hiddenInRow: state.enabled,
      originalRestored: state.enabled,
    });
  },
);
test('the framed Extensions menu opens the actual installed Nodes Manager panel', async ({
  loaded: page,
}, info) => {
  const state = await managerState(page);
  await page.evaluate(() => window.SugarCubes.setSubstituteFrame(true));
  const entry = await menu(page);
  await entry.click();
  const panel = page
    .getByRole('dialog')
    .filter({ has: page.getByRole('heading', { name: 'Nodes Manager', exact: true }) });
  const fallback = page.getByRole('dialog').filter({ hasText: 'Extension Name' });
  await expect
    .poll(async () => (await panel.isVisible()) || (await fallback.isVisible()))
    .toBe(true)
    .catch(() => {});
  const actual = {
    manager: await panel.isVisible(),
    catalog: await panel.getByText('All Extensions', { exact: true }).isVisible(),
    settings: await fallback.isVisible(),
  };
  const dialogs = await page.getByRole('dialog').allTextContents();
  await observeInstalledBehavior(
    info,
    { state, dialogContents: dialogs.map((s) => s.slice(0, 350)) },
    actual,
  );
  expect(
    actual,
    'optional-manager: Extensions opens the registered native Nodes Manager and its extensions catalog when enabled; the disabled native command opens extension settings',
  ).toEqual({ manager: state.enabled, catalog: state.enabled, settings: !state.enabled });
});
