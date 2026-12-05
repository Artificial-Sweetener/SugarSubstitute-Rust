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
import { observeInstalledBehavior } from '../support/InstalledObservation.js';
import type { Page } from '@playwright/test';
interface GridNode {
  id: number;
  pos: [number, number];
  boundingRect: ArrayLike<number>;
}
interface GridCanvas {
  background_image: string;
  clear_background_color: string;
  _pattern: CanvasPattern | null;
  canvas: HTMLCanvasElement;
  ds: { scale: number; offset: number[] };
  draw(a: boolean, b: boolean): void;
}
async function desktopGrid(page: Page) {
  await waitForWorkflowRestore(page);
  await setting(page, 'Comfy.VueNodes.Enabled', true);
  const model = await page.evaluateHandle(async () => {
    const { app } = await import('/scripts/app.js');
    const h = app as unknown as {
      graph: { add(n: GridNode): void };
      canvas: GridCanvas;
      loadGraphData(d: unknown): Promise<void>;
      ui: { settings: { setSettingValue(k: string, v: number): Promise<unknown> } };
    };
    await h.loadGraphData({ version: 0.4, nodes: [], links: [], groups: [], extra: {} });
    const c = h.canvas;
    const nodes = [0, 1].map((i) => {
      const n = window.LiteGraph!.createNode('EmptyImage') as unknown as GridNode;
      n.pos = [190 + 120 * i, 190 + 80 * i];
      h.graph.add(n);
      return n;
    });
    const tile = document.createElement('canvas');
    tile.width = tile.height = 16;
    const ct = tile.getContext('2d')!;
    ct.fillStyle = '#224466';
    ct.fillRect(0, 0, 16, 16);
    ct.fillStyle = '#aaccee';
    ct.fillRect(0, 0, 4, 16);
    const authored = tile.toDataURL();
    const b = '/extensions/SugarCubes/comfyui/ui/surface/frame/DesktopGraphBackdrop.js';
    const {
      DesktopGraphBackdrop,
    }: typeof import('../../../frontend/comfyui/ui/surface/frame/DesktopGraphBackdrop.js') =
      await import(b);
    const base = DesktopGraphBackdrop.prototype,
      attach = base.attach;
    let owner: InstanceType<typeof DesktopGraphBackdrop> | null = null;
    base.attach = function (app, dark) {
      owner = this;
      return attach.call(this, app, dark);
    };
    c.background_image = authored;
    c.clear_background_color = '#13283b';
    c.draw(true, true);
    const prior = c._pattern;
    window.SugarCubes.configureDesktopFrame({
      schemaVersion: 1,
      captionWidth: 138,
      titlebarHeight: 34,
      darkTheme: true,
    });
    c.background_image = authored;
    c.clear_background_color = '#13283b';
    const next = () => new Promise<void>((r) => requestAnimationFrame(() => r()));
    const draw = async () => {
      await next();
      await next();
      c.draw(true, true);
    };
    const sample = (ctx: CanvasRenderingContext2D, x: number, y: number) => {
      const p = ctx.getTransform().transformPoint({ x, y });
      const data = ctx.getImageData(Math.round(p.x), Math.round(p.y), 16, 1).data;
      return Array.from({ length: 16 }, (_, i) => data[4 * i + 3]!);
    };
    const pass = async (value: number, pan: number) => {
      await h.ui.settings.setSettingValue('Comfy.Node.Opacity', value);
      c.ds.scale = 1;
      c.ds.offset[0] = pan;
      c.ds.offset[1] = 0;
      await draw();
      const proto = CanvasRenderingContext2D.prototype,
        fill = proto.fill;
      const samples: { before: number[][]; after: number[][] }[] = [];
      const points = [
        [225, 235],
        [135, 235],
      ];
      const read = (ctx: CanvasRenderingContext2D) => points.map(([x, y]) => sample(ctx, x!, y!));
      proto.fill = function (...args: unknown[]) {
        if (this.canvas === c.canvas && this.globalCompositeOperation === 'destination-out') {
          const before = read(this);
          Reflect.apply(fill, this, args);
          samples.push({ before, after: read(this) });
        } else Reflect.apply(fill, this, args);
      };
      try {
        c.draw(true, true);
      } finally {
        proto.fill = fill;
      }
      const cards = nodes.map((n) =>
        document.querySelector<HTMLElement>('.lg-node[data-node-id="' + n.id + '"]'),
      );
      const masks = cards.map((el) =>
        el
          ? {
              mask: getComputedStyle(el).maskImage,
              clip: getComputedStyle(el).maskClip,
              ports: [
                ...el.querySelectorAll<HTMLElement>('[data-testid="slot-connection-dot"]'),
              ].filter((dot) => {
                const b = dot.getBoundingClientRect();
                return (
                  b.width > 0 &&
                  b.height > 0 &&
                  document
                    .elementsFromPoint(b.x + b.width / 2, b.y + b.height / 2)
                    .some((e) => e === dot || dot.contains(e))
                );
              }).length,
            }
          : null,
      );
      return {
        samples,
        masks,
        pan: c.ds.offset[0],
        bounds: nodes.map((n) => Array.from(n.boundingRect)),
      };
    };
    return {
      ready: () => !!c.background_image && c.background_image !== authored,
      owner: () => !!owner,
      pass,
      grid: async () => {
        await draw();
        const active = c.background_image;
        const before = {
          clear: c.clear_background_color,
          replaced: active !== authored,
          invalidated: c._pattern !== prior,
        };
        let pixels: number[][] = [];
        if (active) {
          const img = new Image();
          img.src = active;
          await img.decode();
          ct.clearRect(0, 0, 16, 16);
          ct.drawImage(img, 0, 0);
          pixels = [1, 10].map((x) => Array.from(ct.getImageData(x, 8, 1, 1).data));
        }
        owner?.detach();
        const restored = {
          clear: c.clear_background_color,
          file: c.background_image === authored,
          cache: c._pattern === null || c._pattern !== prior,
        };
        return { before, pixels, restored };
      },
      release: () => {
        base.attach = attach;
      },
    };
  });
  await expect
    .poll(() => model.evaluate((m) => m.ready()))
    .toBe(true)
    .catch(() => {});
  return model;
}
test(
  'desktop configuration presents the authored grid tile as translucent ink and returns the original native palette',
  { tag: '@browser' },
  async ({ loaded: page }, info) => {
    const model = await desktopGrid(page);
    const state = await model.evaluate((m) => m.grid());
    await model.evaluate((m) => m.release());
    await observeInstalledBehavior(info, state, state);
    expect(
      state,
      'Native dark grid uses white ink at 12% peak alpha, a transparent field and the original palette on release',
    ).toEqual({
      before: { clear: 'transparent', replaced: true, invalidated: true },
      pixels: [
        [255, 255, 255, 31],
        [0, 0, 0, 0],
      ],
      restored: { clear: '#13283b', file: true, cache: true },
    });
  },
);
test(
  'the front canvas removes only the grid pixels under a native node at the chosen opacity after panning',
  { tag: '@browser' },
  async ({ loaded: page }, info) => {
    const m = await desktopGrid(page);
    const states = [];
    for (const [strength, pan] of [
      [0.5, 70],
      [1, 110],
    ] as const)
      states.push(await m.evaluate((m, [s, p]) => m.pass(s!, p!), [strength, pan]));
    const outcome = states.map((s, i) => {
      const pass = s.samples.find((r) => r.before[0]!.some((a) => a > 0));
      const factor = i === 0 ? 0.5 : 0;
      return {
        pan: s.pan,
        drawn: !!pass,
        under:
          !!pass && pass.after[0]!.every((a, k) => Math.abs(a - pass.before[0]![k]! * factor) <= 1),
        outside:
          !!pass &&
          pass.before[1]!.some((a) => a > 0) &&
          pass.after[1]!.every((a, k) => a === pass.before[1]![k]),
      };
    });
    await observeInstalledBehavior(info, states, outcome);
    expect(
      outcome,
      'The panned canvas halves and then fully erases under-node grid ink while adjacent ink stays unchanged',
    ).toEqual([70, 110].map((pan) => ({ pan, drawn: true, under: true, outside: true })));
  },
);
test(
  'overlapping native cards mask only the covered surface and retain exposed sockets as native opacity changes',
  { tag: '@browser' },
  async ({ loaded: page }, info) => {
    const m = await desktopGrid(page);
    const states = [];
    for (const value of [0, 0.5, 1]) states.push(await m.evaluate((m, v) => m.pass(v, 80), value));
    const outcome = states.map((s, i) => {
      const masked = s.masks.filter((x) => x && x.mask !== 'none');
      const data = decodeURIComponent(masked[0]?.mask ?? '');
      return {
        cards: s.masks.filter(Boolean).length,
        onlyRear: i === 0 ? masked.length === 0 : masked.length === 1 && masked[0] === s.masks[0],
        covers: i === 0 || data.includes("fill-opacity='" + (i === 1 ? '0.5' : '1') + "'"),
        ports: s.masks.every((x) => x && x.ports > 0) && (i === 0 || masked[0]?.clip === 'no-clip'),
      };
    });
    await observeInstalledBehavior(info, states, outcome);
    expect(
      outcome,
      'The rear native surface alone gets the overlapping-card mask at each opacity and exposed native sockets remain unclipped',
    ).toEqual([0, 1, 2].map(() => ({ cards: 2, onlyRear: true, covers: true, ports: true })));
  },
);
