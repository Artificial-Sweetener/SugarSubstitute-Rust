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

import { test, expect } from '../support/LiveComfy.js';
import { waitForWorkflowRestore, setting } from '../support/NativeWorkflow.js';
import { mountedNativeCards } from '../support/InstalledVueCard.js';
import { observeInstalledBehavior } from '../support/InstalledObservation.js';
import type { Page } from '@playwright/test';
interface GroupNode {
  id: string | number;
  pos: [number, number];
  title: string;
  subgraph: GroupGraph;
  properties?: { sugarcubes_kind?: string };
}
interface GroupGraph {
  id: string;
  _nodes: GroupNode[];
  add(n: GroupNode): void;
  convertToSubgraph(s: Set<GroupNode>): { node: GroupNode };
}
interface GroupHost {
  graph: GroupGraph;
  canvas: { graph: GroupGraph; setGraph(g: GroupGraph): void; centerOnNode(n: GroupNode): void };
  loadGraphData(d: unknown): Promise<void>;
  extensions: {
    name: string;
    getCanvasMenuItems?(canvas: object): { content: string; callback(): unknown }[];
  }[];
}
async function draftScene(page: Page) {
  await waitForWorkflowRestore(page);
  await setting(page, 'Comfy.VueNodes.Enabled', true);
  const scene = await page.evaluateHandle(async () => {
    const { app } = await import('/scripts/app.js');
    const h = app as unknown as GroupHost;
    await h.loadGraphData({ version: 0.4, nodes: [], links: [], groups: [], extra: {} });
    const create = h.extensions
      .find((e) => e.name === 'SugarCubes.UI')
      ?.getCanvasMenuItems?.(h.canvas)
      .find((i) => i.content === 'Create Empty SugarCube');
    if (!create) throw Error('Missing installed draft creation action');
    await create.callback();
    const draft = h.graph._nodes.find((n) => n.properties?.sugarcubes_kind === 'cube_draft')!;
    const native = (g: GroupGraph, x: number) => {
      const n = window.LiteGraph!.createNode('EmptyImage') as unknown as GroupNode;
      n.pos = [x, 150];
      g.add(n);
      return g.convertToSubgraph(new Set([n])).node;
    };
    h.canvas.setGraph(h.graph);
    const neighbor = native(h.graph, 800),
      nested = native(draft.subgraph, 100);
    draft.pos = [250, 150];
    neighbor.pos = [820, 150];
    h.canvas.centerOnNode(draft);
    return {
      h,
      draft,
      neighbor,
      nested,
      root: (n: GroupNode) =>
        document.querySelector<HTMLElement>('.lg-node[data-node-id="' + n.id + '"]'),
    };
  });
  const ids = await scene.evaluate((s) => ({
    draft: s.draft.id,
    neighbor: s.neighbor.id,
    nested: s.nested.id,
  }));
  const selected = page.locator('.lg-node[data-node-id="' + ids.draft + '"]'),
    adjacent = page.locator('.lg-node[data-node-id="' + ids.neighbor + '"]');
  await expect(selected).toBeAttached();
  await expect(adjacent).toBeAttached();
  const button = selected
    .locator('[data-testid=subgraph-enter-button]')
    .filter({ visible: true })
    .first();
  const enter = async () => {
    if (await button.count()) await button.evaluate((el) => (el as HTMLElement).click());
    await expect
      .poll(() => scene.evaluate((s) => s.h.canvas.graph.id === s.draft.subgraph.id))
      .toBe(true)
      .catch(() => {});
  };
  return { scene, selected, adjacent, button, enter, ids };
}
test('the owning native Cube footer opens its draft and leaves the neighboring native subgraph action intact', async ({
  loaded: page,
}, info) => {
  const { scene, button, adjacent, enter, ids } = await draftScene(page);
  const read = (r: typeof button) =>
    r.evaluateAll((es) =>
      es.map((e) => [e.textContent?.trim(), e.getAttribute('aria-label'), e.getAttribute('title')]),
    );
  const neighbor = adjacent.getByTestId('subgraph-enter-button');
  // The footer is relabelled as it mounts; read it once that has happened or the wait gives up.
  await expect(button.first())
    .toHaveAttribute('aria-label', 'Edit Cube')
    .catch(() => undefined);
  const before = await read(neighbor),
    owner = await read(button);
  await enter();
  const draft = await scene.evaluate((s) => s.h.canvas.graph.id);
  if (draft === (await scene.evaluate((s) => s.draft.subgraph.id)))
    await scene.evaluate((s) => s.h.canvas.setGraph(s.h.graph));
  await expect(adjacent).toBeAttached();
  const after = await read(neighbor);
  if (await neighbor.count()) await neighbor.evaluate((el) => (el as HTMLElement).click());
  await expect
    .poll(() => scene.evaluate((s) => s.h.canvas.graph.id === s.neighbor.subgraph.id))
    .toBe(true)
    .catch(() => {});
  const state = await scene.evaluate((s) => ({
    neighbor: s.neighbor.subgraph.id,
    selected: s.draft.subgraph.id,
    current: s.h.canvas.graph.id,
  }));
  const outcome = {
    owner: owner[0],
    ordinary: before[0]?.[0],
    preserved: JSON.stringify(before) === JSON.stringify(after),
    entered: draft === state.selected,
    neighborEntered: state.current === state.neighbor,
  };
  await observeInstalledBehavior(info, { owner, before, after, ids, state, draft }, outcome);
  expect(
    outcome,
    'Only the draft button becomes Edit Cube; each native footer opens its own graph',
  ).toEqual({
    owner: ['Edit Cube', 'Edit Cube', 'Edit Cube'],
    ordinary: 'Enter subgraph',
    preserved: true,
    entered: true,
    neighborEntered: true,
  });
});
test(
  'the projected native subgraph footer stays hidden while the outer Cube action opens exactly its owner',
  { tag: '@browser' },
  async ({ loaded: page }, info) => {
    const { scene, button, enter, ids } = await draftScene(page);
    const owner = await button.count();
    await enter();
    const opened = await scene.evaluate((s) => s.h.canvas.graph.id === s.draft.subgraph.id);
    if (!opened)
      await scene.evaluate((s) =>
        Reflect.apply(Reflect.get(s.h.canvas, 'openSubgraph'), s.h.canvas, [
          s.draft.subgraph,
          s.draft,
        ]),
      );
    await mountedNativeCards(page, { visibleNodeId: ids.nested });
    const sub = page.locator('[data-compatibility-projection="0"] .lg-node').first();
    await expect(sub)
      .toBeAttached()
      .catch(() => {});
    const subState = await sub.evaluateAll((es) =>
      es.map((e) => {
        const b = [...e.querySelectorAll<HTMLButtonElement>('button')].find(
          (b) => b.textContent?.trim() === 'Enter subgraph',
        );
        // The card's chin, right after its frame, holds the footer action or is that action.
        const chin = b?.closest<HTMLElement>('[data-testid="node-inner-wrapper"] + *');
        return {
          native: !!b,
          hidden:
            !!chin &&
            (chin.hidden || getComputedStyle(chin).display === 'none') &&
            b!.getClientRects().length === 0,
        };
      }),
    );
    const outcome = {
      projected: subState.length,
      native: subState[0]?.native ?? false,
      hidden: subState[0]?.hidden ?? false,
      owner,
      opened,
    };
    await observeInstalledBehavior(info, { ids, subState, owner, opened }, outcome);
    expect(
      outcome,
      'The nested card has its genuine native footer hidden and exactly one visible Cube footer opens the draft',
    ).toEqual({ projected: 1, native: true, hidden: true, owner: 1, opened: true });
  },
);
test(
  'the editable Cube metadata HUD follows the actual native canvas gutter through a viewport resize',
  { tag: '@browser' },
  async ({ loaded: page }, info) => {
    const { scene } = await draftScene(page);
    await scene.evaluate((s) =>
      Reflect.apply(Reflect.get(s.h.canvas, 'openSubgraph'), s.h.canvas, [
        s.draft.subgraph,
        s.draft,
      ]),
    );
    const hud = page.locator('.sugarcubes-cube-editor-metadata');
    const canvas = page.locator('#graph-canvas');
    const samples = [];
    for (const [w, h] of [
      [1440, 900],
      [1000, 700],
    ]) {
      await page.setViewportSize({ width: w!, height: h! });
      await page.evaluate(
        () =>
          new Promise<void>((r) => requestAnimationFrame(() => requestAnimationFrame(() => r()))),
      );
      const c = await canvas.boundingBox();
      const box = await hud
        .first()
        .boundingBox()
        .catch(() => null);
      const limits = await hud.evaluateAll((es) =>
        es.map((e) => ({
          w: parseFloat(getComputedStyle(e).maxWidth),
          h: parseFloat(getComputedStyle(e).maxHeight),
        })),
      );
      samples.push({ c, box, limits });
    }
    const outcome = {
      entered: await scene.evaluate((s) => s.h.canvas.graph.id === s.draft.subgraph.id),
      resized: (samples[0]?.c?.width ?? 0) - (samples[1]?.c?.width ?? 0) > 200,
      samples: samples.map(({ c, box, limits }) => ({
        x: !!c && !!box && Math.abs(box.x - c.x - 16) < 1.1,
        y: !!c && !!box && Math.abs(box.y - c.y - 16) < 1.1,
        width: !!c && Math.abs((limits[0]?.w ?? 0) - c.width + 32) < 2,
        height: !!c && Math.abs((limits[0]?.h ?? 0) - c.height + 32) < 2,
      })),
    };
    await observeInstalledBehavior(info, samples, outcome);
    expect(
      outcome,
      'The real HUD stays 16 pixels from the native graph viewport and reserves that gutter on every edge',
    ).toEqual({
      entered: true,
      resized: true,
      samples: [0, 1].map(() => ({ x: true, y: true, width: true, height: true })),
    });
  },
);
test('a native wrapper color change affects only its Cube scope and releasing that scope clears owned colors', async ({
  loaded: page,
}, info) => {
  const cards = await mountedNativeCards(page);
  const state = await cards.evaluate(async ([a, b]) => {
    const first = a!.root(),
      second = b!.root(),
      wrap = first.querySelector<HTMLElement>('[data-testid="node-inner-wrapper"]')!;
    const url = '/extensions/SugarCubes/comfyui/ui/surface/ComfyVueCubeColorScope.js';
    const {
      ComfyVueCubeColorScope,
    }: typeof import('../../../frontend/comfyui/ui/surface/ComfyVueCubeColorScope.js') =
      await import(url);
    const keys = [
      '--sugarcubes-cube-card-header',
      '--sugarcubes-cube-card-body',
      '--sugarcubes-cube-backdrop',
    ];
    const read = (el: HTMLElement) => keys.map((k) => el.style.getPropertyValue(k).trim());
    const scope = new ComfyVueCubeColorScope(first);
    scope.mount();
    const neighbor = read(second);
    wrap.style.backgroundColor = 'rgb(130, 60, 10)';
    wrap.style.setProperty('--component-node-background', '#506478');
    await a!.settle();
    const active = read(first);
    scope.dispose();
    return {
      wrapper: wrap.dataset.testid,
      active,
      released: read(first),
      neighbor,
      after: read(second),
      native: [
        wrap.style.backgroundColor,
        wrap.style.getPropertyValue('--component-node-background'),
      ],
    };
  });
  const outcome = {
    header: state.active[0],
    body: state.active[1],
    backdrop: state.active[2],
    released: state.released.every((v) => v === ''),
    neighbor: JSON.stringify(state.neighbor) === JSON.stringify(state.after),
    native: state.native,
  };
  await observeInstalledBehavior(info, state, outcome);
  expect(
    outcome,
    'The exact native wrapper colors reach only their Cube. Its enclosing background is 70% brightness and release preserves the native colors',
  ).toEqual({
    header: 'rgb(130, 60, 10)',
    body: '#506478',
    backdrop: 'rgb(56 70 84)',
    released: true,
    neighbor: true,
    native: ['rgb(130, 60, 10)', '#506478'],
  });
});
test(
  'the native projected collapse gesture changes its nested node alone and disables a noncollapsible neighbor',
  { tag: '@browser' },
  async ({ loaded: page }, info) => {
    const cards = await mountedNativeCards(page, { nested: true });
    await cards.evaluate(async (es) => {
      Object.defineProperty(es[1]!.node, 'collapsible', { configurable: true, value: false });
      await es[1]!.remount();
    });
    const owner = page.locator(
        '[data-compatibility-projection="0"] [data-testid=node-collapse-button]',
      ),
      other = page.locator(
        '[data-compatibility-projection="1"] [data-testid=node-collapse-button]',
      );
    const before = await cards.evaluate((es) => es.map((e) => !!e.node.flags.collapsed));
    if (await owner.isVisible()) await owner.evaluate((e) => (e as HTMLElement).click());
    await expect
      .poll(() => cards.evaluate((es) => !!es[0]!.node.flags.collapsed))
      .toBe(true)
      .catch(() => {});
    const after = await cards.evaluate((es) => es.map((e) => !!e.node.flags.collapsed));
    const available = await other.evaluateAll((es) =>
      es.map((e) => ({
        disabled: (e as HTMLButtonElement).disabled,
        visible: e.getClientRects().length > 0,
      })),
    );
    const outcome = {
      before,
      after,
      unavailable: available.length === 1 && (available[0]!.disabled || !available[0]!.visible),
    };
    await observeInstalledBehavior(info, { available, before, after }, outcome);
    expect(
      outcome,
      'The clicked nested node alone collapses; its neighbor cannot be collapsed through the disabled native control',
    ).toEqual({ before: [false, false], after: [true, false], unavailable: true });
  },
);
