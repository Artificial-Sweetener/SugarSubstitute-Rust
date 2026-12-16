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
/** Prove large catalogs and exact batch holes produce bounded, correctly ordered gallery windows. */

import { WorkflowResultStore } from '../../../frontend/comfyui/ui/execution/application/WorkflowResultStore.js';
import { decodeComfyMedia } from '../../../frontend/comfyui/ui/execution/infrastructure/ComfyMediaDecoder.js';
import { promptId } from '../../../frontend/comfyui/ui/execution/domain/ExecutionIdentity.js';
import { canvasOutputCatalog } from '../../../frontend/comfyui/ui/output_canvas/application/CanvasOutputCatalog.js';
import { canvasBatchGridCatalog } from '../../../frontend/comfyui/ui/output_canvas/application/CanvasContentSelection.js';
import {
  canvasOverviewCellStatus,
  canvasOverviewPlacements,
  canvasOverviewWindow,
} from '../../../frontend/comfyui/ui/output_canvas/application/CanvasOverviewWindow.js';
import { canvasCatalogFixture } from '../support/CanvasCatalogFixture.js';
import { canvasBatchLayout } from '../../../frontend/comfyui/ui/output_canvas/application/CanvasBatchLayout.js';

test('keeps all intersecting cells bounded across narrow, tall, and fractionally scrolled viewports', () => {
  const catalog = canvasCatalogFixture();
  const huge = {
    ...catalog,
    entries: catalog.entries.map((entry) => ({
      ...entry,
      summary: { ...entry.summary, batchCount: 100000 },
    })),
  };
  for (const width of [320, 600, 3840])
    for (const height of [200, 600, 2160, 8000])
      for (const scroll of [0, 0.5, 195, 9999, 10000000]) {
        const window = canvasOverviewWindow(huge, width, height, scroll);
        expect(window.count).toBe(300000);
        expect(window.cells.length).toBeGreaterThan(0);
        expect(window.cells.length).toBeLessThanOrEqual(32);
        expect(window.offset).toBeLessThanOrEqual(scroll);
        expect(new Set(window.cells.map((cell) => cell.key)).size).toBe(window.cells.length);
      }
  const bottom = canvasOverviewWindow(huge, 600, 600, Number.MAX_SAFE_INTEGER);
  expect(bottom.totalHeight).toBe(8_000_000);
  expect(bottom.cells.at(-1)?.selection).toEqual({
    sourceId: huge.entries[2]!.source.id,
    batchIndex: 99999,
  });
});

test('preserves unavailable exact batch positions and source reading order without substituting a final', () => {
  const catalog = canvasCatalogFixture();
  const first = canvasOverviewWindow(catalog, 600, 600, 0);
  expect(first.cells.map((cell) => cell.selection.batchIndex)).toEqual([0, 1, 2, 0, 1, 2, 0, 1, 2]);
  expect(first.cells[0]?.item?.batchIndex).toBe(0);
  expect(first.cells[1]?.item).toBeNull();
  expect(first.cells[3]?.selection.sourceId).toBe(catalog.entries[1]?.source.id);
  const last = canvasOverviewWindow(catalog, 600, 300, Number.MAX_SAFE_INTEGER);
  expect(last.cells.at(-1)?.selection.sourceId).toBe(catalog.entries[2]?.source.id);
  expect(last.cells.at(-1)?.selection.batchIndex).toBe(2);
});

test('distinguishes failed and cancelled scenes from missing references while another scene runs', () => {
  const catalog = canvasCatalogFixture();
  const entries = (['failed', 'cancelled', 'pending', 'missing'] as const).map((reason) => ({
    ...catalog.entries[0]!,
    scene: reason,
    sceneEmptyReason: reason,
    items: [],
    preview: null,
    summary: { ...catalog.entries[0]!.summary, batchCount: 1 },
  }));
  const overview = canvasOverviewWindow(
    {
      ...catalog,
      entries,
      result: { ...catalog.result, runStatus: 'running' },
    },
    600,
    600,
    0,
  );
  expect(overview.cells.map(canvasOverviewCellStatus)).toEqual([
    'Generation failed.',
    'Generation cancelled.',
    'Waiting for this image.',
    'This image is missing.',
  ]);
});

test.each([13, 25])(
  'keeps position %i when a 26-image event contains one invalid reference',
  (missing) => {
    const fixture = canvasCatalogFixture();
    const context = fixture.result.context;
    const source = fixture.sources[0]!;
    const results = new WorkflowResultStore();
    results.synchronize([context]);
    const run = {
      session: context,
      promptId: promptId('partial'),
      order: 1,
      status: 'running' as const,
      sources: fixture.sources,
    };
    results.updateRun(run);
    const event = {
      images: Array.from({ length: 26 }, (_, index) =>
        index === missing
          ? { filename: '', type: 'output' }
          : { filename: `position-${index}.png`, type: 'output' },
      ),
    };
    const media = decodeComfyMedia(event)!;
    expect(results.retain({ run, source, ...media, merge: false, delivery: 'partial' })).toBe(true);
    const result = results.read(context.sessionId)!;
    const catalog = canvasBatchGridCatalog(
      canvasOutputCatalog(result, fixture.sources),
      { sourceId: source.id, batchIndex: 0 },
      true,
    );
    const overview = canvasOverviewWindow(catalog, 600, 600, 0);
    expect(overview.count).toBe(26);
    expect(result.runStatus).toBe('running');
    expect(result.outputs[0]?.items).toHaveLength(25);
    const cell = overview.cells.find((entry) => entry.selection.batchIndex === missing)!;
    expect(cell.item).toBeNull();
    expect(canvasOverviewCellStatus(cell)).toBe('This image is missing.');
    expect(
      result.outputs[0]?.items.find((item) => item.batchIndex === missing - 1)?.file.filename,
    ).toBe(`position-${missing - 1}.png`);
  },
);

test('refuses invalid viewport geometry and returns no cells for an empty/hidden catalog', () => {
  const catalog = canvasCatalogFixture();
  expect(() => canvasOverviewWindow(catalog, NaN, 600, 0)).toThrow(RangeError);
  expect(() => canvasOverviewWindow(catalog, 600, 600, -1)).toThrow(RangeError);
  expect(canvasOverviewWindow({ ...catalog, entries: [] }, 600, 600, 0).cells).toEqual([]);
  expect(canvasOverviewWindow(catalog, 600, 0, 0).cells).toEqual([]);
});

test('packs a two-image landscape batch vertically in a tall canvas without card allocation', () => {
  const catalog = canvasCatalogFixture();
  const entry = catalog.entries[0]!;
  const batch = {
    ...catalog,
    entries: [{ ...entry, summary: { ...entry.summary, batchCount: 2 } }],
  };
  const window = canvasOverviewWindow(batch, 900, 1400, 0, { width: 3840, height: 2160 });
  expect(window.columns).toBe(1);
  expect(window.width).toBe(900);
  expect(window.cellHeight).toBe(506);
  expect(window.offset).toBeGreaterThan(190);
  expect(window.gap).toBeLessThan(3);
  expect(window.totalHeight).toBe(1400);
  expect(window.cells).toHaveLength(2);
});

test('packs a two-image landscape batch horizontally in a wide canvas', () => {
  const catalog = canvasCatalogFixture();
  const entry = catalog.entries[0]!;
  const batch = {
    ...catalog,
    entries: [{ ...entry, summary: { ...entry.summary, batchCount: 2 } }],
  };
  const window = canvasOverviewWindow(batch, 1800, 600, 0, { width: 3840, height: 2160 });
  expect(window.columns).toBe(2);
  expect(window.cellHeight).toBeGreaterThan(500);
  expect(window.cellHeight).toBeLessThan(600);
  expect(window.offset).toBeGreaterThan(0);
});

test('unknown image dimensions pack full square cells with a small gap in native overviews', () => {
  const catalog = canvasCatalogFixture();
  const entry = catalog.entries[0]!;
  const unknown = {
    ...catalog,
    entries: [
      {
        ...entry,
        items: entry.items.map((item) => ({ ...item, dimensions: null })),
        summary: { ...entry.summary, batchCount: 2 },
      },
    ],
  };
  const window = canvasOverviewWindow(unknown, 800, 722, 0);
  const cells = canvasOverviewPlacements(window);
  expect(window.columns).toBe(2);
  expect(window.gap).toBeLessThan(4);
  expect(cells[0]!.width).toBeGreaterThan(390);
  expect(cells[1]!.x - cells[0]!.x - cells[0]!.width).toBeCloseTo(window.gap);
});

test('retains the previous packed topology near a tie and releases it after a useful area gain', () => {
  const reference = { width: 1920, height: 1080 };
  expect(canvasBatchLayout(2, { width: 1610, height: 900 }, reference, 1).columns).toBe(1);
  expect(canvasBatchLayout(2, { width: 1700, height: 900 }, reference, 1).columns).toBe(2);
  expect(
    canvasBatchLayout(33, { width: 1700, height: 900 }, reference, null).columns,
  ).toBeGreaterThan(2);
  expect(() => canvasBatchLayout(2, { width: 0, height: 900 }, reference, null)).toThrow(
    RangeError,
  );
});

test('places packed cells on the grid and centers a partial final row', () => {
  const catalog = canvasCatalogFixture();
  const entry = catalog.entries[0]!;
  const batch = {
    ...catalog,
    entries: [{ ...entry, summary: { ...entry.summary, batchCount: 3 } }],
  };
  const window = canvasOverviewWindow(batch, 1000, 800, 0, { width: 1000, height: 1000 });
  expect(window.columns).toBe(2);
  const placements = canvasOverviewPlacements(window);
  const column = (window.width - window.gap) / 2;
  expect(placements).toHaveLength(3);
  expect(placements[0]).toMatchObject({ x: window.left, y: window.offset, shift: 0 });
  expect(placements[1]?.x).toBeCloseTo(window.left + column + window.gap);
  expect(placements[1]?.y).toBeCloseTo(window.offset);
  // The lone final cell is centered by half a column and gap, as the grid translates it.
  const shift = Math.round((window.width + window.gap) / 2 / 2);
  expect(placements[2]?.shift).toBeCloseTo(shift);
  expect(placements[2]?.x).toBeCloseTo(window.left + shift);
  expect(placements[2]?.y).toBeCloseTo(window.offset + window.cellHeight + window.gap);
  for (const placement of placements) {
    expect(placement.width).toBeCloseTo(column);
    expect(placement.height).toBe(window.cellHeight);
  }
});

test('places virtualized rows relative to the visible scroll position', () => {
  const catalog = canvasCatalogFixture();
  const huge = {
    ...catalog,
    entries: catalog.entries.map((entry) => ({
      ...entry,
      summary: { ...entry.summary, batchCount: 100 },
    })),
  };
  const window = canvasOverviewWindow(huge, 600, 600, 250);
  expect(window.scroll).toBe(250);
  const placements = canvasOverviewPlacements(window);
  expect(placements[0]?.y).toBeCloseTo(window.offset - 250);
  expect(placements[0]?.y).toBeLessThanOrEqual(0);
  expect(placements[0]?.y).toBeGreaterThan(-window.rowHeight);
  expect(placements[window.columns]?.y).toBeCloseTo(placements[0]!.y + window.rowHeight);
  expect(placements.every((placement) => placement.shift === 0)).toBe(true);
});

test.each([1, 1.25, 1.5, 2])(
  'fits all 26 cells inside the viewport with fixed gutters at density %s',
  (density) => {
    const fixture = canvasCatalogFixture();
    const first = fixture.entries[0]!;
    const catalog = {
      ...fixture,
      entries: [{ ...first, summary: { ...first.summary, batchCount: 26 } }],
    };
    for (const viewport of [
      { width: 1630, height: 1100 },
      { width: 617, height: 998 },
    ]) {
      for (const reference of [
        { width: 360, height: 480 },
        { width: 720, height: 960 },
        { width: 1600, height: 900 },
      ]) {
        const window = canvasOverviewWindow(
          catalog,
          viewport.width,
          viewport.height,
          0,
          reference,
          null,
          density,
        );
        const placements = canvasOverviewPlacements(window);
        expect(placements).toHaveLength(26);
        expect(window.totalHeight).toBe(viewport.height);
        const physicalGap = Math.round(2 * density);
        expect(window.gap * density).toBeCloseTo(physicalGap);
        expect((placements[1]!.x - placements[0]!.x - placements[0]!.width) * density).toBeCloseTo(
          physicalGap,
        );
        expect(
          (placements[window.columns]!.y - placements[0]!.y - placements[0]!.height) * density,
        ).toBeCloseTo(physicalGap);
        const last = placements.at(-1)!;
        const lastStart = placements[Math.floor(25 / window.columns) * window.columns]!;
        expect(
          Math.abs((last.x + last.width + lastStart.x) / 2 - viewport.width / 2),
        ).toBeLessThanOrEqual(1 / density);
        expect(Math.max(...placements.map((cell) => cell.y + cell.height))).toBeLessThanOrEqual(
          viewport.height + 1e-9,
        );
      }
    }
  },
);

test.each([8, 32])(
  'packs all 100 positions through a %i-cell window without losing clipped rows',
  (limit) => {
    const fixture = canvasCatalogFixture();
    const entry = fixture.entries[0]!;
    const catalog = {
      ...fixture,
      entries: [{ ...entry, summary: { ...entry.summary, batchCount: 100 } }],
    };
    const topologies = new Set<number>();
    for (const [width, height] of [
      [380, 950],
      [1630, 520],
    ] as const) {
      const seen = new Set<number>();
      const read = (scroll: number) =>
        canvasOverviewWindow(
          catalog,
          width,
          height,
          scroll,
          { width: 720, height: 960 },
          null,
          1.25,
          limit,
        );
      const first = read(0);
      topologies.add(first.columns);
      for (let scroll = 0; scroll < first.totalHeight; scroll += height / 2 + 0.25) {
        const window = read(scroll);
        const cells = canvasOverviewPlacements(window);
        expect(cells.length).toBeLessThanOrEqual(limit);
        for (const cell of window.cells) seen.add(cell.selection.batchIndex);
        expect(window.gap * 1.25).toBeCloseTo(3);
        if (cells.length > 1 && window.columns > 1)
          expect(cells[1]!.x - cells[0]!.x - cells[0]!.width).toBeCloseTo(window.gap);
      }
      const last = read(Number.MAX_SAFE_INTEGER);
      const placements = canvasOverviewPlacements(last);
      const left = placements[Math.floor((placements.length - 1) / last.columns) * last.columns]!;
      const right = placements.at(-1)!;
      expect(Math.abs(left.x + right.x + right.width - width)).toBeLessThanOrEqual(2);
      expect(right.y + right.height).toBeCloseTo(height);
      expect(seen.size).toBe(100);
    }
    expect(topologies.size).toBe(2);
  },
);
