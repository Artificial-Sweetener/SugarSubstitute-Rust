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
import type { ComfyCanvas } from '../../../frontend/comfyui/ui/types/graph.js';

test.use({ deviceScaleFactor: 2 });
type Mode = 'route' | 'dpi' | 'paint';
interface Node {
  id: number;
  pos: number[];
  connect(slot: number, target: Node, input: number): { id: number };
}
interface Canvas extends ComfyCanvas {
  canvas: HTMLCanvasElement;
  bgcanvas: HTMLCanvasElement;
  links_render_mode: number;
  ds: { scale: number; offset: number[] };
  draw(front: boolean, back: boolean): void;
  linkRenderer: { pathRenderer: Record<string, unknown> };
}
async function travel(page: Page, mode: Mode) {
  await waitForWorkflowRestore(page);
  const setup = await page.evaluateHandle(async () => {
    const { app } = await import('/scripts/app.js');
    const h = app as unknown as { graph: { clear(): void; add(node: Node): void }; canvas: Canvas };
    const lite = Reflect.get(window, 'LiteGraph') as unknown as { createNode(type: string): Node };
    h.graph.clear();
    const node = (type: string, x: number, y: number) => {
      const n = lite.createNode(type);
      n.pos = [x, y];
      h.graph.add(n);
      return n;
    };
    const pair = (from: Node, to: Node) => ({
      id: String(from.connect(0, to, 0).id),
      from: from.id,
      to: to.id,
    });
    const pairs = [
      pair(node('EmptyImage', 40, 100), node('PreviewImage', 440, 150)),
      pair(node('EmptyLatentImage', 45, 320), node('LatentUpscale', 460, 370)),
    ];
    const canvas = h.canvas;
    canvas.ds.scale = 0.9;
    canvas.ds.offset = [20, 30];
    canvas.draw(true, true);
    return { canvas, pairs };
  });
  await page.locator('.lg-node').first().waitFor();
  await page.evaluate(
    () =>
      new Promise<void>((resolve) =>
        requestAnimationFrame(() => requestAnimationFrame(() => resolve())),
      ),
  );
  return setup.evaluate(async ({ canvas, pairs }, mode) => {
    const adapter = '/extensions/SugarCubes/comfyui/ui/surface/masonry/ComfyMasonryLinkAdapter.js',
      motionUri = '/extensions/SugarCubes/comfyui/ui/surface/masonry/WorkflowMasonryLinkMotion.js';
    const {
      captureMasonryLinkPaths,
    }: typeof import('../../../frontend/comfyui/ui/surface/masonry/ComfyMasonryLinkAdapter.js') =
      await import(adapter);
    const {
      WorkflowMasonryLinkMotion,
    }: typeof import('../../../frontend/comfyui/ui/surface/masonry/WorkflowMasonryLinkMotion.js') =
      await import(motionUri);
    const container = canvas.canvas.parentElement!,
      renderer = canvas.linkRenderer?.pathRenderer;
    const layer = [...container.children].find((el) => el.querySelector('.lg-node'));
    window.dispatchEvent(
      new CustomEvent('compatibility-native-wire-travel', { detail: { mode, canvas, layer } }),
    );
    const names = ['drawLink', 'drawLinkPath'];
    const descriptor = (k: string) => ({
      own: Object.getOwnPropertyDescriptor(renderer ?? {}, k),
      method: renderer?.[k],
    });
    let interruption = null;
    if (mode === 'route' && renderer) {
      const before = names.map(descriptor);
      const errors = [new Error('Interrupted native draw'), new Error('Interrupted recovery')];
      const own = Object.getOwnPropertyDescriptor(canvas, 'draw');
      const calls: boolean[] = [];
      let preserved = false;
      try {
        Object.defineProperty(canvas, 'draw', {
          configurable: true,
          value: function (this: unknown) {
            calls.push(this === canvas);
            throw errors[calls.length - 1];
          },
        });
        try {
          captureMasonryLinkPaths(canvas, container);
        } catch (error) {
          preserved =
            error instanceof AggregateError &&
            error.errors.length === 2 &&
            error.errors.every((item, i) => item === errors[i]);
        }
        interruption = {
          calls,
          preserved,
          restored: names.map(
            (key, i) =>
              before[i]?.method === renderer[key] &&
              before[i]?.own?.value === descriptor(key).own?.value,
          ),
        };
      } finally {
        if (own) Object.defineProperty(canvas, 'draw', own);
        else Reflect.deleteProperty(canvas, 'draw');
      }
    }
    const rows = [];
    for (const style of mode === 'route' ? [0, 1, 2] : [2]) {
      canvas.links_render_mode = style;
      canvas.draw(true, true);
      const before = names.map(descriptor);
      const snap = captureMasonryLinkPaths(canvas, container);
      // Isolate native layer placement when an earlier renderer change prevents capture.
      // Both endpoints come from the installed cards in this container.
      const origin = container.getBoundingClientRect();
      const segment = (node: number, dir: string) => {
        const rect = container
          .querySelector('[data-slot-key="' + node + '-' + dir + '-0"]')
          ?.getBoundingClientRect();
        return rect
          ? [rect.x + rect.width / 2 - origin.x, rect.y + rect.height / 2 - origin.y].join(' ')
          : null;
      };
      const measured = pairs.flatMap((pair) => {
        const start = segment(pair.from, 'out'),
          end = segment(pair.to, 'in');
        return start && end
          ? [
              {
                link: pair.id,
                path: 'M' + start + ' L' + end,
                transform: 'matrix(1 0 0 1 0 0)',
                color: '#ffffff',
                width: 2,
                opacity: 1,
                lineCap: 'butt' as const,
              },
            ]
          : [];
      });
      const source =
        snap ?? (mode === 'paint' && measured.length ? { strokes: measured, restore() {} } : null);
      const motion = source ? new WorkflowMasonryLinkMotion(container, source) : null;
      const svg = container.querySelector<SVGSVGElement>('.sugarcubes-masonry-link-motion');
      const children = [...container.children],
        front = children.indexOf(canvas.canvas),
        overlay = svg ? children.indexOf(svg) : -1,
        nodeLayer = layer ? children.indexOf(layer) : -1;
      const routeStates = pairs.map((pair) => {
        const strokes = snap?.strokes.filter((s) => s.link === pair.id) ?? [];
        const stroke = strokes.at(-1),
          index = stroke ? snap!.strokes.indexOf(stroke) : -1;
        const path = svg?.querySelectorAll('path')[index];
        const ends = [
          ['out', pair.from],
          ['in', pair.to],
        ].map(([direction, id], i) => {
          const socket = container.querySelector<HTMLElement>(
            '[data-slot-key="' + id + '-' + direction + '-0"]',
          );
          const rect = socket?.getBoundingClientRect(),
            matrix = path?.getScreenCTM();
          const point =
            path && matrix
              ? path.getPointAtLength(i ? path.getTotalLength() : 0).matrixTransform(matrix)
              : null;
          const dot = rect ? [rect.x + rect.width / 2, rect.y + rect.height / 2] : null;
          return {
            socket: dot,
            svg: point ? [point.x, point.y] : null,
            error: point && dot ? Math.hypot(point.x - dot[0]!, point.y - dot[1]!) : null,
          };
        });
        return {
          id: pair.id,
          path: stroke?.path,
          commands: stroke?.path.match(/[MLQCZ]/g)?.join('') ?? '',
          color: stroke?.color,
          transform: stroke?.transform,
          ends,
        };
      });
      const intercepted = names.map((k, i) => renderer?.[k] !== before[i]!.method);
      const entering = motion?.frames(true, false).map((x) => x.frames.at(-1)?.strokeDashoffset);
      await motion?.run(true, true);
      await motion?.run(false, true);
      motion?.dispose();
      snap?.restore();
      const restored = names.map((k, i) => {
        const a = before[i]!,
          b = descriptor(k);
        return (
          a.method === b.method &&
          a.own?.value === b.own?.value &&
          a.own?.configurable === b.own?.configurable &&
          a.own?.writable === b.own?.writable &&
          a.own?.enumerable === b.own?.enumerable
        );
      });
      const links = (canvas.graph as unknown as { links: Map<number, unknown> }).links;
      rows.push({
        captured: !!snap,
        style,
        routeStates,
        intercepted,
        restored,
        front,
        overlay,
        nodeLayer,
        transparent: svg?.style.pointerEvents,
        entering,
        removed: !!svg && !svg.isConnected,
        links: pairs.map((p) => links.has(Number(p.id))),
      });
    }
    return {
      rows,
      dpr: devicePixelRatio,
      interruption,
      separate: canvas.canvas !== canvas.bgcanvas,
      foreground: canvas.canvas.width,
      background: canvas.bgcanvas.width,
      css: canvas.canvas.getBoundingClientRect().width,
    };
  }, mode);
}
test(
  'graph to masonry captures both native wire types in each route mode and releases the native renderer',
  { tag: '@browser' },
  async ({ loaded: page }, info) => {
    const seen = await travel(page, 'route');
    const got = seen.rows.map((r) => ({
      routes: r.routeStates.map((s) => s.commands),
      colors: new Set(r.routeStates.map((s) => s.color)).size,
      intercepted: r.intercepted,
      restored: r.restored,
      links: r.links,
    }));
    await observeInstalledBehavior(info, seen, got);
    expect(seen.interruption).toEqual({
      calls: [true, true],
      preserved: true,
      restored: [true, true],
    });
    expect(got).toEqual(
      ['MLLLLL', 'MLLL', 'MC'].map((shape) => ({
        routes: [shape, shape],
        colors: 2,
        intercepted: [true, true],
        restored: [true, true],
        links: [true, true],
      })),
    );
  },
);
test(
  'high DPI travelling wire endpoints coincide with their real native Vue sockets',
  { tag: '@browser' },
  async ({ loaded: page }, info) => {
    const seen = await travel(page, 'dpi');
    const got = {
      dpr: seen.dpr,
      separate: seen.separate,
      ends: seen.rows[0]!.routeStates.map((s) =>
        s.ends.map((e) =>
          e.error === null ? 'missing' : e.error <= 2 ? 'aligned' : Math.round(e.error),
        ),
      ),
    };
    await observeInstalledBehavior(info, seen, got);
    expect(got).toEqual({
      dpr: 2,
      separate: true,
      ends: [
        ['aligned', 'aligned'],
        ['aligned', 'aligned'],
      ],
    });
  },
);
test(
  'travelling wire paint stays below the native card layer throughout masonry travel',
  { tag: '@browser' },
  async ({ loaded: page }, info) => {
    const seen = await travel(page, 'paint'),
      r = seen.rows[0]!;
    const got = {
      aboveGraph: r.front >= 0 && r.overlay > r.front,
      belowCards: r.nodeLayer > r.overlay && r.overlay >= 0,
      transparent: r.transparent,
      animated: (r.entering?.length ?? 0) >= 2 && r.entering?.every((offset) => offset === 1),
      removed: r.removed,
    };
    await observeInstalledBehavior(info, seen, got);
    expect(got).toEqual({
      aboveGraph: true,
      belowCards: true,
      transparent: 'none',
      animated: true,
      removed: true,
    });
  },
);
