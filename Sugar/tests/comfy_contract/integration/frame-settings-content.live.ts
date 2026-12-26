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
/** Exercise the installed settings navigation, About metadata and selectable frame content. */
import type { Locator, Page } from '@playwright/test';
import { expect, test } from '../support/LiveComfy.js';
import { waitForWorkflowRestore } from '../support/NativeWorkflow.js';
import { isRecord } from '../../../frontend/comfyui/ui/types/common.js';

async function openFrameSettings(page: Page) {
  await page.evaluate(() => window.SugarCubes.setSubstituteFrame(true));
  await page
    .locator('header.sc-substitute-frame .sc-app-orb[aria-label="Application menu"]')
    .click();
  await page.getByRole('menuitem', { name: 'Settings', exact: true }).click();
  const dialog = page.getByTestId('settings-dialog');
  await expect(dialog.locator('.sc-sw[data-mode="frame"]')).toBeVisible();
  return dialog;
}

test('About displays the running core version supplied by native system stats', async ({
  loaded: page,
  request,
}, info) => {
  const response = await request.get('/api/system_stats');
  await expect(response).toBeOK();
  const stats: unknown = await response.json();
  const version =
    isRecord(stats) && isRecord(stats.system) ? stats.system.comfyui_version : undefined;
  expect(version, 'P5: the running Comfy server supplies a nonempty core version').toEqual(
    expect.stringMatching(/\S/),
  );
  const dialog = await openFrameSettings(page);
  await dialog.locator('.sc-sw-nav-item[data-entry="about"]').click();
  const actual = dialog
    .getByTitle('Open ComfyUI project website')
    .locator('.sc-settings-about__version-meta > span');
  await expect(actual, 'P5: the visible ComfyUI version matches this core').toHaveText(
    String(version),
  );
  await info.attach('measured-host-outcome', {
    contentType: 'application/json',
    body: JSON.stringify({ matchesRunningCore: (await actual.textContent()) === version }),
  });
  await info.attach('measured-host-state', {
    contentType: 'application/json',
    body: JSON.stringify({ systemStats: version, displayed: await actual.textContent() }),
  });
});

test('projected settings navigation activates each named native panel and releases it on return', async ({
  loaded: page,
}, info) => {
  const dialog = await openFrameSettings(page);
  const actions = await dialog.evaluateHandle((root) => {
    const seen: string[] = [];
    root.addEventListener(
      'click',
      (e) => {
        const item =
          e.target instanceof Element ? e.target.closest<HTMLElement>('[data-nav-id]') : null;
        if (item?.dataset.navId) seen.push(item.dataset.navId);
      },
      true,
    );
    return seen;
  });
  for (const id of ['keybinding', 'extension']) {
    const row = dialog.locator('.sc-sw-nav-item[data-entry="panel/' + id + '"]');
    await expect(row, 'S32: the native ' + id + ' panel has its own projected entry').toBeVisible();
    await row.click();
    await expect(dialog).toHaveAttribute('data-sc-sw-panel', id);
    await expect(row).toHaveAttribute('aria-current', 'page');
  }
  await dialog.locator('.sc-sw-nav-item[data-entry="about"]').click();
  await expect(dialog).not.toHaveAttribute('data-sc-sw-panel', /.+/);
  const seen = await actions.jsonValue();
  await info.attach('measured-host-state', {
    contentType: 'application/json',
    body: JSON.stringify({ nativeClicks: seen }),
  });
  expect(
    seen,
    'S32: each projected click goes to its corresponding native settings entry exactly once',
  ).toEqual(['keybinding', 'extension']);
  await page.evaluate(() => window.SugarCubes.setSubstituteFrame(false));
  await expect(dialog.locator('.sc-sw[data-mode="frame"]')).toHaveCount(0);
  await expect(
    dialog.locator('[data-nav-id="keybinding"]'),
    'S32: native navigation becomes usable again after releasing the frame',
  ).toBeVisible();
  await actions.dispose();
});

test('the projected settings icon retains the original native navigation artwork', async ({
  loaded: page,
}, info) => {
  const dialog = await openFrameSettings(page);
  const result = await dialog.evaluate((root) => {
    const originals = [...root.querySelectorAll<HTMLElement>('[data-nav-id]')];
    const entries = [...root.querySelectorAll<HTMLElement>('.sc-sw-nav-item[data-entry]')];
    return originals.flatMap((original) => {
      const id = original.dataset.navId;
      const icon = original.querySelector('i');
      if (!id || !icon) return [];
      const projected = entries.find(
        (row) => row.dataset.entry === (id.startsWith('root/') ? id : 'panel/' + id),
      );
      if (!projected) return [];
      const copy = projected.querySelector('.sc-sw-nav-icon i');
      return [
        {
          id,
          original: icon.outerHTML,
          copy: copy?.outerHTML ?? null,
          independent: !!copy && copy !== icon,
        },
      ];
    });
  });
  await info.attach('measured-host-outcome', {
    contentType: 'application/json',
    body: JSON.stringify({
      missingOrIncorrectIcons: result
        .filter((row) => row.original !== row.copy || !row.independent)
        .map((row) => row.id),
    }),
  });
  await info.attach('measured-host-state', {
    contentType: 'application/json',
    body: JSON.stringify(result),
  });
  expect(
    result.map((row) => row.id),
    'S33: the projected artwork includes the native workspace and panel entries',
  ).toEqual(expect.arrayContaining(['root/Comfy', 'keybinding', 'extension']));
  for (const row of result) {
    expect.soft(row.copy, 'S33: preserve the native icon for ' + row.id).toBe(row.original);
    expect.soft(row.independent, 'S33: copy the icon and retain its original owner').toBe(true);
  }
});

/**
 * The selection rule in force for an element's text. An element left at `auto` takes its
 * parent's rule; one engine reports the rule it took and another reports `auto`, so the nearest
 * element that states a rule is read.
 */
async function effectiveUserSelect(target: Locator): Promise<string> {
  return target.evaluate((element) => {
    for (let current: Element | null = element; current; current = current.parentElement) {
      const rule = getComputedStyle(current).userSelect;
      if (rule !== 'auto') return rule;
    }
    return 'auto';
  });
}
test(
  'a native toast remains selectable inside the Substitute frame',
  { tag: '@browser' },
  async ({ loaded: page }) => {
    await page.evaluate(async () => {
      window.SugarCubes.setSubstituteFrame(true);
      const { app } = await import('/scripts/app.js');
      const host = app as unknown as { extensionManager: { toast: { add(msg: unknown): void } } };
      host.extensionManager.toast.add({
        severity: 'info',
        summary: 'Compatibility notification',
        detail: 'Selectable native message',
        life: 60000,
      });
    });
    const message = page.getByText('Selectable native message', { exact: true });
    await expect(message).toBeVisible();
    await expect
      .poll(() => effectiveUserSelect(message), {
        message: 'S53: the visible native message permits text selection',
      })
      .toBe('text');
    await expect(
      page.locator('header.sc-substitute-frame .sc-app-orb'),
      'The surrounding frame remains desktop chrome',
    ).toHaveCSS('user-select', 'none');
  },
);

test(
  'a native markdown note can be selected and copied inside the Substitute frame',
  { tag: '@browser' },
  async ({ loaded: page }) => {
    await waitForWorkflowRestore(page);
    await page.evaluate(async () => {
      const { app } = await import('/scripts/app.js');
      const host = app as typeof app & { loadGraphData(data: unknown): Promise<void> };
      window.SugarCubes.setSubstituteFrame(true);
      await host.loadGraphData({
        version: 0.4,
        last_node_id: 1,
        last_link_id: 0,
        links: [],
        groups: [],
        config: {},
        extra: {},
        nodes: [
          {
            id: 1,
            type: 'MarkdownNote',
            pos: [120, 120],
            size: [360, 180],
            flags: {},
            mode: 0,
            order: 0,
            inputs: [],
            outputs: [],
            properties: {},
            widgets_values: ['Native markdown witness'],
          },
        ],
      });
    });
    const witness = page
      .getByText('Native markdown witness', { exact: true })
      .filter({ visible: true })
      .first();
    await expect(witness).toBeVisible();
    expect
      .soft(
        await effectiveUserSelect(witness),
        'S161: the real rendered markdown content permits text selection',
      )
      .toBe('text');
    const box = await witness.evaluate((element) => {
      const range = document.createRange();
      range.selectNodeContents(element);
      const { x, y, width, height } = range.getBoundingClientRect();
      return { x, y, width, height };
    });
    await page.mouse.move(box.x + 1, box.y + box.height / 2);
    await page.mouse.down();
    try {
      await page.mouse.move(box.x + box.width - 1, box.y + box.height / 2, { steps: 12 });
    } finally {
      await page.mouse.up();
    }
    expect(
      await page.evaluate(() => getSelection()?.toString()),
      'S161: dragging across native markdown selects the displayed words',
    ).toContain('markdown');
    await expect(page.locator('header.sc-substitute-frame .sc-app-orb')).toHaveCSS(
      'user-select',
      'none',
    );
  },
);
