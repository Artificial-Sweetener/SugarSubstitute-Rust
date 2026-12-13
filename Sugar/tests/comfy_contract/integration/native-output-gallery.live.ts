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

import type { APIRequestContext, Page } from '@playwright/test';
import { test, expect } from '../support/LiveComfy.js';
import { setting, importIntoBlank, waitForWorkflowRestore } from '../support/NativeWorkflow.js';
import { observeInstalledBehavior } from '../support/InstalledObservation.js';
import { withHeldNativeQueue } from '../support/HeldNativeQueue.js';
import type { CanvasRevealTarget } from '../../../frontend/comfyui/ui/output_canvas/domain/CanvasReveal.js';
import type { CanvasCatalogSnapshot } from '../../../frontend/comfyui/ui/output_canvas/domain/CanvasCatalog.js';
import type { ComfyCubePreviewCatalog } from '../../../frontend/comfyui/ui/surface/ComfyCubePreviewCatalog.js';
import type { CubeNode } from '../../../frontend/comfyui/ui/cube/node/ComfyCubeNodeFactory.js';
interface ImageNode {
  id: string | number;
  pos: number[];
  size: number[];
  imageIndex?: number;
  imageRects?: number[][];
  imgs?: HTMLImageElement[];
  widgets: { name: string; value: unknown; y: number; computedHeight: number }[];
  setSize(size: [number, number]): void;
  connect(out: number, next: ImageNode, input: number): void;
}
interface ImageHost {
  graph: { add(n: ImageNode): void; _nodes: ImageNode[] };
  canvas: {
    centerOnNode(n: ImageNode): void;
    canvas: HTMLCanvasElement;
    graph_mouse: number[];
    ds: { scale: number; offset: number[] };
    draw(a: boolean, b: boolean): void;
  };
  nodeOutputs: Record<string, { images?: { filename: string }[] }>;
  getPreviewFormatParam(): string;
  getRandParam(): string;
  queuePrompt(pos: number, count: number): Promise<unknown>;
  loadGraphData(data: unknown): Promise<void>;
}
async function gallery(page: Page, request: APIRequestContext, mode: 'vue' | 'legacy' | 'cube') {
  await waitForWorkflowRestore(page);
  await setting(page, 'Comfy.VueNodes.Enabled', mode === 'vue');
  await setting(page, 'Comfy.PreviewFormat', 'webp;75');
  const records = await page.evaluateHandle(async () => {
    const b = '/extensions/SugarCubes/comfyui/ui/';
    const {
      ComfyCanvasHost,
    }: typeof import('../../../frontend/comfyui/ui/output_canvas/infrastructure/ComfyCanvasHost.js') =
      await import(b + 'output_canvas/infrastructure/ComfyCanvasHost.js');
    const {
      CanvasSessionCoordinator,
    }: typeof import('../../../frontend/comfyui/ui/output_canvas/application/CanvasSessionCoordinator.js') =
      await import(b + 'output_canvas/application/CanvasSessionCoordinator.js');
    const {
      ComfyCubePreviewCatalog,
    }: typeof import('../../../frontend/comfyui/ui/surface/ComfyCubePreviewCatalog.js') =
      await import(b + 'surface/ComfyCubePreviewCatalog.js');
    const { api } = await import('/scripts/api.js');
    const { app } = await import('/scripts/app.js');
    const h = app as unknown as ImageHost;
    const calls: { target: CanvasRevealTarget; file: string | undefined }[] = [];
    let catalog: CanvasCatalogSnapshot | null = null,
      preview: ComfyCubePreviewCatalog | null = null;
    const built: string[] = [],
      formats: string[] = [],
      randoms: string[] = [];
    let recording = false;
    const c = CanvasSessionCoordinator.prototype,
      read = c.catalog;
    c.catalog = function (view) {
      const r = read.call(this, view);
      if (r?.result.outputs.some((x) => x.items.length)) catalog = r;
      return r;
    };
    const dest = ComfyCanvasHost.prototype,
      reveal = dest.reveal;
    dest.reveal = function (target) {
      const item = catalog?.result.outputs
        .flatMap((x) => x.items)
        .find((x) => x.id === target.itemId);
      calls.push({ target, file: item?.file.filename });
      return reveal.call(this, target);
    };
    const cp = ComfyCubePreviewCatalog.prototype,
      snapshot = cp.snapshot;
    cp.snapshot = function (cube) {
      preview = this;
      return snapshot.call(this, cube);
    };
    const hostApi = api as typeof api & { apiURL(path: string): string };
    const nativeURL = hostApi.apiURL;
    hostApi.apiURL = function (path) {
      const url = nativeURL.call(this, path);
      if (recording && path.includes('filename=')) built.push(url);
      return url;
    };
    const format = h.getPreviewFormatParam,
      random = h.getRandParam;
    h.getPreviewFormatParam = function () {
      const v = format.call(this);
      if (recording) formats.push(v);
      return v;
    };
    h.getRandParam = function () {
      const v = random.call(this);
      if (recording) randoms.push(v);
      return v;
    };
    return {
      calls,
      readCube: () => {
        recording = true;
        try {
          return {
            outputs: preview?.snapshot(h.graph._nodes[0] as unknown as CubeNode).outputs ?? [],
            built,
            formats,
            randoms,
          };
        } finally {
          recording = false;
        }
      },
      release: () => {
        c.catalog = read;
        dest.reveal = reveal;
        cp.snapshot = snapshot;
        hostApi.apiURL = nativeURL;
        h.getPreviewFormatParam = format;
        h.getRandParam = random;
      },
    };
  });
  if (mode === 'cube')
    await importIntoBlank(
      page,
      'use "Artificial-Sweetener/Base-Cubes/Compatibility.cube" as Swatch',
    );
  // The job waits behind a held worker until the host has recorded its submission: a newer host
  // shows only the outputs of jobs it has recorded, and this job can finish before the reply.
  const scene = await withHeldNativeQueue(request, async (_running, _submit, release) => {
    const built = await page.evaluateHandle(async (mode) => {
      const { app } = await import('/scripts/app.js');
      const h = app as unknown as ImageHost;
      if (mode !== 'cube')
        await h.loadGraphData({ version: 0.4, nodes: [], links: [], groups: [], extra: {} });
      const add = (t: string, x: number, y: number) => {
        const n = window.LiteGraph!.createNode(t) as unknown as ImageNode;
        n.pos = [x, y];
        h.graph.add(n);
        return n;
      };
      const red = add('EmptyImage', 0, 0),
        blue = add('EmptyImage', 0, 270),
        pair = add('ImageBatch', 390, 130),
        save = add('SaveImage', 700, 100);
      for (const [node, color] of [
        [red, 0xff0000],
        [blue, 255],
      ] as const) {
        for (const [name, value] of [
          ['width', 96],
          ['height', 64],
          ['color', color],
        ] as const)
          node.widgets.find((w) => w.name === name)!.value = value;
      }
      (mode === 'cube' ? h.graph._nodes[0]! : red).connect(0, pair, 0);
      blue.connect(0, pair, 1);
      pair.connect(0, save, 0);
      h.canvas.centerOnNode(save);
      await h.queuePrompt(0, 1);
      return {
        h,
        save,
        files: () => h.nodeOutputs?.[String(save.id)]?.images?.map((x) => x.filename) ?? [],
      };
    }, mode);
    await release();
    return built;
  });
  // The native job has no bound of its own; the test's hang guard ends a run that never finishes.
  await expect(async () => {
    expect(await scene.evaluate((s) => s.files().length)).toBe(2);
  }).toPass();
  const files = await scene.evaluate((s) => s.files());
  const id = await scene.evaluate((s) => s.save.id);
  return {
    records,
    scene,
    files,
    root: page.locator('.lg-node[data-node-id="' + id + '"] .image-preview').first(),
  };
}

/** Sample the output pane through delayed delivery and an immediate return to the parked image. */
async function measureBatchSwitch(page: Page, files: string[]) {
  const pane = page.locator('.sc-output-workspace-pane');
  const image = pane.locator('img.sc-output-image');
  const filename = () =>
    image.evaluate((el: HTMLImageElement) => new URL(el.src).searchParams.get('filename'));
  const choose = async (position: number) => {
    await pane.getByRole('button', { name: 'Output image', exact: true }).click();
    await page.getByRole('option', { name: String(position), exact: true }).click();
    await expect.poll(filename).toBe(files[position - 1]);
  };
  await choose(2);
  await expect(image).toBeVisible();
  const monitor = await image.evaluateHandle(async (initial: HTMLImageElement) => {
    const base = '/extensions/SugarCubes/comfyui/ui/output_canvas/application/';
    const {
      CanvasImageDecodeScheduler,
    }: typeof import('../../../frontend/comfyui/ui/output_canvas/application/CanvasImageDecodeScheduler.js') =
      await import(base + 'CanvasImageDecodeScheduler.mjs');
    const scheduler = CanvasImageDecodeScheduler.prototype;
    const start = scheduler.start;
    let delayed = false;
    // Delay delivery to the presenter even when overview has already warmed the file cache.
    scheduler.start = function (input, callbacks) {
      if (delayed || input.role !== 'main' || input.preview)
        return start.call(this, input, callbacks);
      return start.call(this, input, {
        ...callbacks,
        ready(image) {
          delayed = true;
          void next()
            .then(next)
            .then(next)
            .then(() => callbacks.ready(image));
        },
      });
    };
    const root = initial.closest('.sc-output-viewport')!;
    const original = HTMLImageElement.prototype.decode;
    let frames = 0;
    let invalid = 0;
    let ticket = 0;
    const sequence: string[] = [];
    const decodes: string[] = [];
    const next = () => new Promise<void>((resolve) => requestAnimationFrame(() => resolve()));
    HTMLImageElement.prototype.decode = async function () {
      await original.call(this);
      const file = new URL(this.src).searchParams.get('filename');
      if (!file) return;
      decodes.push(file);
    };
    const sample = () => {
      const images = root.querySelectorAll<HTMLImageElement>('img.sc-output-image');
      const current = images[0];
      const box = current?.getBoundingClientRect();
      const name = current && new URL(current.src).searchParams.get('filename');
      frames++;
      if (
        images.length !== 1 ||
        !current?.complete ||
        !current.naturalWidth ||
        !name ||
        !current.isConnected ||
        !box?.width ||
        !box.height ||
        !current.style.transform ||
        getComputedStyle(current).visibility !== 'visible' ||
        getComputedStyle(current).opacity !== '1'
      )
        invalid++;
      if (name && sequence.at(-1) !== name) sequence.push(name);
      ticket = requestAnimationFrame(sample);
    };
    sample();
    return {
      async stop() {
        await next();
        await next();
        cancelAnimationFrame(ticket);
        scheduler.start = start;
        HTMLImageElement.prototype.decode = original;
        return {
          delayed,
          frames,
          invalid,
          sequence,
          decodes,
          reused: root.querySelector('img.sc-output-image') === initial,
        };
      },
    };
  });
  try {
    await choose(1);
    await choose(2);
  } catch (error) {
    await monitor.evaluate((m) => m.stop());
    throw error;
  }
  const result = await monitor.evaluate((m) => m.stop());
  expect(result.delayed).toBe(true);
  expect(result.invalid).toBe(0);
  expect(result.sequence).toEqual([files[1], files[0], files[1]]);
  expect(result.reused).toBe(true);
  return result;
}

test(
  'the second installed gallery image retains its reveal identity from the native button and context menu',
  { tag: '@browser' },
  async ({ loaded: page, request }, info) => {
    const { root, files, records, scene } = await gallery(page, request, 'vue');
    await expect(root.locator('img')).toHaveCount(2);
    const read = () => records.evaluate((r) => r.calls.slice());
    const rows: (Awaited<ReturnType<typeof read>>[number] | null | undefined)[] = [];
    const closeCanvas = async () => {
      await setting(page, 'SugarCubes.OutputCanvas.Visible', false);
      await scene.evaluate((s) => s.h.canvas.centerOnNode(s.save));
    };
    const switches: Awaited<ReturnType<typeof measureBatchSwitch>>[] = [];
    const capture = async (action: () => Promise<void>) => {
      const before = (await read()).length;
      await action();
      await expect
        .poll(async () => (await read()).length)
        .toBeGreaterThan(before)
        .catch(() => {});
      const all = await read();
      rows.push(all.length > before ? all.at(-1) : null);
      if (rows.length === 1 && rows[0]) switches.push(await measureBatchSwitch(page, files));
      await closeCanvas();
    };
    await root.hover();
    await capture(async () => {
      const b = root.getByRole('button', { name: 'Show in output canvas' }).nth(1);
      if (await b.count()) await b.click({ force: true });
    });
    await capture(async () => {
      const thumb = root.getByRole('button', { name: 'View image 2 of 2', exact: true });
      await thumb.click({ button: 'right', position: { x: 5, y: 5 } });
      const item = page.getByText('Show in output canvas', { exact: true }).last();
      if (await item.isVisible()) await item.click();
      else await page.keyboard.press('Escape');
    });
    await root.getByRole('button', { name: 'View image 1 of 2', exact: true }).first().click();
    await expect(root.locator('img')).toHaveCount(1);
    await capture(async () => {
      const b = root.getByRole('button', { name: 'Show in output canvas' }).first();
      if (await b.count()) await b.click({ force: true });
    });
    const matches = rows.map((r, i) => ({
      index: r?.target.batchIndex ?? null,
      file: r?.file === files[i === 2 ? 0 : 1],
    }));
    const outcome = {
      distinct: files[0] !== files[1],
      actions: matches,
      sameSecond: !!rows[0] && rows[0]?.target.itemId === rows[1]?.target.itemId,
      changedFirst: !!rows[2] && rows[0]?.target.itemId !== rows[2]?.target.itemId,
    };
    await observeInstalledBehavior(info, { files, rows, switches }, outcome);
    expect(
      outcome,
      'Both second-image actions identify the blue file and changing the image selects the original red file',
    ).toEqual({
      distinct: true,
      actions: [
        { index: 1, file: true },
        { index: 1, file: true },
        { index: 0, file: true },
      ],
      sameSecond: true,
      changedFirst: true,
    });
  },
);

test(
  'the native reveal button remains beside the original image toolbar through a real node resize',
  { tag: '@browser' },
  async ({ loaded: page, request }, info) => {
    const { root, scene } = await gallery(page, request, 'vue');
    await root.getByRole('button', { name: 'View image 2 of 2' }).click();
    await expect(root.locator('img')).toHaveCount(1);
    await root.hover();
    const states = [];
    for (const width of [360, 510]) {
      await scene.evaluate(({ h, save }, width) => {
        save.setSize([width, 330]);
        h.canvas.draw(true, true);
      }, width);
      if (states.length)
        await expect
          .poll(() =>
            root.evaluate(
              (el) =>
                el instanceof HTMLElement &&
                Math.abs(el.offsetWidth - Number(el.dataset.previousWidth)) > 8,
            ),
          )
          .toBe(true)
          .catch(() => {});
      await root.evaluate(
        () =>
          new Promise<void>((r) => requestAnimationFrame(() => requestAnimationFrame(() => r()))),
      );
      states.push(
        await root.evaluate((el) => {
          if (!(el instanceof HTMLElement)) throw Error('Expected an HTML gallery');
          const image = el.querySelector('img');
          const holder = image?.closest('button') ?? image?.parentElement;
          const btn = el.querySelector<HTMLElement>('[data-sc-image-reveal]');
          const actions = holder?.querySelector<HTMLElement>('.actions');
          const scale = el.getBoundingClientRect().width / el.offsetWidth;
          const a = actions?.getBoundingClientRect(),
            b = btn?.getBoundingClientRect(),
            r = holder?.getBoundingClientRect();
          el.dataset.previousWidth = String(el.offsetWidth);
          return {
            width: el.offsetWidth,
            scale,
            original: actions?.querySelector('button')?.ariaLabel ?? null,
            button: !!b,
            toolbar: !!a,
            gap: a && b ? (a.left - b.right) / scale : null,
            top: b && r ? (b.top - r.top) / scale : null,
            size: b ? b.width / scale : null,
          };
        }),
      );
    }
    const outcome = {
      resized: Math.abs(states[1]!.width - states[0]!.width) > 20,
      states: states.map((s) => ({
        toolbar: s.toolbar && !!s.original,
        button: s.button,
        gap: s.gap !== null && Math.abs(s.gap - 8) < 2,
        top: s.top !== null && Math.abs(s.top - 8) < 2,
        size: s.size !== null && Math.abs(s.size - 32) < 1,
      })),
    };
    await observeInstalledBehavior(info, states, outcome);
    expect(
      outcome,
      'The 32-pixel reveal control stays eight graph pixels from the native toolbar and the image top at both measured widths',
    ).toEqual({
      resized: true,
      states: [0, 1].map(() => ({ toolbar: true, button: true, gap: true, top: true, size: true })),
    });
  },
);

test('the Cube preview requests the installed format with the correct file and normalizes the native cache key', async ({
  loaded: page,
  request,
}, info) => {
  const { records } = await gallery(page, request, 'cube');
  const result = await records.evaluate((r) => r.readCube());
  const item = result.outputs[0]?.items[0];
  const built = result.built[0];
  const url = item ? new URL(item.url, page.url()) : null;
  const origin = built ? new URL(built, page.url()) : null;
  const raw = url ? await page.request.get(url.href) : null;
  const outcome = {
    file:
      !!url?.searchParams.get('filename') &&
      !!origin &&
      ['filename', 'subfolder', 'type'].every(
        (k) => url?.searchParams.get(k) === origin.searchParams.get(k),
      ),
    format: url?.searchParams.get('preview') ?? null,
    formatFromHost: result.formats.includes('&preview=webp;75'),
    cacheFromHost:
      !!origin &&
      result.randoms.some(
        (p) => p.startsWith('&rand=') && p.slice(6) === origin.searchParams.get('rand'),
      ),
    stable: !!url && !url.searchParams.has('rand'),
    response: raw?.status() ?? null,
    webp: (await raw?.body())?.subarray(8, 12).toString() === 'WEBP',
  };
  await observeInstalledBehavior(
    info,
    {
      built: result.built,
      formats: result.formats,
      randoms: result.randoms,
      final: item?.url,
      status: raw?.status(),
    },
    outcome,
  );
  expect(
    outcome,
    'The installed format and cache parameter survive URL construction; the stable file URL fetches the same encoded WebP without rand',
  ).toEqual({
    file: true,
    format: 'webp;75',
    formatFromHost: true,
    cacheFromHost: true,
    stable: true,
    response: 200,
    webp: true,
  });
});

test(
  'the installed legacy preview hover places the reveal button over the correct image at nonunit zoom',
  { tag: '@browser' },
  async ({ loaded: page, request }, info) => {
    const { scene, files } = await gallery(page, request, 'legacy');
    await expect
      .poll(() => scene.evaluate((s) => s.save.imgs?.length ?? 0))
      .toBe(2)
      .catch(() => {});
    const geometry = await scene.evaluate(({ h, save }) => {
      const c = h.canvas;
      c.ds.scale = 1.3;
      c.ds.offset[0] = 250 / 1.3 - save.pos[0]!;
      c.ds.offset[1] = 190 / 1.3 - save.pos[1]!;
      c.draw(true, true);
      const cell = save.imageRects?.[1];
      const r = c.canvas.getBoundingClientRect();
      if (!cell) return { scale: c.ds.scale, cell: null };
      const x = r.left + (save.pos[0]! + cell[0]! + c.ds.offset[0]!) * c.ds.scale,
        y = r.top + (save.pos[1]! + cell[1]! + c.ds.offset[1]!) * c.ds.scale;
      return {
        scale: c.ds.scale,
        cell,
        point: { x: x + (cell[2]! * c.ds.scale) / 2, y: y + (cell[3]! * c.ds.scale) / 2 },
        expected: { x: x + 8, y: y + 8 },
        file: save.imgs?.[1]?.src,
      };
    });
    if (geometry.point) {
      await page.mouse.move(geometry.point.x, geometry.point.y);
      await scene.evaluate((s) => s.h.canvas.draw(true, true));
    }
    const button = page.locator('.sc-image-reveal-legacy');
    await expect(button)
      .toBeVisible()
      .catch(() => {});
    const box = await button
      .first()
      .boundingBox()
      .catch(() => null);
    await page.mouse.move(218, 197);
    await scene.evaluate((s) => s.h.canvas.draw(true, true));
    await expect(button)
      .toHaveCount(0)
      .catch(() => {});
    const outcome = {
      zoom: geometry.scale,
      second:
        !!geometry.file &&
        new URL(geometry.file, page.url()).searchParams.get('filename') === files[1],
      x: !!box && !!geometry.expected && Math.abs(box.x - geometry.expected.x) < 1.5,
      y: !!box && !!geometry.expected && Math.abs(box.y - geometry.expected.y) < 1.5,
      released: (await button.count()) === 0,
    };
    await observeInstalledBehavior(info, { geometry, box, files }, outcome);
    expect(
      outcome,
      'At zoom 1.3 the native second image owns a reveal action eight screen pixels inside its bounds until the pointer leaves',
    ).toEqual({ zoom: 1.3, second: true, x: true, y: true, released: true });
  },
);
