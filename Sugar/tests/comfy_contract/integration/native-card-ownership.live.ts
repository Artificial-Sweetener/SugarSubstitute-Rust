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
import {
  command,
  importIntoBlank,
  setting,
  waitForWorkflowRestore,
} from '../support/NativeWorkflow.js';
import { observeInstalledBehavior } from '../support/InstalledObservation.js';
import type { ComfyNode } from '../../../frontend/comfyui/ui/types/graph.js';

interface HostNode extends ComfyNode {
  id: number;
  title: string;
  pos: [number, number];
  widgets: { name: string; value: unknown }[];
}
interface Host {
  graph: { _nodes: HostNode[]; add(n: HostNode): void; serialize(): unknown };
  canvas: { centerOnNode(n: HostNode): void };
  loadGraphData(data: unknown): Promise<void>;
}
async function adjacentCards(page: Page) {
  await waitForWorkflowRestore(page);
  await setting(page, 'Comfy.VueNodes.Enabled', true);
  const ids = await page.evaluate(async () => {
    const { app } = await import('/scripts/app.js');
    const h = app as unknown as Host;
    await h.loadGraphData({
      version: 0.4,
      nodes: [],
      links: [],
      groups: [],
      extra: {},
      last_node_id: 0,
      last_link_id: 0,
    });
    const nodes = ['First dimensions', 'Second dimensions'].map((title, index) => {
      const n = window.LiteGraph!.createNode('EmptyLatentImage') as unknown as HostNode;
      n.title = title;
      n.pos = [300 + index * 310, 230];
      h.graph.add(n);
      return n;
    });
    h.canvas.centerOnNode(nodes[0]!);
    return nodes.map((n) => n.id);
  });
  for (const id of ids)
    await expect(page.locator('.lg-node[data-node-id="' + id + '"]').first()).toBeAttached();
  return ids;
}
test('native application and card tree paths resolve the same installed node instance', async ({
  loaded: page,
}, info) => {
  const ids = await adjacentCards(page);
  const actual = await page.evaluate(async (ids) => {
    const base = '/extensions/SugarCubes/comfyui/ui/';
    const mounts: typeof import('../../../frontend/comfyui/ui/core/ComfyVueMount.js') =
      await import(base + 'core/ComfyVueMount.js');
    const trees: typeof import('../../../frontend/comfyui/ui/surface/ComfyVueTree.js') =
      await import(base + 'surface/ComfyVueTree.js');
    const host = document.getElementById('vue-app')!;
    const nodes = ids.map(
      (id) => document.querySelector<HTMLElement>('.lg-node[data-node-id="' + id + '"]')!,
    );
    const index = new trees.ComfyNodeVNodeIndex();
    const vnodes = nodes.map((n) => index.resolve(n));
    const app = Reflect.get(host, '__vue_app__');
    const rootTree = Reflect.get(host, '_vnode');
    const id = mounts.vueMountById(document) === host && mounts.queryVueMount(document) === host;
    const marker = host.hasAttribute('data-v-app');
    host.removeAttribute('id');
    let alternative = false;
    try {
      alternative =
        mounts.queryVueMounts(document)[0] === host && mounts.queryVueMount(document) === null;
    } finally {
      host.id = 'vue-app';
    }
    const nativePaths = nodes.map((el, i) => {
      const vnode = vnodes[i];
      if (!vnode) return false;
      const previous = Object.getOwnPropertyDescriptor(el, '__vueParentComponent');
      try {
        Object.defineProperty(el, '__vueParentComponent', {
          configurable: true,
          value: vnode.component,
        });
        return (
          trees.findMountedNodeVNode(el) === vnode &&
          mounts.mountedVueParent(el) === vnode.component
        );
      } finally {
        if (previous) Object.defineProperty(el, '__vueParentComponent', previous);
        else Reflect.deleteProperty(el, '__vueParentComponent');
      }
    });
    return {
      id,
      marker,
      alternative,
      application: !!app && app === mounts.mountedVueApplication(host),
      tree: !!rootTree && rootTree === mounts.mountedVueTree(host),
      graphRoots: nodes.map(
        (n, i) => vnodes[i] !== null && trees.resolveVueComponentElement(vnodes[i] ?? null) === n,
      ),
      distinct: !!vnodes[0] && vnodes[0] !== vnodes[1],
      nativePaths,
    };
  }, ids);
  await observeInstalledBehavior(info, { ids, actual }, actual);
  expect(
    actual,
    'S96: root ID and native Vue marker locate the application; both production traversal and the development parent handle identify each exact card component',
  ).toEqual({
    id: true,
    marker: true,
    alternative: true,
    application: true,
    tree: true,
    graphRoots: [true, true],
    distinct: true,
    nativePaths: [true, true],
  });
});
test('a replaced native header adopts exactly one accessory and releases it from the old node', async ({
  loaded: page,
}, info) => {
  const ids = await adjacentCards(page);
  const actual = await page.evaluate(async (ids) => {
    const { app } = await import('/scripts/app.js');
    const h = app as unknown as Host;
    const uri = '/extensions/SugarCubes/comfyui/ui/surface/ComfyVueNodeHeaderAccessoryHost.js';
    const {
      ComfyVueNodeHeaderAccessoryHost,
    }: typeof import('../../../frontend/comfyui/ui/surface/ComfyVueNodeHeaderAccessoryHost.js') =
      await import(uri);
    const roots = () =>
      ids.map((id) => document.querySelector<HTMLElement>('.lg-node[data-node-id="' + id + '"]')!);
    const button = document.createElement('button');
    button.textContent = 'Header witness';
    const host = new ComfyVueNodeHeaderAccessoryHost(button);
    const [first, other] = roots();
    const old = first!.querySelector('.lg-node-header');
    host.reconcile(first!, h.graph._nodes[0]!);
    const before = !!old?.contains(button);
    const data = JSON.parse(JSON.stringify(h.graph.serialize()));
    await h.loadGraphData({ version: 0.4, nodes: [], links: [], groups: [], extra: {} });
    await new Promise(requestAnimationFrame);
    await h.loadGraphData(data);
    for (let f = 0; f < 90 && (!roots()[0] || roots()[0] === first); f++)
      await new Promise(requestAnimationFrame);
    const [next, neighbor] = roots();
    const header = next?.querySelector('.lg-node-header');
    if (next) {
      host.reconcile(next, h.graph._nodes[0]!);
      host.reconcile(next, h.graph._nodes[0]!);
    }
    const result = {
      before,
      replaced: !!header && old !== header,
      attached: !!header?.contains(button),
      count: [...(next?.querySelectorAll('button') ?? [])].filter(
        (b) => b.textContent === 'Header witness',
      ).length,
      oldReleased: !old?.contains(button),
      neighborUntouched: !other?.contains(button) && !neighbor?.contains(button),
    };
    host.dispose();
    return { ...result, disposed: !button.isConnected };
  }, ids);
  await observeInstalledBehavior(info, { ids, actual }, actual);
  expect(
    actual,
    'P1: the accessory moves once to the replacement native header, leaves the neighboring header alone and detaches on release',
  ).toEqual({
    before: true,
    replaced: true,
    attached: true,
    count: 1,
    oldReleased: true,
    neighborUntouched: true,
    disposed: true,
  });
});
test('a field action on the second native width edits only that card and preserves its adjacent height', async ({
  loaded: page,
}, info) => {
  const ids = await adjacentCards(page);
  const result = await page.evaluate(async (ids) => {
    const { app } = await import('/scripts/app.js');
    const h = app as unknown as Host;
    const base = '/extensions/SugarCubes/comfyui/ui/surface/';
    const {
      NativeFieldActionMount,
    }: typeof import('../../../frontend/comfyui/ui/surface/NativeFieldActionMount.js') =
      await import(base + 'NativeFieldActionMount.js');
    const {
      nativeNodeFieldRows,
    }: typeof import('../../../frontend/comfyui/ui/surface/NativeNodeFieldRows.js') = await import(
      base + 'NativeNodeFieldRows.js'
    );
    const roots = ids.map(
      (id) => document.querySelector<HTMLElement>('.lg-node[data-node-id="' + id + '"]')!,
    );
    const edits = h.graph._nodes.map((n, i) => {
      const w = n.widgets.find((w) => w.name === 'width')!;
      const m = new NativeFieldActionMount(roots[i]!, 'Apply width ' + i, () => {
        w.value = 768;
      });
      m.update('width', false);
      return m;
    });
    const values = () =>
      h.graph._nodes.map((n) =>
        ['width', 'height'].map((key) => n.widgets.find((w) => w.name === key)?.value),
      );
    const before = values(),
      buttons = roots.map((root, i) =>
        [...root.querySelectorAll<HTMLElement>('[data-sc-field-action] > *')].find(
          (b) => b.textContent === 'Apply width ' + i,
        ),
      );
    const exact = roots.map(
      (root, i) => !!buttons[i] && !!nativeNodeFieldRows(root).get('width')?.contains(buttons[i]!),
    );
    buttons[1]?.click();
    const after = values();
    edits.forEach((m) => m.dispose());
    return { before, after, exact, released: buttons.every((b) => !b?.isConnected) };
  }, ids);
  const actual = {
    exact: result.exact,
    firstUnchanged: JSON.stringify(result.before[0]) === JSON.stringify(result.after[0]),
    secondWidth: result.after[1]?.[0],
    secondHeightUnchanged: result.after[1]?.[1] === result.before[1]?.[1],
    released: result.released,
  };
  await observeInstalledBehavior(info, result, actual);
  expect(
    actual,
    'S139: both actions belong to the width value row; activating the second changes only that width to 768',
  ).toEqual({
    exact: [true, true],
    firstUnchanged: true,
    secondWidth: 768,
    secondHeightUnchanged: true,
    released: true,
  });
});
test(
  'renaming a styled native card reports its resting title and its active native text editor',
  { tag: '@browser' },
  async ({ loaded: page }, info) => {
    const ids = await adjacentCards(page);
    const card = page.locator('.lg-node[data-node-id="' + ids[0] + '"]').first();
    const title = card.getByTestId('node-title');
    const read = () =>
      card.evaluate(async (root) => {
        const { app } = await import('/scripts/app.js');
        const url = '/extensions/SugarCubes/comfyui/ui/surface/appearance/NativeCardAdapter.js';
        const {
          NativeCardAdapter,
        }: typeof import('../../../frontend/comfyui/ui/surface/appearance/NativeCardAdapter.js') =
          await import(url);
        if (!(root instanceof HTMLElement)) throw new Error('The native graph card must be HTML');
        const adapter = new NativeCardAdapter(app);
        adapter.beginBatch([root]);
        try {
          const card = adapter.annotate(root);
          const span = root.querySelector(
            '[data-testid="node-title"] :is(.editable-text > span, span.editable-text)',
          );
          return {
            text: span?.textContent ?? null,
            identified: !!span && card.labelElements.some((el) => el === span),
            editor:
              root.querySelector<HTMLInputElement>('[data-testid="node-title"] input')?.value ??
              null,
          };
        } finally {
          adapter.endBatch();
        }
      });
    const before = await read();
    await title.dblclick();
    const field = title.locator('input');
    await expect(field)
      .toBeVisible()
      .catch(() => {});
    const editing = await read();
    if (await field.isVisible()) {
      await field.fill('Native title revised');
      await field.press('Enter');
    }
    const after = await read();
    const other = await page
      .locator('.lg-node[data-node-id="' + ids[1] + '"]')
      .first()
      .getByTestId('node-title')
      .textContent();
    const actual = { before, editing, after, other: other?.trim() };
    await observeInstalledBehavior(info, { ids, ...actual }, actual);
    expect(
      actual,
      'S158: the native resting title is identified before and after editing, the input retains the original text, and the neighboring title is unchanged',
    ).toEqual({
      before: { text: 'First dimensions', identified: true, editor: null },
      editing: { text: null, identified: false, editor: 'First dimensions' },
      after: { text: 'Native title revised', identified: true, editor: null },
      other: 'Second dimensions',
    });
  },
);

test('removing a Cube from the masonry wall builds none of its cards again', async ({
  loaded: page,
}, info) => {
  await waitForWorkflowRestore(page);
  await setting(page, 'Comfy.VueNodes.Enabled', true);
  const cube = 'use "Artificial-Sweetener/Base-Cubes/Compatibility.cube" as ';
  await importIntoBlank(page, `${cube}Kept\n${cube}Removed`);
  await command(page, 'SugarCubes.ToggleMasonry');
  const cards = page.locator('.sugarcubes-workflow-masonry .sugarcubes-workflow-masonry__card');
  await expect(cards, 'S202: the wall shows the card of both Cubes').toHaveCount(2);
  const errors: string[] = [];
  page.on('pageerror', (error) => errors.push(error.message));
  const removed = cards.last();
  await expect(removed.locator('input').first(), 'S202: the card is built').toBeVisible();
  const card = await removed.evaluateHandle((card) => {
    let added = 0;
    const watch = new MutationObserver((records) => {
      for (const record of records)
        for (const node of record.addedNodes)
          if (node instanceof Element && node.querySelector('input')) added += 1;
    });
    watch.observe(card, { childList: true, subtree: true });
    return {
      mounted: () => {
        watch.disconnect();
        return added;
      },
    };
  });
  await page.locator('.sc-cube-stack-row').last().click({ button: 'right' });
  await page.getByRole('menuitem', { name: 'Remove', exact: true }).click();
  await expect(cards, 'S202: the wall keeps the card of the other Cube').toHaveCount(1);
  const mounted = await card.evaluate((c) => c.mounted());
  await card.dispose();
  await info.attach('measured-host-state', {
    contentType: 'application/json',
    body: JSON.stringify({ mounted, errors }),
  });
  expect(errors, 'S202: nothing asks ComfyUI about a node it no longer has').toEqual([]);
  expect(mounted, 'S202: no control is built for the removed Cube').toBe(0);
});
