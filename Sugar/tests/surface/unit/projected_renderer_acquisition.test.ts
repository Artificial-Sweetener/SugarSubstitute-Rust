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
/** Prove projected native mounts always acquire their own lifecycle-safe component boundary. */
import { afterEach, expect, jest, test } from '@jest/globals';
import type { NativeNodeCardRenderer } from '../../../frontend/comfyui/ui/surface/NativeNodeCardRenderer.js';
import type { ComfyVueRuntime } from '../../../frontend/comfyui/ui/surface/ComfyRuntimeModuleLoader.js';

const projectedComponent = { __name: 'LGraphNode' };
const loadComponent = jest.fn(async () => projectedComponent);
const loadRuntime = jest.fn<() => Promise<ComfyVueRuntime>>();
const runtime: ComfyVueRuntime = {
  h: () => ({}),
  render: () => undefined,
  extractVueNodeData: () => ({}),
  requestSlotLayoutSync: () => undefined,
  loadNodeMenu: async () => () => undefined,
};
jest.unstable_mockModule(
  '../../../frontend/comfyui/ui/surface/ComfyRuntimeModuleLoader.js',
  () => ({
    loadComfyNativeNodeComponent: loadComponent,
    loadComfyVueRuntime: loadRuntime,
  }),
);
loadRuntime.mockResolvedValue(runtime);
const { CubeSurfaceRendererLifecycle } = await import(
  '../../../frontend/comfyui/ui/surface/CubeSurfaceRendererLifecycle.js'
);

/** Model a separate installed frontend document for each immutable asset lifetime. */
function applicationDocument(): Document {
  const application = document.implementation.createHTMLDocument();
  const entry = application.createElement('script');
  entry.src = 'http://localhost/assets/index-fixture.js';
  application.head.append(entry);
  return application;
}

/** Mount another Vue application where the page showed the previous one. */
function replaceApplication(application: Document): void {
  const root = application.getElementById('vue-app') ?? application.createElement('div');
  root.id = 'vue-app';
  Reflect.set(root, '__vue_app__', { _context: {} });
  application.body.append(root);
}

afterEach(() => {
  document.body.replaceChildren();
  loadComponent.mockReset();
  loadComponent.mockResolvedValue(projectedComponent);
  loadRuntime.mockReset();
  loadRuntime.mockResolvedValue(runtime);
});

test('acquires the projection component even when a live graph node is already mounted', async () => {
  const application = applicationDocument();
  const root = application.createElement('div');
  root.id = 'vue-app';
  Reflect.set(root, '__vue_app__', { _context: {} });
  Reflect.set(root, '_vnode', { type: { __name: 'LGraphNode' } });
  application.body.append(root);
  const lifecycle = new CubeSurfaceRendererLifecycle({ document: application, logger: console });
  const renderer = await lifecycle.getRenderer();
  expect(loadComponent).toHaveBeenCalledTimes(1);
  expect(loadComponent).toHaveBeenCalledWith(application);
  expect(await lifecycle.getRenderer()).toBe(renderer);
  lifecycle.release();
  expect(await lifecycle.getRenderer()).not.toBe(renderer);
  expect(loadComponent).toHaveBeenCalledTimes(1);
  lifecycle.dispose();
});

/** Reject one request without retaining that failure as the renderer's permanent state. */
test('coalesces renderer acquisition and retries after a failed request', async () => {
  const renderer: NativeNodeCardRenderer = {
    mount: () => ({ refresh: () => undefined, unmount: () => undefined }),
    dispose: jest.fn(),
  };
  const failure = new TypeError('Failed to fetch');
  const createRenderer = jest
    .fn<() => Promise<typeof renderer>>()
    .mockRejectedValueOnce(failure)
    .mockResolvedValue(renderer);
  const lifecycle = new CubeSurfaceRendererLifecycle({
    document: applicationDocument(),
    logger: console,
    createRenderer,
  });
  const first = lifecycle.getRenderer();
  expect(lifecycle.getRenderer()).toBe(first);
  await expect(first).rejects.toBe(failure);
  expect(await lifecycle.getRenderer()).toBe(renderer);
  expect(createRenderer).toHaveBeenCalledTimes(2);
  lifecycle.dispose();
});

/** Permit the Vue dependency to recover independently of component acquisition. */
test('a failed Vue runtime stays failed until its application is replaced, then is kept', async () => {
  const failure = new TypeError('Failed to fetch');
  const doc = applicationDocument();
  loadRuntime.mockRejectedValueOnce(failure);
  const lifecycle = new CubeSurfaceRendererLifecycle({
    document: doc,
    logger: console,
  });
  const first = lifecycle.getRuntime();
  expect(lifecycle.getRuntime()).toBe(first);
  await expect(first).rejects.toBe(failure);
  await expect(lifecycle.getRuntime()).rejects.toBe(failure);
  expect(loadRuntime).toHaveBeenCalledTimes(1);
  replaceApplication(doc);
  expect(await lifecycle.getRuntime()).toBe(runtime);
  expect(await lifecycle.getRuntime()).toBe(runtime);
  expect(loadRuntime).toHaveBeenCalledTimes(2);
  lifecycle.dispose();
});
test('two renderers share one runtime and retire a replaced store once', async () => {
  const doc = applicationDocument();
  const root = doc.createElement('div');
  root.id = 'vue-app';
  doc.body.append(root);
  const stores = new Map([['nodeData', {}]]);
  Reflect.set(root, '__vue_app__', {
    _context: {},
    config: { globalProperties: { $pinia: { _s: stores } } },
  });
  const dispose = jest.fn();
  const old = { ...runtime, requestSlotLayoutSync: Object.assign(jest.fn(), { dispose }) };
  loadRuntime.mockResolvedValueOnce(old);
  const left = new CubeSurfaceRendererLifecycle({ document: doc, logger: console });
  const right = new CubeSurfaceRendererLifecycle({ document: doc, logger: console });
  const [a, b] = await Promise.all([left.getRuntime(), right.getRuntime()]);
  expect(a).toBe(b);
  expect(loadRuntime).toHaveBeenCalledTimes(1);
  left.dispose();
  await Promise.resolve();
  expect(dispose).not.toHaveBeenCalled();
  stores.set('nodeData', {});
  expect(right.superseded).toBe(true);
  expect(await right.getRuntime()).toBe(runtime);
  expect(dispose).toHaveBeenCalledTimes(1);
  expect(await right.getRuntime()).toBe(runtime);
  expect(loadRuntime).toHaveBeenCalledTimes(2);
  right.dispose();
});

test('a pending runtime cannot commit after its application is replaced', async () => {
  const doc = applicationDocument();
  const lifecycle = new CubeSurfaceRendererLifecycle({ document: doc, logger: console });
  const dispose = jest.fn();
  let release!: (value: ComfyVueRuntime) => void;
  loadRuntime.mockReturnValueOnce(
    new Promise((resolve) => {
      release = resolve;
    }),
  );
  const obsolete = lifecycle.getRuntime();
  replaceApplication(doc);
  release({ ...runtime, requestSlotLayoutSync: Object.assign(jest.fn(), { dispose }) });
  await expect(obsolete).rejects.toThrow(/superseded/);
  expect(dispose).toHaveBeenCalledTimes(1);
  expect(await lifecycle.getRuntime()).toBe(runtime);
  expect(loadRuntime).toHaveBeenCalledTimes(2);
  lifecycle.dispose();
});
