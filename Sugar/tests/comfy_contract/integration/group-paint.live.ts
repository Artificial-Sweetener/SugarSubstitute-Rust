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
/** Compare the draw calls made by the installed group against the managed title on the same canvas. */
import { expect, test } from '../support/LiveComfy.js';
import { LINKED_IMAGES_WORKFLOW, waitForWorkflowRestore } from '../support/NativeWorkflow.js';
import type { Page } from '@playwright/test';
import type { ComfyGroup } from '../../../frontend/comfyui/ui/types/graph.js';
import type { CubeChromeGroupTitleHook } from '../../../frontend/comfyui/ui/overlays/CubeChromeGroupTitleHook.js';

async function mountGroup(page: Page) {
  await waitForWorkflowRestore(page);
  await page.evaluate(
    async (workflow) => {
      const { app } = await import('/scripts/app.js');
      const host = app as typeof app & { loadGraphData(data: unknown): Promise<void> };
      await host.loadGraphData(workflow);
    },
    {
      ...LINKED_IMAGES_WORKFLOW,
      groups: [{ id: 7, title: 'Geometry reference', bounding: [50, 60, 640, 240], flags: {} }],
    },
  );
}

test('editing and reverting each native group style changes and restores the Cube dirty snapshot', async ({
  loaded: page,
}, info) => {
  await mountGroup(page);
  const changes = await page.evaluate(async () => {
    const { app } = await import('/scripts/app.js');
    const root = '/extensions/SugarCubes/comfyui/ui/graph/';
    const { getGraphGroups }: typeof import('../../../frontend/comfyui/ui/graph/GraphQuery.js') =
      await import(root + 'GraphQuery.js');
    const {
      snapshotGroup,
    }: typeof import('../../../frontend/comfyui/ui/graph/DirtySnapshotter.js') = await import(
      root + 'DirtySnapshotter.js'
    );
    const group = getGraphGroups(app.graph).find((item) => item.title === 'Geometry reference');
    if (!group) throw new Error('The native workflow did not restore its group.');
    const before = snapshotGroup(group, false);
    const edits = { color: '#47a8cc', bgcolor: '#cca847', font_size: 35, flags: { pinned: true } };
    return Object.entries(edits).map(([field, value]) => {
      const original = group[field];
      const own = Object.hasOwn(group, field);
      group[field] = value;
      const updated = snapshotGroup(group, false);
      if (own || original !== undefined) group[field] = original;
      else Reflect.deleteProperty(group, field);
      return { field, value, before, updated, restored: snapshotGroup(group, false) };
    });
  });
  await info.attach('measured-host-state', {
    contentType: 'application/json',
    body: JSON.stringify(changes),
  });
  for (const { field, value, before, updated, restored } of changes) {
    expect
      .soft(updated, 'S55: saved style changes only ' + field)
      .toEqual({ ...before, [field]: value });
    expect
      .soft(updated, 'S55: editing ' + field + ' makes the snapshot distinct')
      .not.toEqual(before);
    expect
      .soft(restored, 'S55: reverting ' + field + ' restores the original dirty state')
      .toEqual(before);
  }
});

test('the managed group paints its icon then its title with native font, padding and selected ink', async ({
  loaded: page,
}, info) => {
  await mountGroup(page);
  const rows = await page.evaluate(async () => {
    const { app } = await import('/scripts/app.js');
    const root = '/extensions/SugarCubes/comfyui/ui/graph/';
    const { getGraphGroups }: typeof import('../../../frontend/comfyui/ui/graph/GraphQuery.js') =
      await import(root + 'GraphQuery.js');
    const {
      setGroupSugarcubes,
    }: typeof import('../../../frontend/comfyui/ui/graph/GroupMetadata.js') = await import(
      root + 'GroupMetadata.js'
    );
    type DrawGroup = ComfyGroup & { draw(canvas: unknown, ctx: CanvasRenderingContext2D): void };
    const group = getGraphGroups(app.graph).find((item) => item.title === 'Geometry reference') as
      | DrawGroup
      | undefined;
    if (!group || typeof group.draw !== 'function')
      throw new Error('The installed group has no drawing entry point.');
    const renderer = (
      Object.getPrototypeOf(group) as {
        __sugarcubes_title_icon_renderer?: CubeChromeGroupTitleHook;
      }
    ).__sugarcubes_title_icon_renderer;
    if (!renderer)
      throw new Error('The installed group prototype has no active SugarCubes title renderer.');
    const ctx = document.createElement('canvas').getContext('2d');
    if (!ctx) throw new Error('No canvas drawing context.');
    interface Paint {
      text: string;
      x: number;
      y: number;
      font: string;
      ink: string;
    }
    const events: Paint[] = [];
    const fill = ctx.fillText.bind(ctx);
    ctx.fillText = (text, x, y) => {
      events.push({ text, x, y, font: ctx.font, ink: String(ctx.fillStyle) });
      fill(text, x, y);
    };
    ctx.drawImage = new Proxy(ctx.drawImage, {
      apply(target, receiver, args) {
        events.push({ text: 'asset', x: Number(args[1]), y: Number(args[2]), font: '', ink: '' });
        return Reflect.apply(target, receiver, args);
      },
    });
    const draw = () => {
      events.length = 0;
      group.draw(Reflect.get(app, 'canvas'), ctx);
      return events
        .filter((e) => e.text === 'asset' || e.text === 'Geometry reference')
        .map((e) => ({ ...e }));
    };
    const installed = (window as Window & { LiteGraph?: { LGraphGroup?: { padding?: number } } })
      .LiteGraph?.LGraphGroup?.padding;
    const padding = typeof installed === 'number' && Number.isFinite(installed) ? installed : 4;
    const sizes = [16, 26];
    const references = sizes.map((size) => {
      group.font_size = size;
      return draw();
    });
    setGroupSugarcubes(group, {
      managed: true,
      instance_id: 'paint-witness',
      instance_alias: 'Geometry reference',
      bounds: { x: 50, y: 60, w: 640, h: 240 },
      icon: {
        kind: 'asset',
        media_type: 'image/svg+xml',
        url:
          'data:image/svg+xml,' +
          encodeURIComponent(
            '<svg xmlns="http://www.w3.org/2000/svg" width="16" height="16"><rect width="16" height="16" fill="red"/></svg>',
          ),
      },
    });
    renderer.releaseGroupTitleIconRenderer();
    renderer.installGroupTitleIconRenderer();
    const deadline = performance.now() + 5000;
    while (!draw().some((e) => e.text === 'asset') && performance.now() < deadline)
      await new Promise(requestAnimationFrame);
    return sizes.flatMap((size, index) => {
      group.font_size = size;
      return [
        ['#13579b', '#2468ac'],
        ['', '#2468ac'],
        ['', ''],
      ].map(([color, background]) => {
        group.color = color;
        group.bgcolor = background;
        return { size, color, background, padding, ordinary: references[index], managed: draw() };
      });
    });
  });
  await info.attach('measured-host-state', {
    contentType: 'application/json',
    body: JSON.stringify(rows),
  });
  for (const row of rows) {
    expect
      .soft(
        row.ordinary?.map((p) => p.text),
        'The ordinary group keeps its native title',
      )
      .toEqual(['Geometry reference']);
    expect
      .soft(
        row.managed.map((p) => p.text),
        'group-title-icon: draw the selected icon once before the managed title',
      )
      .toEqual(['asset', 'Geometry reference']);
    const title = row.managed.find((e) => e.text === 'Geometry reference');
    const icon = row.managed.find((e) => e.text === 'asset');
    const native = row.ordinary?.[0];
    expect
      .soft(
        title?.ink,
        'S56: title ink follows group color, background, then the authored fallback',
      )
      .toBe(row.color || row.background || '#9ab4c7');
    expect
      .soft(
        title?.font,
        'S57: the managed title uses the installed native font family at the authored group size',
      )
      .toBe(String(row.size) + 'px ' + native?.font.split('px ')[1]);
    expect.soft(icon?.x, 'S58: the icon begins at the native title padding').toBe(50 + row.padding);
    const iconSize = Math.max(18, Math.min(28, Math.floor(row.size * 1.4 - 8)));
    expect
      .soft(title?.x, 'S58: the title follows the padded icon with a seven-pixel gap')
      .toBe(50 + row.padding + iconSize + 7);
    expect
      .soft(title?.y, 'S59: the title baseline follows the group top and its authored font size')
      .toBe(60 + row.size);
  }
});

test('the managed group badge centers until the native title grows into its reserved space', async ({
  loaded: page,
}, info) => {
  await mountGroup(page);
  const rows = await page.evaluate(async () => {
    const { app } = await import('/scripts/app.js');
    const root = '/extensions/SugarCubes/comfyui/ui/';
    const { getGraphGroups }: typeof import('../../../frontend/comfyui/ui/graph/GraphQuery.js') =
      await import(root + 'graph/GraphQuery.js');
    const {
      setGroupSugarcubes,
    }: typeof import('../../../frontend/comfyui/ui/graph/GroupMetadata.js') = await import(
      root + 'graph/GroupMetadata.js'
    );
    const {
      CubeChromeOverlay,
    }: typeof import('../../../frontend/comfyui/ui/overlays/CubeChromeOverlay.js') = await import(
      root + 'overlays/CubeChromeOverlay.js'
    );
    const group = getGraphGroups(app.graph).find((item) => item.title === 'Geometry reference');
    if (!group) throw new Error('No installed native group for the badge.');
    const overlay = new CubeChromeOverlay();
    const ctx = document.createElement('canvas').getContext('2d')!;
    const paints: { text: string; x: number; y: number; font: string }[] = [];
    const fill = ctx.fillText.bind(ctx);
    ctx.fillText = (text, x, y) => {
      paints.push({ text, x, y, font: ctx.font });
      fill(text, x, y);
    };
    const instance = 'W'.repeat(12);
    setGroupSugarcubes(group, {
      managed: true,
      instance_id: 'badge-witness',
      instance_alias: instance,
      default_alias: 'Color badge',
      font_size: 18,
      bounds: { x: 50, y: 60, w: 640, h: 240 },
    });
    const padding = Number(
      Reflect.get(Reflect.get(window.LiteGraph, 'LGraphGroup') ?? {}, 'padding') ?? 4,
    );
    try {
      return [16, 30, 16].map((size) => {
        group.font_size = size;
        paints.length = 0;
        overlay.render(ctx, Reflect.get(app, 'canvas'));
        const badge = overlay
          .getDebugState()
          .badgeRegions.find((r) => r.instanceId === 'badge-witness' && r.key === 'name');
        const label = paints.find((p) => p.text === 'Color badge');
        ctx.save();
        ctx.font = size + 'px ' + (label?.font.split('px ')[1] ?? 'sans-serif');
        const titleWidth = ctx.measureText(instance).width;
        ctx.restore();
        return { size, badge: badge?.rect ?? null, label: label ?? null, titleWidth, padding };
      });
    } finally {
      overlay.dispose();
    }
  });
  await info.attach('measured-host-state', {
    contentType: 'application/json',
    body: JSON.stringify(rows),
  });
  for (const { size, badge, label, titleWidth, padding } of rows) {
    expect(
      badge,
      'S59: the identity badge remains available at native title size ' + size,
    ).toBeTruthy();
    expect(label, 'S59: the published badge is actually painted').toBeTruthy();
    if (!badge || !label) continue;
    const expectedCenter = Math.max(370, 50 + 8 + 24 + 7 + titleWidth + padding + 12 + badge.w / 2);
    expect(
      label.x,
      'S59: the badge centers in the group or moves just clear of the native title',
    ).toBeCloseTo(expectedCenter, 1);
    expect(label.y, 'S59: the badge name baseline remains within the authored header').toBe(72);
    expect(
      badge.x + badge.w / 2,
      'S59: the published badge hit region follows its painted label',
    ).toBeCloseTo(label.x, 2);
  }
  expect(rows[1]!.label!.x).toBeGreaterThan(rows[0]!.label!.x);
  expect(rows[2]).toEqual(rows[0]);
});
