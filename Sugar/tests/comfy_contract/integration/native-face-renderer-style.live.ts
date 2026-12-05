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
import { waitForWorkflowRestore, importIntoBlank, setting } from '../support/NativeWorkflow.js';
import { observeInstalledBehavior } from '../support/InstalledObservation.js';
import type { ComfyNode } from '../../../frontend/comfyui/ui/types/graph.js';
test(
  'a closed projected native card hides the host slot container while its adjacent graph card keeps its sockets',
  { tag: '@browser' },
  async ({ loaded: page }, info) => {
    await waitForWorkflowRestore(page);
    const ids = await page.evaluate(async () => {
      const { app } = await import('/scripts/app.js');
      const g = app.graph as unknown as { clear(): void; add(n: ComfyNode): void };
      g.clear();
      return [0, 1].map((i) => {
        const n = window.LiteGraph!.createNode('ImageInvert')!;
        n.pos = [100 + 400 * i, 110];
        g.add(n);
        return String(n.id);
      });
    });
    const card = page.locator('.lg-node[data-node-id="' + ids[1] + '"] .lg-slot').first();
    await card.waitFor({ state: 'attached' });
    const state = await page.evaluate(async (ids) => {
      const url = '/extensions/SugarCubes/comfyui/ui/surface/CubeSurfaceStyles.js';
      const {
        ensureCubeSurfaceStyles,
      }: typeof import('../../../frontend/comfyui/ui/surface/CubeSurfaceStyles.js') = await import(
        url
      );
      ensureCubeSurfaceStyles(document);
      const roots = ids.map(
        (id) => document.querySelector<HTMLElement>('.lg-node[data-node-id="' + id + '"]')!,
      );
      const readSlots = (r: HTMLElement) => ({
        legacy: r.querySelector<HTMLElement>('.lg-node-slots'),
        slots: [...r.querySelectorAll<HTMLElement>('.lg-slot')],
      });
      const sets = roots.map(readSlots);
      const visible = (el: HTMLElement) =>
        getComputedStyle(el).display !== 'none' && el.getClientRects().length > 0;
      const read = () =>
        sets.map((s) => ({
          legacy: s.legacy ? visible(s.legacy) : null,
          slots: s.slots.map(visible),
        }));
      const before = read(),
        root = roots[0]!,
        next = root.nextSibling,
        parent = root.parentElement!;
      const shell = document.createElement('div');
      shell.className = 'sugarcubes-native-node-card';
      parent.insertBefore(shell, root);
      shell.append(root);
      window.dispatchEvent(
        new CustomEvent('compatibility-projected-slot-classes', { detail: sets[0]! }),
      );
      const closed = read();
      parent.insertBefore(root, next);
      shell.remove();
      const released = read();
      return {
        before,
        closed,
        released,
        host: sets[0]!.legacy ? 'historical wrapper' : 'individual slots',
      };
    }, ids);
    const [own, neighbor] = state.closed;
    const got = {
      wasVisible: state.before.every(
        (row) => row.slots.length >= 2 && row.slots.every(Boolean) && row.legacy !== false,
      ),
      hidden: own!.slots.every((v) => !v),
      historicalHidden: own!.legacy !== true,
      neighbor: neighbor!.slots.every(Boolean) && neighbor!.legacy !== false,
      released: JSON.stringify(state.before) === JSON.stringify(state.released),
    };
    await observeInstalledBehavior(info, state, got);
    expect(got).toEqual({
      wasVisible: true,
      hidden: true,
      historicalHidden: true,
      neighbor: true,
      released: true,
    });
  },
);
test(
  'the native Cube color overrides reach the Vue and LiteGraph card paint and clear on both renderers',
  { tag: '@browser' },
  async ({ loaded: page }, info) => {
    await waitForWorkflowRestore(page);
    await importIntoBlank(
      page,
      'use "Artificial-Sweetener/Base-Cubes/Compatibility.cube" as Palette',
    );
    const model = await page.evaluateHandle(async () => {
      const { app } = await import('/scripts/app.js'),
        h = app as unknown as {
          graph: { _nodes: ComfyNode[] };
          canvas: { draw(front: boolean, back: boolean): void };
        };
      const cube = h.graph._nodes[0]!,
        base = '/extensions/SugarCubes/comfyui/ui/surface/';
      const {
        ComfyLiteGraphCubeRenderer,
      }: typeof import('../../../frontend/comfyui/ui/surface/ComfyLiteGraphCubeRenderer.js') =
        await import(base + 'ComfyLiteGraphCubeRenderer.js');
      const {
        ComfyVueCubeColorScope,
      }: typeof import('../../../frontend/comfyui/ui/surface/ComfyVueCubeColorScope.js') =
        await import(base + 'ComfyVueCubeColorScope.js');
      const paint = new Set<string>(),
        proto = ComfyLiteGraphCubeRenderer.prototype,
        draw = proto.draw;
      proto.draw = function (ctx, items) {
        const fill = ctx.fill,
          rect = ctx.fillRect;
        Object.defineProperty(ctx, 'fill', {
          configurable: true,
          value: function (...args: unknown[]) {
            paint.add(String(ctx.fillStyle));
            return Reflect.apply(fill, ctx, args);
          },
        });
        Object.defineProperty(ctx, 'fillRect', {
          configurable: true,
          value: function (...args: unknown[]) {
            paint.add(String(ctx.fillStyle));
            return Reflect.apply(rect, ctx, args);
          },
        });
        try {
          return draw.call(this, ctx, items);
        } finally {
          Reflect.deleteProperty(ctx, 'fill');
          Reflect.deleteProperty(ctx, 'fillRect');
        }
      };
      const css = (v: string) => {
        if (!v) return '';
        const c = document.createElement('canvas').getContext('2d')!;
        c.fillStyle = v;
        return String(c.fillStyle);
      };
      const nativePalette = (name: string) => css(String(Reflect.get(window.LiteGraph!, name)));
      return {
        cube,
        h,
        paint,
        set(active: boolean) {
          if (active) {
            Reflect.set(cube, 'color', '#ab4972');
            Reflect.set(cube, 'bgcolor', '#406080');
          } else {
            // A colour is a field of the node, or state behind an accessor a newer host keeps.
            for (const key of ['color', 'bgcolor'])
              if (Object.hasOwn(cube, key)) Reflect.deleteProperty(cube, key);
              else Reflect.set(cube, key, undefined);
          }
          window.dispatchEvent(
            new CustomEvent('compatibility-native-cube-colors', { detail: { cube, active } }),
          );
          h.canvas.draw(true, true);
        },
        vue() {
          const root = document.querySelector<HTMLElement>(
            '.lg-node[data-node-id="' + cube.id + '"]',
          );
          if (!root) return null;
          const scope = new ComfyVueCubeColorScope(root);
          scope.refresh();
          return [
            '--sugarcubes-cube-card-header',
            '--sugarcubes-cube-card-body',
            '--sugarcubes-cube-backdrop',
          ].map((k) => css(root.style.getPropertyValue(k)));
        },
        legacy() {
          paint.clear();
          h.canvas.draw(true, true);
          return [...paint];
        },
        defaultHeader: nativePalette('NODE_DEFAULT_COLOR'),
        release() {
          proto.draw = draw;
        },
      };
    });
    const results = [];
    for (const active of [true, false]) {
      await setting(page, 'Comfy.VueNodes.Enabled', false);
      await model.evaluate((m, a) => m.set(a), active);
      await page.evaluate(
        () =>
          new Promise<void>((r) => requestAnimationFrame(() => requestAnimationFrame(() => r()))),
      );
      const legacy = await model.evaluate((m) => m.legacy());
      await setting(page, 'Comfy.VueNodes.Enabled', true);
      await page.locator('.lg-node').first().waitFor({ state: 'attached' });
      const vue = await model.evaluate((m) => m.vue());
      results.push({ active, legacy, vue });
    }
    const def = await model.evaluate((m) => {
      m.release();
      return m.defaultHeader;
    });
    const [on, off] = results;
    const got = {
      vue: on!.vue,
      paint: ['#ab4972', '#406080', '#2d435a'].map((color) => on!.legacy.includes(color)),
      cleared: off!.vue?.every((x) => !x),
      reset: off!.legacy.includes(def) && !off!.legacy.includes('#ab4972'),
    };
    await observeInstalledBehavior(info, { results, def }, got);
    expect(got).toEqual({
      vue: ['#ab4972', '#406080', '#2d435a'],
      paint: [true, true, true],
      cleared: true,
      reset: true,
    });
  },
);
