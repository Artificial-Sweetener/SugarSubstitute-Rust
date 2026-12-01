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
import {
  availableComfyApplicationGraph,
  graphFromComfyApplicationRecord,
  nullableComfyApplicationGraph,
} from '../../../frontend/comfyui/ui/core/ComfyApplicationGraph.js';
import { checkedComfyApplicationCanvasOr } from '../../../frontend/comfyui/ui/core/ComfyApplicationCanvas.js';
import { comfyDrawingElement } from '../../../frontend/comfyui/ui/graph/ComfyDrawingSurface.js';
import { describe, expect, test, beforeEach, jest } from '@jest/globals';
import { ComfyAdapter } from '../../../frontend/comfyui/ui/core/ComfyAdapter.js';
import type { HostToast, HostWindow } from '../../../frontend/comfyui/ui/core/ComfyAdapter.js';
import type { ComfyApplication, ComfyHostApi } from '../../../frontend/comfyui/ui/types/graph.js';
import { CubeLibraryApi } from '../../../frontend/comfyui/ui/core/CubeLibraryApi.js';
import { EventBus } from '../../../frontend/comfyui/ui/core/EventBus.js';
import { StorageService } from '../../../frontend/comfyui/ui/core/StorageService.js';
import { ToastService } from '../../../frontend/comfyui/ui/core/ToastService.js';
import { createComfyRendererModeChangeSource } from '../../../frontend/comfyui/ui/core/ComfyRendererMode.js';

describe('core services', () => {
  beforeEach(() => {
    localStorage.clear();
    delete window.app;
    delete window.api;
  });

  test('EventBus emits payloads', () => {
    const bus = new EventBus();
    let received: unknown = null;
    bus.on('demo', (value) => {
      received = value;
    });
    bus.emit('demo', { ok: true });
    expect(received).toEqual({ ok: true });
  });

  test('StorageService reads and writes lists and sets', () => {
    const storage = new StorageService({ getStorage: () => localStorage });
    storage.writeList('list', ['a', null, 'b']);
    expect(storage.readList('list')).toEqual(['a', 'b']);

    storage.writeSet('set', new Set(['x', '', 'y']));
    expect(Array.from(storage.readSet('set'))).toEqual(['x', 'y']);
  });

  test('ToastService forwards to toast adapter', () => {
    const calls: Parameters<HostToast['add']>[0][] = [];
    const adapter = {
      getToast: () => ({ add: (payload: Parameters<HostToast['add']>[0]) => calls.push(payload) }),
    };
    const toast = new ToastService(adapter);
    toast.push('success', 'Saved', 'done');
    expect(calls).toHaveLength(1);
    expect(calls[0].summary).toBe('Saved');
  });

  test('ToastService routes fallback errors through dialogs instead of browser alert', () => {
    const consoleRef = { error: jest.fn() };
    const browserAlert = jest.fn();
    const dialogAlert = jest.fn(() => Promise.resolve(true));
    const toast = new ToastService(
      {
        getToast: () => null,
        getConsole: () => consoleRef,
        getAlert: () => browserAlert,
      },
      { dialogs: { alert: dialogAlert } },
    );

    toast.push('error', 'Create failed', 'Unable to serialize the current graph.');

    expect(consoleRef.error).toHaveBeenCalledWith(
      'Create failed: Unable to serialize the current graph.',
    );
    expect(dialogAlert).toHaveBeenCalledWith({
      title: 'Create failed',
      message: ['Unable to serialize the current graph.'],
      confirmLabel: 'OK',
    });
    expect(browserAlert).not.toHaveBeenCalled();
  });

  test('the primary canvas skips the root graph getter until the application canvas is absent', () => {
    const primary = { id: 'primary' };
    const fallback = { id: 'graph-canvas' };
    let current: typeof primary | undefined = primary;
    const reads: string[] = [];
    const app = {
      get canvas() {
        reads.push('canvas');
        return current;
      },
      get graph() {
        reads.push('graph');
        return {
          get canvas() {
            reads.push('graph canvas');
            return fallback;
          },
        };
      },
    } as ComfyApplication;
    const adapter = new ComfyAdapter({ app });
    expect(adapter.getCanvas()).toBe(primary);
    expect(reads).toEqual(['canvas']);
    current = undefined;
    reads.length = 0;
    expect(adapter.getCanvas()).toBe(fallback);
    expect(reads).toEqual(['canvas', 'graph', 'graph canvas']);
  });

  test('ComfyAdapter resolves app and api after construction', () => {
    const hostWindow = window as HostWindow;
    const adapter = new ComfyAdapter({ window: hostWindow });
    const graph = {};
    const canvas = {};
    const api: ComfyHostApi = {};

    hostWindow.app = { graph, canvas } as ComfyApplication;
    hostWindow.api = api;

    expect(adapter.getApp()).toBe(hostWindow.app);
    expect(adapter.getGraph()).toBe(graph);
    expect(adapter.getCanvas()).toBe(canvas);
    expect(adapter.getApi()).toBe(api);
  });

  test('ComfyAdapter reads renderer state from Comfy settings before stale LiteGraph state', () => {
    const getSettingValue = jest.fn(() => true);
    const app = { ui: { settings: { getSettingValue } } } as unknown as ComfyApplication;
    const liteGraph = { vueNodesMode: false } as LiteGraphHost;
    const adapter = new ComfyAdapter({ app, liteGraph });

    expect(adapter.getNodeRenderer()).toBe('vue');
    expect(getSettingValue).toHaveBeenCalledWith('Comfy.VueNodes.Enabled');
  });

  test('ComfyAdapter falls back to mounted Nodes 2 cards when settings are unavailable', () => {
    const element = document.createElement('article');
    element.className = 'lg-node';
    element.dataset.nodeId = '1';
    document.body.append(element);
    const adapter = new ComfyAdapter({
      document,
      liteGraph: { vueNodesMode: false } as LiteGraphHost,
    });

    expect(adapter.getNodeRenderer()).toBe('vue');
    element.remove();
  });

  test('renderer mode changes follow committed Comfy settings and unsubscribe cleanly', async () => {
    const settings = new EventTarget();
    const source = createComfyRendererModeChangeSource({ ui: { settings } });
    const listener = jest.fn();
    const unsubscribe = source.subscribe(listener);

    settings.dispatchEvent(new CustomEvent('Comfy.VueNodes.Enabled.change'));
    await Promise.resolve();
    expect(listener).toHaveBeenCalledTimes(1);

    unsubscribe();
    settings.dispatchEvent(new CustomEvent('Comfy.VueNodes.Enabled.change'));
    await Promise.resolve();
    expect(listener).toHaveBeenCalledTimes(1);
  });

  test('renderer listeners read the value committed after host dispatch and cancel queued notifications', async () => {
    const settings = new EventTarget();
    let enabled = true;
    const observed: boolean[] = [];
    const source = createComfyRendererModeChangeSource({ ui: { settings } });
    const unsubscribe = source.subscribe(() => observed.push(enabled));
    settings.dispatchEvent(new CustomEvent('Comfy.VueNodes.Enabled.change'));
    enabled = false;
    await Promise.resolve();
    expect(observed).toEqual([false]);
    settings.dispatchEvent(new CustomEvent('Comfy.VueNodes.Enabled.change'));
    unsubscribe();
    await Promise.resolve();
    expect(observed).toEqual([false]);
  });

  test('CubeLibraryApi wraps fetch responses', async () => {
    const api = new CubeLibraryApi({
      getApi: () => ({
        fetchApi: async () => ({
          json: async () => ({ ok: true }),
        }),
      }),
    });
    const result = await api.list();
    expect(result.data).toEqual({ ok: true });
  });

  test('CubeLibraryApi exposes revision routes', async () => {
    const requests: Array<{ url: string; options: RequestInit | undefined }> = [];
    const api = new CubeLibraryApi({
      getApi: () => ({
        fetchApi: async (url: string, options?: RequestInit) => {
          requests.push({ url, options });
          return { json: async () => ({ ok: true }) };
        },
      }),
    });

    await api.listRevisions('Artificial-Sweetener/Base-Cubes/text to image.cube');
    await api.loadRevision(JSON.stringify({ cube_id: 'cube-a', revision_ref: 'abc123' }), {
      headers: { 'Content-Type': 'application/json' },
    });

    expect(requests).toHaveLength(2);
    expect(requests[0].url).toBe(
      '/sugarcubes/revisions?cube_id=Artificial-Sweetener%2FBase-Cubes%2Ftext%20to%20image.cube',
    );
    expect(requests[1].url).toBe('/sugarcubes/load_revision');
    expect(requests[1]!.options?.method).toBe('POST');
  });
});

test('the drawing element follows native replacement and detachment on each read', () => {
  const first = document.createElement('canvas');
  const next = document.createElement('canvas');
  let current: HTMLCanvasElement | undefined = first;
  let reads = 0;
  const host = {
    get canvas() {
      reads++;
      return current;
    },
  };
  expect(comfyDrawingElement(host)).toBe(first);
  current = next;
  expect(comfyDrawingElement(host)).toBe(next);
  current = undefined;
  expect(comfyDrawingElement(host)).toBeUndefined();
  expect(comfyDrawingElement(null)).toBeUndefined();
  expect(reads).toBe(3);
});

test('raw integration graph access checks the application before reading its current graph', () => {
  let reads = 0;
  const original = {
    get graph(): never {
      throw new Error('stale graph');
    },
  };
  for (const graph of [0, false, undefined, null, {}]) {
    reads = 0;
    expect(graphFromComfyApplicationRecord(() => (++reads === 1 ? original : { graph }))).toBe(
      graph,
    );
    expect(reads).toBe(2);
  }
  reads = 0;
  expect(graphFromComfyApplicationRecord(() => (++reads === 1 ? null : original))).toBeNull();
  expect(reads).toBe(1);
  reads = 0;
  expect(() => graphFromComfyApplicationRecord(() => (++reads === 1 ? original : null))).toThrow(
    TypeError,
  );
});

test('workflow graph defaults retain their original missing and falsy forms', () => {
  const root = {};
  for (const graph of [undefined, null, false, 0, '', root]) {
    let reads = 0;
    const app = {
      get graph() {
        reads++;
        return graph;
      },
      get canvas(): never {
        throw new Error('displayed graph accessed');
      },
    };
    expect(availableComfyApplicationGraph(app)).toBe(graph || null);
    expect(nullableComfyApplicationGraph(app)).toBe(graph ?? null);
    expect(reads).toBe(2);
  }
});

test('record canvas consumers re-read only a validated canvas and preserve its replacement', () => {
  let reads = 0;
  const replacement = { id: 'replaced' };
  const app = {
    get canvas() {
      return ++reads === 1 ? {} : replacement;
    },
  };
  expect(
    checkedComfyApplicationCanvasOr(app, () => {
      throw new Error('unexpected fallback');
    }),
  ).toBe(replacement);
  expect(reads).toBe(2);
  let fallbackCalls = 0;
  const missing = {
    get canvas() {
      reads++;
      return false;
    },
  };
  expect(checkedComfyApplicationCanvasOr(missing, () => ++fallbackCalls)).toBe(1);
  expect(reads).toBe(3);
  expect(fallbackCalls).toBe(1);
});
