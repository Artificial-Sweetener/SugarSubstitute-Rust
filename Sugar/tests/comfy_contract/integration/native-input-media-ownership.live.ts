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
import { expect, test } from '../support/LiveComfy.js';
import { setting, waitForWorkflowRestore } from '../support/NativeWorkflow.js';
import { observeInstalledBehavior } from '../support/InstalledObservation.js';
import type { ComfyNode } from '../../../frontend/comfyui/ui/types/graph.js';

interface Loader extends ComfyNode {
  id: number;
  pos: [number, number];
  imgs: HTMLImageElement[];
  animatedImages: HTMLImageElement[];
  size: [number, number];
  setSize(s: [number, number]): void;
  widgets: { name: string; value: unknown; type: string; callback?(value: unknown): void }[];
}
interface Host {
  graph: { _nodes: Loader[]; add(n: Loader): void; remove(n: Loader): void; serialize(): unknown };
  canvas: { centerOnNode(n: Loader): void };
  loadGraphData(data: unknown): Promise<void>;
}
const media = [
  [
    'compat-native-red.png',
    'image/png',
    'iVBORw0KGgoAAAANSUhEUgAAAAMAAAACCAIAAAASFvFNAAAAEElEQVR4nGO4IyAJQQxwFgBB0gYfIIibRQAAAABJRU5ErkJggg==',
  ],
  [
    'compat-native-blue.png',
    'image/png',
    'iVBORw0KGgoAAAANSUhEUgAAAAMAAAACCAIAAAASFvFNAAAAEElEQVR4nGPgi7oKQQxwFgBFtgdvVNYbugAAAABJRU5ErkJggg==',
  ],
  [
    'compat-native-moving.gif',
    'image/gif',
    'R0lGODlhAwACAIEAANIQGgAAAAAAAAAAACH/C05FVFNDQVBFMi4wAwEAAAAh+QQACgAAACwAAAAAAwACAAAIBgABCBwYEAAh+QQBCgABACwAAAAAAwACAIEOWtUAAAAAAAAAAAAIBgABCBwYEAA7',
  ],
] as const;
async function loadMedia(page: Page, request: APIRequestContext, animated = false) {
  await waitForWorkflowRestore(page);
  await setting(page, 'Comfy.VueNodes.Enabled', true);
  const names: string[] = [];
  for (const [name, mimeType, base64] of animated ? [media[0], media[2]] : media.slice(0, 2)) {
    const response = await request.post('/upload/image', {
      multipart: {
        image: { name, mimeType, buffer: Buffer.from(base64, 'base64') },
        overwrite: 'true',
      },
    });
    await expect(response).toBeOK();
    names.push(((await response.json()) as { name: string }).name);
  }
  const ids = await page.evaluate(async (names) => {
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
    for (const [i, file] of names.entries()) {
      const n = window.LiteGraph!.createNode('LoadImage') as unknown as Loader;
      n.pos = [230 + 330 * i, 200];
      h.graph.add(n);
      const w = n.widgets.find((w) => w.name === 'image')!;
      w.value = file;
      w.callback?.(file);
      if (!i) h.canvas.centerOnNode(n);
    }
    await h.loadGraphData(JSON.parse(JSON.stringify(h.graph.serialize())));
    return h.graph._nodes.map((n) => n.id);
  }, names);
  for (const id of ids)
    await expect
      .poll(
        () =>
          page
            .locator('.lg-node[data-node-id="' + id + '"] img')
            .first()
            .evaluate((img: HTMLImageElement) => img.naturalWidth)
            .catch(() => 0),
        { timeout: 9000 },
      )
      .toBe(3);
  return ids;
}
test('a native media replacement hides only its own decoded image and restores both cards', async ({
  loaded: page,
  request,
}, info) => {
  const ids = await loadMedia(page, request);
  const state = await page.evaluate(async (ids) => {
    const url = '/extensions/SugarCubes/comfyui/ui/surface/NativeNodeMediaPresentation.js';
    const {
      NativeNodeMediaReplacement,
    }: typeof import('../../../frontend/comfyui/ui/surface/NativeNodeMediaPresentation.js') =
      await import(url);
    const roots = ids.map(
      (id) => document.querySelector<HTMLElement>('.lg-node[data-node-id="' + id + '"]')!,
    );
    const sample = () =>
      roots.map((root) => {
        const img = root.querySelector('img')!;
        const bitmap = document.createElement('canvas');
        const ctx = bitmap.getContext('2d')!;
        ctx.drawImage(img, 0, 0);
        return {
          file: new URL(img.currentSrc).searchParams.get('filename'),
          visible: img.checkVisibility(),
          color: [...ctx.getImageData(0, 0, 1, 1).data].slice(0, 3),
        };
      });
    const before = sample(),
      lease = new NativeNodeMediaReplacement(roots[0]!);
    const during = sample();
    lease.dispose();
    return { before, during, after: sample() };
  }, ids);
  const actual = {
    files: state.before.map((s) => s.file),
    colors: state.before.map((s) => s.color),
    visible: [state.before, state.during, state.after].map((rows) => rows.map((s) => s.visible)),
    restored: JSON.stringify(state.before) === JSON.stringify(state.after),
  };
  await observeInstalledBehavior(info, state, actual);
  expect(
    actual,
    'S141: only the red native image is hidden; both decoded images and their identities survive replacement and release',
  ).toEqual({
    files: [media[0][0], media[1][0]],
    colors: [
      [220, 16, 25],
      [14, 90, 213],
    ],
    visible: [
      [true, true],
      [false, true],
      [true, true],
    ],
    restored: true,
  });
});
test('a newer decoded native preview survives a host image update during suppression', async ({
  loaded: page,
  request,
}, info) => {
  const ids = await loadMedia(page, request);
  const actual = await page.evaluate(async () => {
    const { app } = await import('/scripts/app.js');
    const [target, other] = (app as unknown as Host).graph._nodes;
    const url = '/extensions/SugarCubes/comfyui/ui/graph/ComfyNodePreviewMedia.js';
    const {
      withHiddenNodePreviewMedia,
      nativeNodePreviewImages,
    }: typeof import('../../../frontend/comfyui/ui/graph/ComfyNodePreviewMedia.js') = await import(
      url
    );
    const old = target!.imgs,
      newer = other!.imgs;
    const file = (images: unknown[]) =>
      images[0] instanceof HTMLImageElement
        ? new URL(images[0].currentSrc).searchParams.get('filename')
        : null;
    const suppressed = withHiddenNodePreviewMedia(target!, () => {
      const empty = nativeNodePreviewImages(target!).length === 0;
      target!.imgs = newer;
      return empty;
    });
    return {
      old: file(old),
      newer: file(newer),
      suppressed,
      current: file(nativeNodePreviewImages(target!)),
      identical: target!.imgs === newer,
      otherPreserved: other!.imgs === newer,
    };
  });
  await observeInstalledBehavior(info, { ids, ...actual }, actual);
  expect(
    actual,
    'P20: an incoming decoded image supersedes the retired native preview even when it arrives during the projected draw',
  ).toEqual({
    old: media[0][0],
    newer: media[1][0],
    suppressed: true,
    current: media[1][0],
    identical: true,
    otherPreserved: true,
  });
});
test('still and animated native media retain the authored height of the painted legacy card', async ({
  loaded: page,
  request,
}, info) => {
  const ids = await loadMedia(page, request, true);
  const state = await page.evaluate(async () => {
    const { app } = await import('/scripts/app.js');
    const h = app as unknown as Host;
    const base = '/extensions/SugarCubes/comfyui/ui/surface/';
    const {
      ComfyLiteGraphNodeCardRenderer,
    }: typeof import('../../../frontend/comfyui/ui/surface/ComfyLiteGraphNodeCardRenderer.js') =
      await import(base + 'ComfyLiteGraphNodeCardRenderer.js');
    const {
      measureCubeFaceNodeBodyHeight,
    }: typeof import('../../../frontend/comfyui/ui/surface/CubeFaceNodeMeasurement.js') =
      await import(base + 'CubeFaceNodeMeasurement.js');
    const options = {
      document,
      canvasRenderer: h.canvas as unknown as ConstructorParameters<
        typeof ComfyLiteGraphNodeCardRenderer
      >[0]['canvasRenderer'],
      titleHeight: 30,
      devicePixelRatio: () => 1,
    };
    const renderer = new ComfyLiteGraphNodeCardRenderer(options);
    const results = [];
    for (const [i, node] of h.graph._nodes.entries()) {
      const images = node.imgs;
      const file = new URL(images[0]!.currentSrc).searchParams.get('filename');
      if (i === 1) {
        node.animatedImages = images;
        node.imgs = [];
      }
      node.setSize([290, i === 0 ? 340 : 390]);
      const body = node.size[1];
      const t = document.createElement('div');
      t.style.width = '290px';
      document.body.append(t);
      const m = renderer.mount(t, node);
      const painted = t.querySelector('canvas');
      const measured = measureCubeFaceNodeBodyHeight(node);
      results.push({ file, body, measured, painted: painted?.height ?? null });
      m.unmount();
      t.remove();
    }
    renderer.dispose();
    return results;
  });
  const actual = state.map((x) => ({
    file: x.file,
    body: x.body,
    measured: x.measured,
    painted: x.painted,
  }));
  await observeInstalledBehavior(info, { ids, state }, actual);
  expect(
    actual,
    'S46: the drawn native still and animated preview each reserve the full authored body plus the 30px title',
  ).toEqual([
    { file: media[0][0], body: 340, measured: 340, painted: 370 },
    { file: media[2][0], body: 390, measured: 390, painted: 420 },
  ]);
});
test('two mounted projections share the native loader controls until the last projection releases', async ({
  loaded: page,
  request,
}, info) => {
  const ids = await loadMedia(page, request);
  const state = await page.evaluate(async () => {
    const { app } = await import('/scripts/app.js');
    const h = app as unknown as Host;
    const node = h.graph._nodes[0]!;
    const base = '/extensions/SugarCubes/comfyui/ui/';
    const {
      InputLoaderPresentation,
    }: typeof import('../../../frontend/comfyui/ui/input_canvas/infrastructure/InputLoaderPresentation.js') =
      await import(base + 'input_canvas/infrastructure/InputLoaderPresentation.js');
    const {
      isNativeWidgetPresented,
    }: typeof import('../../../frontend/comfyui/ui/surface/NativeWidgetPresentation.js') =
      await import(base + 'surface/NativeWidgetPresentation.js');
    const {
      isNativeNodeMediaPresented,
    }: typeof import('../../../frontend/comfyui/ui/surface/NativeNodeMediaPresentation.js') =
      await import(base + 'surface/NativeNodeMediaPresentation.js');
    const {
      ComfyLiteGraphNodeCardRenderer,
    }: typeof import('../../../frontend/comfyui/ui/surface/ComfyLiteGraphNodeCardRenderer.js') =
      await import(base + 'surface/ComfyLiteGraphNodeCardRenderer.js');
    const renderer = new ComfyLiteGraphNodeCardRenderer({
      document,
      canvasRenderer: h.canvas as unknown as ConstructorParameters<
        typeof ComfyLiteGraphNodeCardRenderer
      >[0]['canvasRenderer'],
      titleHeight: 30,
    });
    const roots = [0, 1].map(() => {
      const t = document.createElement('div');
      t.style.width = '290px';
      document.body.append(t);
      return t;
    });
    const mounts = roots.map((root) => renderer.mount(root, node));
    const fields = [
      node.widgets.find((w) => w.name === 'image')!,
      node.widgets.find((w) => w.type === 'image_upload' || w.type === 'button')!,
    ];
    const inspect = () => ({
      widgets: fields.map((w) => isNativeWidgetPresented(w)),
      media: roots.map(isNativeNodeMediaPresented),
      value: fields[0]?.value,
      canvases: roots.filter((r) => r.querySelector('canvas')).length,
    });
    const before = inspect();
    const leases = roots.map((root) => new InputLoaderPresentation(node, root, ['image']));
    const both = inspect();
    leases[0]!.dispose();
    mounts[0]!.unmount();
    const remaining = inspect();
    leases[1]!.dispose();
    const restored = inspect();
    const data = h.graph.serialize() as { nodes: { id: number; widgets_values: unknown[] }[] };
    const saved = data.nodes.find((n) => String(n.id) === String(node.id))?.widgets_values[0];
    renderer.dispose();
    roots.forEach((r) => r.remove());
    return {
      before,
      both,
      remaining,
      restored,
      saved,
      identities: fields.every((w) => node.widgets.includes(w)),
    };
  });
  const stages = [state.before, state.both, state.remaining, state.restored];
  const actual = {
    widgets: stages.map((x) => x.widgets),
    media: stages.map((x) => x.media),
    values: stages.map((x) => x.value),
    canvases: stages.map((x) => x.canvases),
    saved: state.saved,
    identities: state.identities,
  };
  await observeInstalledBehavior(info, { ids, state }, actual);
  expect(
    actual,
    'loader-control-lease: the last native projection restores both original field objects and the filename, while each media suppression ends with its own projection',
  ).toEqual({
    widgets: [
      [true, true],
      [false, false],
      [false, false],
      [true, true],
    ],
    media: [
      [true, true],
      [false, false],
      [true, false],
      [true, true],
    ],
    values: Array(4).fill(media[0][0]),
    canvases: [2, 2, 1, 1],
    saved: media[0][0],
    identities: true,
  });
});

for (const later of [false, true]) {
  const name = later
    ? 'a later native loader removal handler survives release of the SugarCubes binding'
    : 'native loader removal forwards the existing callback and disposes its exact input binding';
  test(name, async ({ loaded: page }, info) => {
    await waitForWorkflowRestore(page);
    const actual = await page.evaluate(async (later) => {
      const { app } = await import('/scripts/app.js');
      const h = app as unknown as Host;
      await h.loadGraphData({ version: 0.4, nodes: [], links: [], groups: [], extra: {} });
      const url =
        '/extensions/SugarCubes/comfyui/ui/input_canvas/infrastructure/ComfyInputBindings.js';
      const {
        ComfyInputBindings,
      }: typeof import('../../../frontend/comfyui/ui/input_canvas/infrastructure/ComfyInputBindings.js') =
        await import(url);
      const proto = ComfyInputBindings.prototype,
        get = proto.get;
      const captured: {
        owner?: InstanceType<typeof ComfyInputBindings>;
        node?: ComfyNode;
        original?: ComfyNode['onRemoved'];
        replacement?: ComfyNode['onRemoved'];
      } = {};
      let called = 0,
        laterCalled = 0,
        receiver = false,
        disposed = 0;
      proto.get = function (node, loader) {
        if (captured.node || node.type !== 'LoadImage') return get.call(this, node, loader);
        captured.node = node;
        captured.owner = this;
        const previous = node.onRemoved;
        captured.original = function (this: ComfyNode, ...args: unknown[]) {
          called++;
          receiver = this === node;
          return typeof previous === "function" ? previous.apply(this, args) : undefined;
        };
        node.onRemoved = captured.original;
        const binding = get.call(this, node, loader);
        const dispose = binding.dispose;
        binding.dispose = function () {
          disposed++;
          return dispose.call(this);
        };
        return binding;
      };
      try {
        await h.loadGraphData({
          version: 0.4,
          last_node_id: 3,
          last_link_id: 0,
          links: [],
          groups: [],
          extra: {},
          nodes: [
            {
              id: 3,
              type: 'LoadImage',
              pos: [300, 200],
              size: [280, 320],
              flags: {},
              order: 0,
              mode: 0,
              inputs: [],
              outputs: [
                { name: 'IMAGE', type: 'IMAGE', links: null },
                { name: 'MASK', type: 'MASK', links: null },
              ],
              properties: {},
              widgets_values: ['compat-native-red.png'],
            },
          ],
        });
      } finally {
        proto.get = get;
      }
      const node = h.graph._nodes.find((n) => n.type === 'LoadImage')!;
      const installed = captured.node === node && node.onRemoved !== captured.original;
      if (later) {
        captured.replacement = function (this: ComfyNode) {
          laterCalled++;
          receiver = this === node;
        };
        node.onRemoved = captured.replacement;
        captured.owner?.clear();
      }
      const retained = later ? node.onRemoved === captured.replacement : true;
      h.graph.remove(node);
      const after = node.onRemoved === (later ? captured.replacement : captured.original);
      const disposedOnRemoval = disposed;
      captured.owner?.clear();
      return {
        installed,
        retained,
        called,
        laterCalled,
        receiver,
        disposed,
        disposedOnRemoval,
        restored: after,
        removed: !h.graph._nodes.includes(node),
      };
    }, later);
    await observeInstalledBehavior(info, actual, actual);
    expect(
      actual,
      later
        ? 'S47-replacement: an independently installed later onRemoved survives binding shutdown and is called once with its native receiver'
        : 'S47: graph.remove calls the pre-existing handler once on the native loader and releases exactly one binding',
    ).toEqual({
      installed: true,
      retained: true,
      called: later ? 0 : 1,
      laterCalled: later ? 1 : 0,
      receiver: true,
      disposed: 1,
      disposedOnRemoval: 1,
      restored: true,
      removed: true,
    });
  });
}
