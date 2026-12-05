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

/** Inspect the actual menu pixels' CSS owners in the installed frontend, including keyboard focus and frame release. */
import { expect, test } from '../support/LiveComfy.js';
import { observeInstalledBehavior } from '../support/InstalledObservation.js';
import { loadWorkflow, setting, waitForWorkflowRestore } from '../support/NativeWorkflow.js';
import type { Locator, Page } from '@playwright/test';

type Family = 'ContextMenu' | 'TieredMenu' | 'Menu';
const looks = {
  fluent: [
    'rgb(41, 41, 41)',
    'rgba(0, 0, 0, 0)',
    '4px',
    '4px',
    'rgb(214, 214, 214)',
    'rgb(61, 61, 61)',
  ],
  photopro: [
    'rgb(240, 240, 240)',
    'rgb(138, 138, 138)',
    '0px',
    '0px',
    'rgb(17, 17, 17)',
    'rgb(204, 232, 255)',
  ],
  gimp: [
    'rgb(60, 60, 60)',
    'rgb(26, 26, 26)',
    '3px',
    '2px',
    'rgb(220, 220, 220)',
    'rgb(30, 30, 30)',
  ],
} as const;

async function openInstalledMenu(page: Page, family: Family) {
  const mounted = await page.evaluate(async (family) => {
    const url = performance
      .getEntriesByType('resource')
      .map((entry) => entry.name)
      .find((url) => url.includes('/vendor-primevue-') && url.endsWith('.js'));
    if (!url) return null;
    const module = (await import(url)) as Record<string, { name?: string } | null>;
    const component = Object.values(module).find((value) => value?.name === family);
    if (!component) return null;
    const loader = '/extensions/SugarCubes/comfyui/ui/surface/ComfyRuntimeModuleLoader.js';
    interface VNode {
      appContext: unknown;
      component: { proxy: { show(event: MouseEvent): void } };
    }
    const { loadComfyVueRenderRuntime } = (await import(loader)) as {
      loadComfyVueRenderRuntime(doc: Document): Promise<{
        h(component: object, props: object): VNode;
        render(node: VNode | null, target: HTMLElement): void;
      }>;
    };
    const runtime = await loadComfyVueRenderRuntime(document);
    const target = document.createElement('div'),
      launch = document.createElement('button');
    launch.textContent = 'Open installed compatibility menu';
    launch.style.cssText = 'position:fixed;top:300px;left:350px;z-index:10000';
    document.body.append(launch, target);
    const vnode = runtime.h(component, {
      popup: true,
      model: [
        { label: 'Neighbor native row', command() {} },
        { label: 'Painted native row', command() {} },
        { label: 'Disabled native row', disabled: true },
      ],
    });
    const owner = document.querySelector<HTMLElement & { __vue_app__: { _context: unknown } }>(
      '#vue-app',
    )!;
    vnode.appContext = owner.__vue_app__._context;
    runtime.render(vnode, target);
    launch.onclick = (event) => vnode.component.proxy.show(event);
    return true;
  }, family);
  if (mounted) {
    await page.getByRole('button', { name: 'Open installed compatibility menu' }).click();
    return {
      owner: 'PrimeVue',
      list: page
        .getByText('Painted native row', { exact: true })
        .locator('xpath=ancestor::*[@role="menu" or @role="menubar"][1]'),
    };
  }
  if (family === 'ContextMenu') {
    await page
      .getByText('Compatibility swatch', { exact: true })
      .first()
      .click({ button: 'right' });
  } else if (family === 'TieredMenu') {
    await page.getByTestId('comfy-menu-button').click();
    await page.getByRole('menuitem', { name: 'Edit', exact: true }).focus();
    await page.keyboard.press('ArrowRight');
    await expect(page.getByRole('menuitem', { name: 'Select All', exact: true })).toBeVisible();
  } else {
    await page.getByRole('button', { name: /workflow actions$/i }).click();
  }
  const list = page.locator('[role=menu][data-reka-menu-content]:visible').last();
  await expect(list, 'The installed host opened its native ' + family + ' surface').toBeVisible();
  return { owner: 'Reka', list };
}

async function paint(row: Locator) {
  return row.evaluate(async (row) => {
    await new Promise<void>((resolve) =>
      requestAnimationFrame(() => requestAnimationFrame(() => resolve())),
    );
    const native = row.closest('.p-contextmenu,.p-tieredmenu,.p-menu,[data-reka-menu-content]')!;
    const content =
      row.querySelector('[data-pc-section=itemcontent],[class*="-item-content"]') ?? row;
    const label =
      row.querySelector(
        '[data-pc-section=itemlabel],[class*="-item-label"],span.truncate,span.block',
      ) ?? row;
    await Promise.allSettled(
      content
        .getAnimations()
        .filter((anim) => anim.effect?.getComputedTiming().endTime !== Infinity)
        .map((animation) => animation.finished),
    );
    const root = getComputedStyle(native),
      item = getComputedStyle(content);
    const list = row.closest('[role=menu],[role=menubar]');
    return {
      surface: root.backgroundColor,
      border: root.borderTopColor,
      borderWidth: root.borderTopWidth,
      radius: root.borderTopLeftRadius,
      rowRadius: item.borderTopLeftRadius,
      color: getComputedStyle(label).color,
      fill: item.backgroundColor,
      focused:
        document.activeElement === row ||
        row.hasAttribute('data-highlighted') ||
        row.getAttribute('data-p-focused') === 'true' ||
        (!!row.id && list?.getAttribute('aria-activedescendant') === row.id),
    };
  });
}

async function sample(page: Page, list: Locator, enabled: boolean) {
  await page.evaluate((value) => window.SugarCubes.setSubstituteFrame(value), enabled);
  const rows = list.locator('[role=menuitem]:not([aria-disabled=true]):not([data-disabled])');
  const neighbor = rows.nth(0),
    row = rows.nth(1);
  await expect(
    row,
    'The native menu provides two enabled, independently addressable commands',
  ).toBeVisible();
  await neighbor.hover();
  const rest = await paint(row);
  await row.hover();
  const hover = await paint(row);
  await neighbor.hover();
  await list.focus();
  await page.keyboard.press('Home');
  await page.keyboard.press('ArrowDown');
  const focus = await paint(row);
  return { rest, hover, focus };
}

for (const look of ['fluent', 'photopro', 'gimp'] as const) {
  for (const family of ['ContextMenu', 'TieredMenu', 'Menu'] as const) {
    test(
      look +
        ' installed ' +
        family +
        ' paints native rows on hover and keyboard focus and releases its appearance',
      { tag: '@browser' },
      async ({ loaded: page }, info) => {
        await waitForWorkflowRestore(page);
        await setting(page, 'Comfy.VueNodes.Enabled', true);
        await setting(page, 'SugarCubes.Appearance.VisualStyle', look);
        await page.evaluate(() => window.SugarCubes.setSubstituteFrame(false));
        await loadWorkflow(page);
        const { owner, list } = await openInstalledMenu(page, family);
        const before = await sample(page, list, false);
        const framed = await sample(page, list, true);
        await info.attach('framed-native-menu', {
          contentType: 'image/png',
          body: await list.screenshot(),
        });
        const released = await sample(page, list, false);
        await observeInstalledBehavior(
          info,
          { owner, family, look, before, framed, released },
          { framed, restored: JSON.stringify(before) === JSON.stringify(released) },
        );
        const [surface, border, radius, rowRadius, color, highlight] = looks[look];
        const message =
          'native-menu-rendered-look: ' + look + ' ' + family + ' on installed ' + owner;
        expect
          .soft(framed.rest, message + ' surface, stroke, corners, row and idle text')
          .toMatchObject({
            surface,
            border,
            borderWidth: '1px',
            radius,
            rowRadius,
            color,
            fill: 'rgba(0, 0, 0, 0)',
          });
        expect.soft(framed.hover.fill, message + ' pointer-highlighted row fill').toBe(highlight);
        expect
          .soft(
            framed.focus,
            message + ' keyboard-highlighted row must own focus and paint the same highlight',
          )
          .toMatchObject({ focused: true, fill: highlight });
        expect(
          released,
          message + ' disabling the frame restores all original native paints',
        ).toEqual(before);
      },
    );
  }
}
