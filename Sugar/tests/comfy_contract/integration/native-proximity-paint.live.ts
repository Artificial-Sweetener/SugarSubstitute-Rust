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
/** Sample SugarCubes' dotted guide through the installed native link primitive and its real canvas pixels. */
import type { Page, TestInfo } from '@playwright/test';
import type { ProximityRenderCanvas } from '../../../frontend/comfyui/ui/overlays/proximity/ProximityLinkRenderer.js';
import type { ProximityLiteGraph } from '../../../frontend/comfyui/ui/overlays/proximity/ProximityMatcher.js';
import { test, expect } from '../support/LiveComfy.js';
import { setting, waitForWorkflowRestore } from '../support/NativeWorkflow.js';

async function guides(page: Page, info: TestInfo, focus: 'geometry' | 'color') {
  await waitForWorkflowRestore(page);
  await setting(page, 'Comfy.VueNodes.Enabled', false);
  const rows = await page.evaluate(async () => {
    const { app } = await import('/scripts/app.js');
    const url = '/extensions/SugarCubes/comfyui/ui/overlays/proximity/ProximityLinkRenderer.js';
    const {
      ProximityLinkRenderer,
    }: typeof import('../../../frontend/comfyui/ui/overlays/proximity/ProximityLinkRenderer.js') =
      await import(url);
    const canvas = Reflect.get(app, 'canvas') as ProximityRenderCanvas;
    const lite = window.LiteGraph as unknown as ProximityLiteGraph;
    const render = canvas.renderLink;
    if (typeof render !== 'function')
      throw new Error('The installed graph canvas no longer exposes renderLink.');
    const sheet = document.createElement('canvas');
    sheet.width = 300;
    sheet.height = 120;
    const ctx = sheet.getContext('2d', { willReadFrequently: true });
    if (!ctx) throw new Error('The browser did not create a 2D drawing context.');
    const renderer = new ProximityLinkRenderer({ getLiteGraph: () => lite, logger: console });
    const originalMarker = canvas.linkMarkerShape;
    const previousRender = Object.getOwnPropertyDescriptor(canvas, 'renderLink'),
      previousColor = Object.getOwnPropertyDescriptor(canvas, 'getLinkColor');
    const originalColor = canvas.getLinkColor;
    const observations: { marker: unknown; directions: unknown[]; ink: string; dash: number[] }[] =
      [];
    const palette = (canvas.constructor as unknown as { link_type_colors?: Record<string, string> })
      .link_type_colors;
    const sample = (slotType: unknown, mode: 'installed' | 'fallback' | 'callback') => {
      ctx.clearRect(0, 0, sheet.width, sheet.height);
      observations.length = 0;
      if (mode === 'fallback') Reflect.set(canvas, 'getLinkColor', undefined);
      if (mode === 'callback')
        canvas.getLinkColor = (type) =>
          palette?.[String(type)] ??
          (type === lite.EVENT ? lite.EVENT_LINK_COLOR : canvas.default_link_color);
      const callback = canvas.getLinkColor?.(slotType);
      const expectedColor =
        typeof callback === 'string' && callback
          ? callback
          : slotType === lite.EVENT
            ? lite.EVENT_LINK_COLOR || '#AFA'
            : canvas.default_link_color || '#7fc4ff';
      const swatch = document.createElement('canvas').getContext('2d')!;
      swatch.strokeStyle = expectedColor;
      const visibleColor =
        typeof callback === 'string' && callback
          ? callback
          : palette?.[String(slotType)] || expectedColor;
      swatch.fillStyle = visibleColor;
      swatch.fillRect(0, 0, 1, 1);
      const expectedPixel = swatch.getImageData(0, 0, 1, 1).data;
      canvas.linkMarkerShape = 1;
      renderer.render(
        [
          {
            outputId: 'source',
            outputSlot: 0,
            outputPos: [25, 25],
            outputType: slotType,
            inputId: 'sink',
            inputName: 'image',
            inputSlot: 0,
            inputPos: [252, 85],
            originId: 'source',
            originSlot: 0,
            promptTargets: [],
            distance: 235,
          },
        ],
        ctx,
        canvas,
      );
      const bytes = ctx.getImageData(0, 0, sheet.width, sheet.height).data;
      let pixels = 0,
        expectedPixels = 0;
      const colors = new Map<string, number>();
      for (let i = 0; i < bytes.length; i += 4) {
        if (!bytes[i + 3]) continue;
        pixels++;
        if (bytes[i + 3]! < 160) continue;
        const rgb = Array.from(bytes.slice(i, i + 3));
        const key = rgb.join(',');
        colors.set(key, (colors.get(key) ?? 0) + 1);
        if (rgb.every((v, c) => Math.abs(v - expectedPixel[c]!) <= 2)) expectedPixels++;
      }
      const nearEndpoint = (x: number, y: number) => {
        for (let atX = x - 2; atX <= x + 2; atX++)
          for (let atY = y - 2; atY <= y + 2; atY++)
            if (bytes[(atY * sheet.width + atX) * 4 + 3]! > 100) return true;
        return false;
      };
      const outward = [nearEndpoint(34, 25), nearEndpoint(243, 85)];
      const primaryColors = [...colors].sort((a, b) => b[1] - a[1]).slice(0, 3);
      return {
        mode,
        slotType,
        expectedColor: swatch.strokeStyle,
        expectedMarker: lite.LinkMarkerShape?.None ?? 0,
        expectedDirections: [lite.LinkDirection?.RIGHT ?? 4, lite.LinkDirection?.LEFT ?? 3],
        restored: canvas.linkMarkerShape,
        observed: [...observations],
        pixels,
        expectedPixels,
        primaryColors,
        visibleColor,
        outward,
      };
    };
    try {
      canvas.renderLink = function (...args) {
        observations.push({
          marker: canvas.linkMarkerShape,
          directions: [args[7], args[8]],
          ink: String(ctx.strokeStyle),
          dash: ctx.getLineDash(),
        });
        return Reflect.apply(render, canvas, args);
      };
      const actual = [
        sample('IMAGE', 'installed'),
        sample(lite.EVENT, 'installed'),
        sample('IMAGE', 'fallback'),
        sample(lite.EVENT, 'fallback'),
        sample('IMAGE', 'callback'),
        sample(lite.EVENT, 'callback'),
      ];
      return { installedColorService: typeof originalColor === 'function', actual };
    } finally {
      if (previousColor) Object.defineProperty(canvas, 'getLinkColor', previousColor);
      else Reflect.deleteProperty(canvas, 'getLinkColor');
      if (previousRender) Object.defineProperty(canvas, 'renderLink', previousRender);
      else Reflect.deleteProperty(canvas, 'renderLink');
      canvas.linkMarkerShape = originalMarker;
    }
  });
  await info.attach('measured-host-state', {
    contentType: 'application/json',
    body: JSON.stringify(rows),
  });
  const differences = rows.actual.map((row) => ({
    mode: row.mode,
    type: row.slotType,
    ...(focus === 'geometry'
      ? {
          marker:
            row.observed.length === 1 &&
            row.observed[0]?.marker === row.expectedMarker &&
            row.restored === 1,
          directions:
            JSON.stringify(row.observed[0]?.directions) === JSON.stringify(row.expectedDirections),
          outward: row.outward,
          painted: row.pixels > 0,
        }
      : {
          stroke: row.observed[0]?.ink === row.expectedColor,
          paintedColor: row.expectedPixels > 0,
        }),
  }));
  await info.attach('measured-host-outcome', {
    contentType: 'application/json',
    body: JSON.stringify(differences),
  });
  return rows.actual;
}

test(
  'native proximity guides suppress markers restore the canvas and point both endpoints outward',
  { tag: '@browser' },
  async ({ loaded: page }, info) => {
    for (const row of await guides(page, info, 'geometry')) {
      expect
        .soft(
          row.observed,
          'S61: ' + row.mode + ' guide delegates one dashed stroke to native canvas',
        )
        .toHaveLength(1);
      const call = row.observed[0];
      expect
        .soft(call?.marker, 'S61: the installed renderer sees its no-marker setting')
        .toBe(row.expectedMarker);
      expect.soft(row.restored, 'S61: original marker is restored after rendering').toBe(1);
      expect.soft(call?.dash.length, 'S61: visible proximity uses a dash and a gap').toBe(2);
      expect
        .soft(call?.directions, 'S62: native output points right and input points left')
        .toEqual(row.expectedDirections);
      expect
        .soft(row.outward, 'S62: both painted wire ends leave the actual socket horizontally')
        .toEqual([true, true]);
      expect
        .soft(
          row.pixels,
          'The installed canvas must paint a visible guide for ' +
            row.mode +
            ' ' +
            String(row.slotType),
        )
        .toBeGreaterThan(0);
    }
  },
);

test(
  'installed proximity wires paint the native typed and event palette with and without a color callback',
  { tag: '@browser' },
  async ({ loaded: page }, info) => {
    for (const row of await guides(page, info, 'color')) {
      expect
        .soft(
          row.observed[0]?.ink,
          'S63: ' + row.mode + ' guide uses its resolved type or event color',
        )
        .toBe(row.expectedColor);
      expect
        .soft(
          row.expectedPixels,
          'S63: the actual native guide contains the expected ink ' +
            row.visibleColor +
            '; observed RGB ' +
            JSON.stringify(row.primaryColors),
        )
        .toBeGreaterThan(0);
    }
  },
);
