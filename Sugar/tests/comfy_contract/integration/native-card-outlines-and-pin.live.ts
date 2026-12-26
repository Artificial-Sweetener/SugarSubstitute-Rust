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
  waitForWorkflowRestore,
  command,
  setting,
  loadWorkflow,
} from '../support/NativeWorkflow.js';
import { observeInstalledBehavior } from '../support/InstalledObservation.js';
import type { ComfyNode } from '../../../frontend/comfyui/ui/types/graph.js';
interface N extends ComfyNode {
  id: string | number;
  pos: [number, number];
  size: [number, number];
}
interface Host {
  graph: { _nodes: N[]; clear(): void; add(n: N): void };
  canvas: {
    canvas: HTMLCanvasElement;
    ds: { scale: number; offset: number[]; convertOffsetToCanvas(p: number[]): number[] };
    selectItems(ns: N[]): void;
    draw(a: boolean, b: boolean): void;
  };
  queuePrompt(f: number, b: number): Promise<void>;
}
async function outline(page: Page, id: string, masonry: boolean) {
  const card = page
    .locator(
      masonry
        ? '[data-masonry-card="root:' + id + '"] .lg-node'
        : '.lg-node[data-node-id="' + id + '"]',
    )
    .first();
  if (
    !(await card.waitFor({ state: 'attached' }).then(
      () => true,
      () => false,
    ))
  )
    return { present: false, strokes: [], classes: '' };
  return card.evaluate((root) => {
    const elements = [root, ...root.children];
    const strokes = elements.flatMap((el) => {
      const css = getComputedStyle(el);
      const state =
        el.getAttribute('data-testid') === 'node-state-outline-overlay' ||
        // Named for node tokens before Comfy 1.58, for the foreground and primary tokens after.
        /outline-node|border-node-stroke-executing|border-node-component-outline|(outline|border)-(foreground|primary)/.test(
          el.className,
        );
      if (!state) return [];
      const paint = (color: string, width: string, style: string) =>
        Number.parseFloat(width) > 0 &&
        style !== 'none' &&
        color !== 'transparent' &&
        !/^rgba\(.*?,\s*0\)$/.test(color) &&
        el.getClientRects().length > 0;
      return [
        {
          class: el.className,
          kind: 'border',
          color: css.borderTopColor,
          visible: el !== root && paint(css.borderTopColor, css.borderTopWidth, css.borderTopStyle),
        },
        {
          class: el.className,
          kind: 'outline',
          color: css.outlineColor,
          visible: paint(css.outlineColor, css.outlineWidth, css.outlineStyle),
        },
      ];
    });
    return { present: true, strokes, classes: elements.map((el) => el.className).join(' ') };
  });
}
test(
  'selected native nodes show their outline on graph return and suppress it in masonry',
  { tag: '@browser' },
  async ({ loaded: page }, info) => {
    await waitForWorkflowRestore(page);
    const id = await page.evaluate(async () => {
      const { app } = await import('/scripts/app.js'),
        h = app as unknown as Host;
      h.graph.clear();
      const n = window.LiteGraph!.createNode('EmptyImage') as N;
      h.graph.add(n);
      h.canvas.selectItems([n]);
      return String(n.id);
    });
    const before = await outline(page, id, false);
    await command(page, 'SugarCubes.ToggleMasonry');
    await page.evaluate(() => window.dispatchEvent(new Event('compatibility-selected-card-paint')));
    const during = await outline(page, id, true);
    await command(page, 'SugarCubes.ToggleMasonry');
    const after = await outline(page, id, false);
    const colors = (s: typeof before) => s.strokes.filter((v) => v.visible).map((v) => v.color);
    const got = {
      graph: colors(before).length > 0,
      card: during.present,
      hidden: colors(during).length === 0,
      restored:
        colors(before).length > 0 &&
        JSON.stringify(colors(before)) === JSON.stringify(colors(after)),
    };
    await observeInstalledBehavior(info, { id, before, during, after }, got);
    expect(got).toEqual({ graph: true, card: true, hidden: true, restored: true });
  },
);
test(
  'a running native node keeps its execution stroke in masonry while the same job is observed',
  { tag: '@browser' },
  async ({ loaded: page, request }, info) => {
    await waitForWorkflowRestore(page);
    const gate = await request.post('/api/sugar-test-host/queue-gates');
    await expect(gate).toBeOK();
    const { token } = (await gate.json()) as { token: string };
    try {
      const id = await page.evaluate(async (token) => {
        const { app } = await import('/scripts/app.js'),
          h = app as unknown as Host;
        h.graph.clear();
        const n = window.LiteGraph!.createNode('SugarCompatibilityQueueHold') as N;
        for (const w of n.widgets ?? []) {
          if (w.name === 'token') w.value = token;
          if (w.name === 'behavior') w.value = 'previews';
        }
        h.graph.add(n);
        await h.queuePrompt(0, 1);
        return String(n.id);
      }, token);
      const running = async () => {
        const q = (await (await request.get('/api/queue')).json()) as {
          queue_running: [number, string][];
        };
        return q.queue_running.map((x) => x[1]);
      };
      await expect.poll(running).not.toEqual([]);
      const jobs = await running();
      const waitForStroke = () =>
        page
          .waitForFunction(
            () =>
              [...document.querySelectorAll('.lg-node, .lg-node > *')].some((el) =>
                /executing|(outline|border)-primary/.test(String(el.className)),
              ),
            {},
          )
          .catch(() => {});
      await waitForStroke();
      const before = await outline(page, id, false);
      await command(page, 'SugarCubes.ToggleMasonry');
      await page.evaluate(() =>
        window.dispatchEvent(new Event('compatibility-executing-card-paint')),
      );
      const during = await outline(page, id, true),
        held = await running();
      const color = (s: typeof before) =>
        s.strokes.find(
          (x) => x.visible && /executing|execution|(outline|border)-primary/.test(x.class),
        )?.color ?? null;
      const got = {
        running: jobs.some((j) => held.includes(j)),
        native: color(before),
        masonry: color(during),
        card: during.present,
      };
      await observeInstalledBehavior(info, { id, jobs, held, before, during }, got);
      expect(got.running).toBe(true);
      expect(got.card).toBe(true);
      expect(got.native).toBeTruthy();
      expect(got.masonry).toBe(got.native);
    } finally {
      await request.delete('/api/sugar-test-host/queue-gates/' + token);
    }
  },
);
test(
  'the Overrides pin follows both the native header and the canvas title through pan and zoom',
  { tag: '@browser' },
  async ({ loaded: page }, info) => {
    await waitForWorkflowRestore(page);
    await setting(page, 'SugarCubes.Appearance.PluginMode', false);
    await loadWorkflow(page);
    await setting(page, 'SugarCubes.Appearance.PluginMode', true);
    const bar = page.locator('.sc-overrides-toolbar[data-sc-overrides-graph]');
    await bar.waitFor({ state: 'attached' });
    const seen = await bar.evaluate(async (root) => {
      const uri =
        '/extensions/SugarCubes/comfyui/ui/relations/infrastructure/NativeOverridePinPlacement.js';
      const {
        placeNativeOverridePin,
      }: typeof import('../../../frontend/comfyui/ui/relations/infrastructure/NativeOverridePinPlacement.js') =
        await import(uri);
      const { app } = await import('/scripts/app.js'),
        h = app as unknown as Host,
        node = h.graph._nodes.find((n) => n.type === 'SugarCubes/GlobalOverrides')!,
        pin = root.querySelector<HTMLElement>('.sc-overrides-menu')!,
        shell = root.closest<HTMLElement>('.lg-node'),
        header = shell?.querySelector<HTMLElement>('.lg-node-header');
      // Under reduced motion Comfy gives every element a near-instant transition, and an engine
      // may still report the value it started from until that transition has ended. Reading a
      // style starts the transition the new placement asks for; it is ended at once, without
      // yielding to the product's own placement.
      const run = () => {
        placeNativeOverridePin(
          root as HTMLElement,
          node,
          h as unknown as Parameters<typeof placeNativeOverridePin>[2],
          window.LiteGraph,
        );
        void getComputedStyle(pin).top;
        for (const animation of pin.getAnimations()) animation.finish();
      };
      const rect = (e: Element) => e.getBoundingClientRect();
      const read = (center: number, right: number) => {
        const b = rect(root),
          r = rect(pin),
          s = b.width / (root as HTMLElement).offsetWidth;
        return {
          header: [center, right],
          pin: [r.y + r.height / 2, r.right],
          centerError: Math.abs(r.y + r.height / 2 - center),
          rightError: Math.abs(r.right - (right - 10 * s)),
          scale: s,
        };
      };
      window.dispatchEvent(new CustomEvent('compatibility-overrides-pin', { detail: pin }));
      run();
      const direct = header
        ? read(rect(header).y + rect(header).height / 2, rect(header).right)
        : null;
      const area = document.createElement('div');
      area.className = 'sc-overrides-graph-content';
      Object.assign(area.style, { position: 'fixed', top: '130px', left: '85px', width: '360px' });
      document.body.append(area);
      const owner = root.parentElement!,
        sibling = root.nextSibling;
      area.append(root);
      const fallback = [];
      try {
        for (const [scale, x, y] of [
          [0.9, 24, 32],
          [1.25, -18, 54],
        ]) {
          h.canvas.ds.scale = scale!;
          h.canvas.ds.offset = [x!, y!];
          h.canvas.draw(true, true);
          run();
          const xy = h.canvas.ds.convertOffsetToCanvas([
              node.pos[0] + node.size[0],
              node.pos[1] - Number(Reflect.get(window.LiteGraph!, 'NODE_TITLE_HEIGHT') ?? 30) / 2,
            ]),
            bounds = rect(h.canvas.canvas);
          fallback.push(read(bounds.y + xy[1]!, bounds.x + xy[0]!));
        }
      } finally {
        owner.insertBefore(root, sibling);
        area.remove();
      }
      return { direct, fallback };
    });
    const aligned = (s: typeof seen.direct) => !!s && s.centerError <= 2 && s.rightError <= 2;
    const got = { native: aligned(seen.direct), canvas: seen.fallback.map(aligned) };
    await observeInstalledBehavior(info, seen, got);
    expect(got).toEqual({ native: true, canvas: [true, true] });
  },
);
