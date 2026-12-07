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

import type { Page, TestInfo } from '@playwright/test';
import { expect, test } from '../support/LiveComfy.js';
import {
  importIntoBlank,
  selectOnlyWorkflowNode,
  setting,
  waitForWorkflowRestore,
  command,
} from '../support/NativeWorkflow.js';
import { observeInstalledBehavior } from '../support/InstalledObservation.js';
import { nativeTooltips, nativeTooltipTexts } from '../support/NativeTooltips.js';

interface GraphNode {
  id: string | number;
  title: string;
  collapse(): void;
  flags: { collapsed?: boolean };
  subgraph: { _nodes: { mode: number }[] };
  properties: { sugarcubes_cube: { description: string } };
}
interface Scene {
  graph: { _nodes: GraphNode[]; add(n: GraphNode): void };
  canvas: {
    graph: unknown;
    selectedItems: Set<GraphNode>;
    selectItems(nodes: GraphNode[]): void;
    deselectAll(): void;
    centerOnNode(node: GraphNode): void;
    setDirty(a: boolean, b: boolean): void;
  };
}
async function toolboxScene(page: Page) {
  await waitForWorkflowRestore(page);
  await setting(page, 'Comfy.VueNodes.Enabled', true);
  await importIntoBlank(page, 'use "Artificial-Sweetener/Base-Cubes/Compatibility.cube" as Swatch');
  await page.evaluate(async () => {
    const { app } = await import('/scripts/app.js');
    const h = app as unknown as Scene,
      n = h.graph._nodes[0]!;
    h.canvas.centerOnNode(n);
    h.canvas.selectItems([n]);
  });
  return page.getByTestId('selection-toolbox');
}
async function overlayUnavailable(info: TestInfo, id: string, stage: string, evidence: unknown) {
  await info.attach('measured-host-state', {
    contentType: 'application/json',
    body: JSON.stringify({ unreachedBehaviors: [id], stage, evidence }),
  });
}

test(
  'the native Cube header tooltip follows its current definition and restores the original host text',
  { tag: '@browser' },
  async ({ loaded: page }, info) => {
    const captured = await page.evaluateHandle(async () => {
      const mod = '/extensions/SugarCubes/comfyui/ui/affordance/CubeNodeTooltipAdapter.js';
      const {
        CubeNodeTooltipAdapter,
      }: typeof import('../../../frontend/comfyui/ui/affordance/CubeNodeTooltipAdapter.js') =
        await import(mod);
      const proto = CubeNodeTooltipAdapter.prototype,
        refresh = proto.refresh;
      let mounted: InstanceType<typeof CubeNodeTooltipAdapter> | undefined;
      proto.refresh = function () {
        mounted = this;
        return refresh.call(this);
      };
      return () => {
        proto.refresh = refresh;
        mounted?.dispose();
      };
    });
    await toolboxScene(page);
    const source = await page.evaluate(async () => {
      const { app } = await import('/scripts/app.js');
      const h = app as unknown as Scene,
        n = h.graph._nodes[0]!;
      const original = n.properties.sugarcubes_cube.description;
      n.collapse();
      n.properties.sugarcubes_cube.description = 'Revised native Cube description';
      h.canvas.setDirty(true, true);
      return { id: n.id, original, revised: n.properties.sugarcubes_cube.description };
    });
    const title = page.getByTestId('node-header-' + String(source.id)).getByTestId('node-title');
    try {
      await expect(title, 'The collapsed Cube exposes its real native header').toBeVisible();
    } catch (error) {
      await overlayUnavailable(info, 'S50', 'Collapsed native Cube header was unavailable', source);
      throw error;
    }
    await title.hover();
    const tips = nativeTooltips(page);
    await expect(
      tips.first(),
      'S50: hovering the genuine collapsed Cube title displays its native tooltip',
    ).toBeVisible();
    const leased = await nativeTooltipTexts(page),
      relation = await title.getAttribute('aria-describedby');
    await captured.evaluate((release) => release());
    const released = await nativeTooltipTexts(page);
    await page.mouse.move(5, 5);
    await expect(tips).toHaveCount(0);
    await title.hover();
    await expect(tips.first()).toBeVisible();
    const cold = await nativeTooltipTexts(page);
    const actual = { leased, released, cold };
    await observeInstalledBehavior(info, { source, relation, ...actual }, actual);
    expect(
      actual,
      'S50: the hovered Cube uses the current graph definition and immediately restores the original native text on release',
    ).toEqual({ leased: [source.revised], released: [source.original], cold: [source.original] });
  },
);

test(
  'replacing the native selection toolbar retires its visible tooltip and gives the next button one tooltip',
  { tag: '@browser' },
  async ({ loaded: page }, info) => {
    const toolbox = await toolboxScene(page);
    const trigger = toolbox
      .locator(
        '[data-testid="color-picker-button"],button:has([data-testid="color-picker-current-color"])',
      )
      .first();
    await expect(trigger, 'P32: the active native toolbar has a color picker').toBeVisible();
    const owner = await trigger.elementHandle();
    if (!owner) throw new Error('The native color action detached before it could be hovered');
    const label = await trigger.getAttribute('aria-label');
    await trigger.hover();
    const tips = nativeTooltips(page);
    await expect(tips.first()).toBeVisible();
    const old = await tips.first().elementHandle();
    if (!old) throw new Error('The first native tooltip detached unexpectedly');
    const first = await nativeTooltipTexts(page);
    await selectOnlyWorkflowNode(page, false);
    await expect(trigger).toHaveCount(0);
    await page.mouse.move(15, 15);
    const retired = await page
      .waitForFunction((e) => !e.isConnected, old)
      .then(
        () => true,
        () => false,
      );
    const oldOwnerLeft = await owner.evaluate((e) => !e.isConnected);
    await selectOnlyWorkflowNode(page, true);
    await trigger.hover();
    await expect(tips.first()).toBeVisible();
    const next = await nativeTooltipTexts(page),
      newOwner = await trigger.evaluate((el, previous) => el !== previous, owner);
    const actual = { first, retired, oldOwnerLeft, next, newOwner };
    await observeInstalledBehavior(info, { label, ...actual }, actual);
    expect(
      actual,
      'P32: the old toolbar and its overlay are detached, and the replacement owns exactly one correctly labelled tooltip',
    ).toEqual({
      first: ['No Color'],
      retired: true,
      oldOwnerLeft: true,
      next: ['No Color'],
      newOwner: true,
    });
  },
);

test(
  'the optional Cube eye occupies the native toolbox row and inherits the neighboring button paint',
  { tag: '@browser' },
  async ({ loaded: page }, info) => {
    const box = await toolboxScene(page);
    await expect(box.getByRole('button', { name: /Switch Cube version/ })).toBeVisible();
    await selectOnlyWorkflowNode(page, false);
    await expect(box.getByRole('button', { name: /Switch Cube version/ })).toHaveCount(0);
    await page.evaluate(async () => {
      const { app } = await import('/scripts/app.js');
      const h = app as unknown as Scene,
        n = h.graph._nodes[0]!;
      n.subgraph._nodes[0]!.mode = 4;
      h.canvas.selectItems([n]);
      h.canvas.setDirty(true, true);
    });
    const eye = box.getByRole('button', { name: 'Manage optional nodes' });
    await expect(
      eye,
      'S89: bypassing the real inner image offers the Cube visibility action on the native selection toolbar',
    ).toBeVisible();
    const geometry = await eye.evaluate((b) => {
      const previous = b.previousElementSibling;
      const anchor =
        previous instanceof HTMLButtonElement ? previous : previous?.querySelector('button');
      if (!anchor || !previous)
        throw new Error('The eye has no native button anchor in its toolbar row');
      const css = (e: Element) => {
        const s = getComputedStyle(e);
        return [s.fontSize, s.borderRadius, s.padding, s.backgroundColor, s.color];
      };
      const a = anchor.getBoundingClientRect(),
        v = b.getBoundingClientRect(),
        wrap = previous.getBoundingClientRect();
      return {
        css: css(b),
        anchorCss: css(anchor),
        a: a.toJSON(),
        v: v.toJSON(),
        classMatches: anchor.className === b.className,
        anchorLabel: anchor.getAttribute('aria-label'),
        height: Math.abs(a.height - v.height),
        center: Math.abs(a.top + a.height / 2 - (v.top + v.height / 2)),
        gap: v.left - wrap.right,
      };
    });
    await info.attach('native-visibility-toolbar', {
      body: await box.screenshot(),
      contentType: 'image/png',
    });
    await eye.click();
    const menu = page.getByRole('menu').filter({ visible: true }).last();
    const options = await menu.innerText();
    await selectOnlyWorkflowNode(page, false);
    await eye.waitFor({ state: 'hidden' }).catch(() => {});
    const actual = {
      classMatches: geometry.classMatches,
      paintMatches: JSON.stringify(geometry.css) === JSON.stringify(geometry.anchorCss),
      aligned: geometry.height < 1 && geometry.center < 1,
      adjacent: geometry.gap >= 0 && geometry.gap <= 8,
      imageOption: options.includes('Empty Image'),
      released: !(await eye.isVisible()),
    };
    await observeInstalledBehavior(info, { geometry, options, actual }, actual);
    expect(
      actual,
      'S89: the optional-node button shares the adjacent native styling and baseline, opens its own image choice and releases with selection',
    ).toEqual({
      classMatches: true,
      paintMatches: true,
      aligned: true,
      adjacent: true,
      imageOption: true,
      released: true,
    });
  },
);

test('returning from the displayed Cube restores the original native selection and single-Cube toolbar', async ({
  loaded: page,
}, info) => {
  const box = await toolboxScene(page);
  await command(page, 'SugarCubes.ToggleMasonry');
  const open = page
    .locator('.sugarcubes-workflow-masonry')
    .getByTitle('Open Swatch in graph', { exact: true });
  try {
    await expect(open).toBeVisible();
  } catch (error) {
    await overlayUnavailable(
      info,
      'S79',
      'The installed masonry view did not mount its open-Cube action',
      await page.getByRole('navigation').allTextContents(),
    );
    throw error;
  }
  await page.evaluate(async () => {
    const { app } = await import('/scripts/app.js');
    const h = app as unknown as Scene;
    const ordinary = window.LiteGraph?.createNode('EmptyImage');
    if (!ordinary) throw new Error('The installed graph does not provide its ordinary image node');
    ordinary.title = 'Parent selection witness';
    app.graph.add(ordinary);
    h.canvas.selectItems([h.graph._nodes[0]!]);
  });
  const read = () =>
    page.evaluate(async () => {
      const { app } = await import('/scripts/app.js');
      const h = app as unknown as Scene;
      return {
        root: h.graph === h.canvas.graph,
        selected: [...h.canvas.selectedItems].map((n) => n.id),
        cubeId: h.graph._nodes[0]?.id,
      };
    });
  const before = await read();
  await open.click();
  const nested = await read();
  const back = page
    .getByRole('navigation', { name: 'Workflow editor navigation' })
    .getByTitle('Back to parent graph', { exact: true });
  await back.click();
  await expect.poll(async () => (await read()).root).toBe(true);
  await expect
    .poll(async () => (await read()).selected)
    .toEqual(before.selected)
    .catch(() => {});
  const after = await read();
  // The restored root presentation initially returns to masonry. Its selection drives the native toolbox when graph view resumes.
  await command(page, 'SugarCubes.ToggleMasonry');
  const toolbar = box.getByRole('button', { name: /Switch Cube version/ });
  await toolbar.waitFor({ state: 'visible' }).catch(() => {});
  const actual = {
    original: before.selected,
    enteredChild: !nested.root,
    restored: after.selected,
    toolbar: await toolbar.isVisible(),
  };
  await observeInstalledBehavior(info, { before, nested, after, actual }, actual);
  expect(
    actual,
    'S79: leaving Cube editing restores the exact root selection and its matching version action',
  ).toEqual({
    original: [before.cubeId],
    enteredChild: true,
    restored: [before.cubeId],
    toolbar: true,
  });
});
