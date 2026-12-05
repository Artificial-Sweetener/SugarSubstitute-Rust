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

import { createHash } from 'node:crypto';
import type { Page } from '@playwright/test';
import { test, expect } from '../support/LiveComfy.js';
import { command, setting, waitForWorkflowRestore } from '../support/NativeWorkflow.js';
import { observeInstalledBehavior } from '../support/InstalledObservation.js';

const cube = 'Artificial-Sweetener/Base-Cubes/Invert.cube';
const pickerType = 'SugarCubes.Cube.' + createHash('sha256').update(cube).digest('hex');

async function search(page: Page) {
  await setting(page, 'Comfy.NodeSearchBoxImpl.FollowCursor', false);
  await command(page, 'Workspace.SearchBox.Toggle');
  const input = page.locator('input[placeholder="Add a node..."]');
  await expect(input).toBeVisible();
  await input.fill('Invert');
  const rows = page.getByRole('option');
  const first = rows.filter({ hasText: 'Base-Cubes' }).first(),
    mask = rows.filter({ hasText: /Invert\s*Mask/i }).first();
  await expect(first).toBeVisible();
  await expect(mask).toBeVisible();
  await page.evaluate(
    () =>
      new Promise<void>((resolve) =>
        requestAnimationFrame(() => requestAnimationFrame(() => resolve())),
      ),
  );
  return { first, mask };
}
async function refreshPicker(page: Page) {
  await page.evaluate(() => {
    void window.SugarCubes.openLibrary();
  });
  const cart = page.locator('.sc-cube-stack-cart-dialog');
  await expect(cart).toBeVisible();
  const received = page.waitForResponse(
    (r) => r.url().includes('/sugarcubes/picker_catalog') && r.ok(),
  );
  await cart.getByRole('button', { name: 'Refresh' }).click();
  await received;
  await cart.getByRole('button', { name: 'Cancel' }).click();
  await expect(cart).toBeHidden();
}
async function inspectResults(page: Page, choose: 'first' | 'mask') {
  const rows = await search(page);
  const describe = (row: typeof rows.first) =>
    row.evaluate((el) => {
      const marked = el.querySelector('[data-sugarcubes-picker-result-type]'),
        model = el.querySelector('[data-sugarcubes-picker-model-title]'),
        title = el.querySelector('.sugarcubes-model-title');
      return {
        shown: (el as HTMLElement).innerText,
        category: marked?.textContent ?? null,
        model: model?.getAttribute('data-sugarcubes-picker-model-title') ?? null,
        label: title?.getAttribute('aria-label') ?? null,
      };
    });
  const cubeRow = await describe(rows.first),
    ordinary = await describe(rows.mask);
  const ids = () =>
    page.evaluate(async () => {
      const { app } = await import('/scripts/app.js');
      return (
        app.graph as unknown as {
          _nodes: {
            id: number | string;
            type: string;
            properties?: { sugarcubes_cube?: { cube_id?: string } };
          }[];
        }
      )._nodes.map((n) => ({
        id: n.id,
        type: n.type,
        cube: n.properties?.sugarcubes_cube?.cube_id ?? null,
      }));
    });
  const before = await ids();
  await rows[choose].click();
  await expect.poll(async () => (await ids()).length).toBe(before.length + 1);
  const added = (await ids()).filter((n) => !before.some((b) => b.id === n.id));
  return {
    cubeRow,
    ordinary,
    added: added.map((n) => ({ type: n.cube ? 'cube' : n.type, cube: n.cube })),
  };
}
for (const [id, title] of [
  [
    'S150',
    'native picker model titles identify Invert and leave the ordinary Invert Mask title intact',
  ],
  [
    'S151',
    'refreshing the native picker preserves the Cube pack category and the ordinary mask category',
  ],
  ['P8', 'choosing similarly named Cube and ordinary search results preserves each native origin'],
] as const) {
  test(title, { tag: '@browser' }, async ({ loaded: page }, info) => {
    await waitForWorkflowRestore(page);
    const before = await inspectResults(page, 'first');
    await refreshPicker(page);
    const after = await inspectResults(page, 'mask');
    const states = [before, after],
      picked = states.flatMap((s) => s.added);
    const actual = {
      picked,
      rows: states.map((s) => {
        if (id === 'S150')
          return {
            cubeTitle: s.cubeRow.label,
            cubeType: s.cubeRow.model === pickerType,
            ordinaryTitle: s.ordinary.label,
            ordinaryMatches: /Invert\s*Mask/.test(s.ordinary.shown),
          };
        if (id === 'S151')
          return {
            cubeCategory: s.cubeRow.category,
            ordinaryCategory: s.ordinary.category,
            ordinaryPath: s.ordinary.shown.includes('image / mask'),
          };
        return {
          cubePack: s.cubeRow.category,
          ordinaryHasCubePack: s.ordinary.category !== null,
          cubeTitle: s.cubeRow.model === pickerType,
          ordinaryHasCubeTitle: s.ordinary.model !== null,
        };
      }),
    };
    const expected =
      id === 'S150'
        ? {
            cubeTitle: 'Unspecified Invert',
            cubeType: true,
            ordinaryTitle: null,
            ordinaryMatches: true,
          }
        : id === 'S151'
          ? { cubeCategory: 'Base-Cubes', ordinaryCategory: null, ordinaryPath: true }
          : {
              cubePack: 'Base-Cubes',
              ordinaryHasCubePack: false,
              cubeTitle: true,
              ordinaryHasCubeTitle: false,
            };
    await observeInstalledBehavior(info, { before, after }, actual);
    expect(
      actual,
      id +
        ': the actual result selection creates the matching Cube or native mask node and only the Cube row receives its title and pack',
    ).toEqual({
      picked: [
        { type: 'cube', cube },
        { type: 'InvertMask', cube: null },
      ],
      rows: [expected, expected],
    });
  });
}
test('publishing native Vue definitions places Cube registrations first and preserves the ordinary constructors', async ({
  loaded: page,
}, info) => {
  await waitForWorkflowRestore(page);
  const tap = await page.evaluateHandle(async () => {
    const { app } = await import('/scripts/app.js');
    interface Def {
      name: string;
    }
    interface Owner {
      beforeRegisterVueAppNodeDefs?: (defs: Def[]) => void;
    }
    const host = app as unknown as { extensions: Owner[] };
    const ext = host.extensions.find(
      (e) => e.beforeRegisterVueAppNodeDefs && Reflect.get(e, 'name')?.startsWith('SugarCubes.'),
    );
    const original = ext?.beforeRegisterVueAppNodeDefs;
    if (!ext || !original) throw new Error('Missing installed SugarCubes Vue registration hook');
    const events: { first: string[]; cubeEnd: number; firstOrdinary: number; count: number }[] = [];
    ext.beforeRegisterVueAppNodeDefs = function (defs) {
      original.call(this, defs);
      const names = defs.map((d) => d.name),
        isCube = (n: string) => n.startsWith('SugarCubes.Cube.');
      events.push({
        first: names.slice(0, 5),
        cubeEnd: names.findLastIndex(isCube),
        firstOrdinary: names.findIndex((n) => !isCube(n)),
        count: names.filter(isCube).length,
      });
    };
    return {
      events,
      release: () => {
        ext.beforeRegisterVueAppNodeDefs = original;
      },
    };
  });
  try {
    await refreshPicker(page);
    await page.evaluate(async () => {
      const { app } = await import('/scripts/app.js');
      await (app as unknown as { refreshComboInNodes(): Promise<void> }).refreshComboInNodes();
    });
    await expect
      .poll(() => tap.evaluate((t) => t.events.length))
      .toBeGreaterThan(0)
      .catch(() => {});
    const calls = await tap.evaluate((t) => t.events);
    const constructors = await page.evaluate((type) => {
      const lite = window.LiteGraph as unknown as {
        registered_node_types: Record<string, unknown>;
        createNode(
          t: string,
        ): { type: string; properties?: { sugarcubes_cube?: { cube_id: string } } } | null;
      };
      return {
        registered: [type, 'InvertMask'].map(
          (k) => typeof lite.registered_node_types[k] === 'function',
        ),
        cube: lite.createNode(type)?.properties?.sugarcubes_cube?.cube_id ?? null,
        ordinary: lite.createNode('InvertMask')?.type ?? null,
      };
    }, pickerType);
    const actual = {
      fired: calls.length > 0,
      cubesFirst:
        calls.length > 0 &&
        calls.every(
          (c) => c.count > 0 && c.firstOrdinary === c.count && c.cubeEnd < c.firstOrdinary,
        ),
      ...constructors,
    };
    await observeInstalledBehavior(info, { calls, constructors }, actual);
    expect(
      actual,
      'picker-registration-order: native Vue publication places all Cube types before ordinary definitions, and the two picker types construct distinct native nodes',
    ).toEqual({
      fired: true,
      cubesFirst: true,
      registered: [true, true],
      cube,
      ordinary: 'InvertMask',
    });
  } finally {
    await tap.evaluate((t) => t.release());
  }
});
