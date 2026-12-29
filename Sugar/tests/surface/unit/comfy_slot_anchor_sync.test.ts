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
/** Prove a host that places link ends from published anchors receives a Cube card's measured sockets. */
import {
  importProjection,
  projectionOwner,
} from '../../../frontend/comfyui/ui/surface/ComfyRuntimeProjection.js';
import { expect, jest, test } from '@jest/globals';

import {
  deferredRestyledCardSlotRemeasure,
  loadRestyledCardSlotRemeasure,
} from '../../../frontend/comfyui/ui/surface/ComfySlotOffsetSync.js';

const ENTRY = 'http://host/assets/index-a.js';
const STORE = 'http://host/assets/graphTraversalUtil-b.js';

/**
 * Mount the host shell in a document of its own, since the loader keeps one result per document:
 * its entry script and the canvas store that names the root graph.
 */
function mountHost(): Document {
  const document = window.document.implementation.createHTMLDocument();
  const script = document.createElement('script');
  script.src = ENTRY;
  document.head.append(script);
  const mount = document.createElement('div');
  mount.id = 'vue-app';
  document.body.append(mount);
  mountApplication(document);
  return document;
}

/** Show a Vue application at the mount in place of the one shown before. */
function mountApplication(document: Document): void {
  const mount = document.getElementById('vue-app');
  if (!mount) throw new Error('The host shell has no mount.');
  Reflect.set(mount, '__vue_app__', {
    config: {
      globalProperties: { $pinia: { _s: new Map([['canvas', { rootGraphId: 'root' }]]) } },
    },
  });
}

/** Give an element a fixed on-screen box, as a laid-out card or socket has. */
function place(element: HTMLElement, top: number, left: number, width: number, height: number) {
  Object.defineProperty(element, 'getBoundingClientRect', {
    configurable: true,
    value: () => ({ x: left, y: top, top, left, width, height }),
  });
}

/** Build a Cube card at half scale holding its own two sockets and a nested node's socket. */
function cubeCard(document: Document): HTMLElement {
  const card = document.createElement('div');
  card.className = 'lg-node';
  card.dataset.sugarcubeNode = 'true';
  card.dataset.nodeId = 'cube-1';
  Object.defineProperty(card, 'offsetWidth', { value: 400 });
  place(card, 100, 50, 200, 300);
  for (const [key, top] of [
    ['cube-1-in-0', 120],
    ['cube-1-out-0', 124],
    ['nested-in-0', 160],
  ] as const) {
    const socket = document.createElement('div');
    socket.dataset.slotKey = key;
    place(socket, top, 50, 4, 4);
    card.append(socket);
  }
  document.body.append(card);
  return card;
}

/** Build a themed native card at full scale with one input socket, inside `parent`. */
function themedCard(document: Document, nodeId: string, parent: HTMLElement): HTMLElement {
  const card = document.createElement('div');
  card.className = 'lg-node';
  card.dataset.scStyleNode = '';
  card.dataset.nodeId = nodeId;
  Object.defineProperty(card, 'offsetWidth', { value: 300 });
  place(card, 0, 0, 300, 200);
  const socket = document.createElement('div');
  socket.dataset.slotKey = `${nodeId}-in-0`;
  place(socket, 80, 0, 10, 10);
  card.append(socket);
  parent.append(card);
  return card;
}

const sources: Record<string, string> = {
  [ENTRY]: 'import{l}from"./graphTraversalUtil-b.js";',
  [STORE]:
    'class S{derivedSlotAnchorOf(e,t,n,r){return 0}setDerivedSlotAnchors(e,t,n){}}export{s as l};',
};
const read = async (url: string): Promise<string> => {
  const source = sources[url];
  if (source === undefined) throw new Error('missing ' + url);
  return source;
};

test('publishes a Cube card’s measured sockets as the anchors of its own slots', async () => {
  const document = mountHost();
  cubeCard(document);
  const setDerivedSlotAnchors = jest.fn();
  const store = { setDerivedSlotAnchors, derivedSlotAnchorOf: () => undefined };
  const importModule = async (url: string) => (url === STORE ? { l: store, other: 1 } : {});
  const remeasure = await loadRestyledCardSlotRemeasure(document, read, importModule);
  remeasure();
  expect(setDerivedSlotAnchors).toHaveBeenCalledTimes(1);
  const [root, node, anchors] = setDerivedSlotAnchors.mock.calls[0]!;
  expect([root, node]).toEqual(['root', 'cube-1']);
  // Socket centres sit 22 and 26 screen pixels below the card at half scale, less the title.
  expect(anchors).toEqual({
    input: new Map([[0, { x: 0, y: 44 - 30 }]]),
    output: new Map([[0, { x: 400, y: 52 - 30 }]]),
  });
});

test('keeps a Cube card’s measured anchors when the host publishes its own row layout', async () => {
  const document = mountHost();
  cubeCard(document);
  const published: unknown[][] = [];
  const store = {
    setDerivedSlotAnchors: (...call: unknown[]) => void published.push(call),
    derivedSlotAnchorOf: () => undefined,
  };
  const importModule = async (url: string) => (url === STORE ? { l: store } : {});
  await loadRestyledCardSlotRemeasure(document, read, importModule);
  const rows = {
    input: new Map([[0, { x: 0, y: 12 }]]),
    output: new Map([[0, { x: 400, y: 12 }]]),
  };
  // The host republishes from its hidden rows when a link connects, and drops anchors on unmount.
  store.setDerivedSlotAnchors('root', 'cube-1', rows);
  store.setDerivedSlotAnchors('root', 'plain-2', rows);
  store.setDerivedSlotAnchors('root', 'cube-1', undefined);
  expect(published).toEqual([
    [
      'root',
      'cube-1',
      { input: new Map([[0, { x: 0, y: 14 }]]), output: new Map([[0, { x: 400, y: 22 }]]) },
    ],
    ['root', 'plain-2', rows],
    ['root', 'cube-1', undefined],
  ]);
});

test('keeps the per-card measuring function where the host has one', async () => {
  const document = mountHost();
  cubeCard(document);
  const sync = jest.fn();
  const own: Record<string, string> = {
    [ENTRY]: 'import{l}from"./slots-c.js";',
    'http://host/assets/slots-c.js':
      'function syncSlotOffsets(e,t,n){const r=e.closest(selector);r.querySelectorAll(slots);r.getBoundingClientRect();store.updateNodeSlotOffsets(t,n,[])}export{s as l};',
  };
  const readOwn = async (url: string): Promise<string> => own[url] ?? '';
  // The older form imports a copy of the host chunk from a blob, which jsdom cannot mint.
  const revoke = jest.fn();
  const previous = Object.getOwnPropertyDescriptors(URL);
  Object.assign(URL, { createObjectURL: () => 'blob:copy', revokeObjectURL: revoke });
  const importOwn = async (url: string) => {
    expect(projectionOwner(url, importOwn)).toBe('http://host/assets/slots-c.js');
    expect(projectionOwner(url, async () => ({}))).toBeUndefined();
    return {
      sugarcubesSyncSlotOffsets: function syncSlotOffsets(e: unknown, t: unknown, n: unknown) {
        sync(e, t, n);
      },
    };
  };
  try {
    const remeasure = await loadRestyledCardSlotRemeasure(document, readOwn, importOwn);
    expect(projectionOwner('blob:copy', importOwn)).toBeUndefined();
    expect(revoke).toHaveBeenCalledWith('blob:copy');
    remeasure();
    remeasure.dispose?.();
    expect(sync.mock.calls.map(([, root, node]) => [root, node])).toEqual([['root', 'cube-1']]);
    const fail = async (url: string): Promise<never> => {
      expect(projectionOwner(url, fail)).toBe(ENTRY);
      throw new Error('import failed');
    };
    await expect(importProjection(ENTRY, '', fail)).rejects.toThrow('import failed');
    expect(projectionOwner('blob:copy', fail)).toBeUndefined();
    expect(revoke).toHaveBeenCalledTimes(2);
  } finally {
    for (const key of ['createObjectURL', 'revokeObjectURL'] as const) {
      const descriptor = previous[key];
      if (descriptor) Object.defineProperty(URL, key, descriptor);
      else Reflect.deleteProperty(URL, key);
    }
  }
});

test('publishes a themed graph card’s sockets, leaves one shown off the graph, and keeps measuring once the theme is gone', async () => {
  const document = mountHost();
  const card = themedCard(document, 'themed-3', document.body);
  const face = document.createElement('div');
  face.className = 'sugarcubes-cube-face__node-card';
  document.body.append(face);
  themedCard(document, 'inner-4', face);
  const published: unknown[][] = [];
  const store = {
    setDerivedSlotAnchors: (...call: unknown[]) => void published.push(call),
    derivedSlotAnchorOf: () => undefined,
  };
  const importModule = async (url: string) => (url === STORE ? { l: store } : {});
  const remeasure = await loadRestyledCardSlotRemeasure(document, read, importModule);
  remeasure();
  const measured = { input: new Map([[0, { x: 0, y: 85 - 30 }]]), output: new Map() };
  expect(published).toEqual([['root', 'themed-3', measured]]);
  // The host's computed rows give way to the measured sockets while the card is themed.
  store.setDerivedSlotAnchors('root', 'themed-3', { input: new Map(), output: new Map() });
  expect(published.at(-1)).toEqual(['root', 'themed-3', measured]);
  delete card.dataset.scStyleNode;
  remeasure();
  expect(published.at(-1)).toEqual(['root', 'themed-3', measured]);
  expect(published.filter(([, node]) => node === 'inner-4')).toEqual([]);
});

test('measures the sockets again once the card shows the layout the host just published', async () => {
  const document = mountHost();
  const card = themedCard(document, 'themed-5', document.body);
  const frames: FrameRequestCallback[] = [];
  Object.defineProperty(document, 'defaultView', {
    value: { requestAnimationFrame: (callback: FrameRequestCallback) => frames.push(callback) },
  });
  const published: unknown[][] = [];
  const store = {
    setDerivedSlotAnchors: (...call: unknown[]) => void published.push(call),
    derivedSlotAnchorOf: () => undefined,
  };
  await loadRestyledCardSlotRemeasure(document, read, async (url: string) =>
    url === STORE ? { l: store } : {},
  );
  store.setDerivedSlotAnchors('root', 'themed-5', { input: new Map(), output: new Map() });
  place(card.querySelector<HTMLElement>('[data-slot-key]')!, 120, 0, 10, 10);
  frames.forEach((frame) => frame(0));
  expect(
    published.map(([, , anchors]) => (anchors as { input: Map<number, unknown> }).input.get(0)),
  ).toEqual([
    { x: 0, y: 55 },
    { x: 0, y: 95 },
  ]);
});

test.each([false, true])(
  'follows the card’s layout receiver across renamed and reordered imports (reverse %s)',
  async (reverse) => {
    const document = mountHost();
    const component = 'http://host/assets/GraphView-a.js';
    const imports = Array.from(
      { length: 240 },
      (_, index) => `import{x as other${index}}from"./other-${index}.js";`,
    );
    imports.push('import{z as layout}from"./moved.js";');
    const source =
      (reverse ? imports.reverse() : imports).join('') +
      'layout.derivedSlotAnchorOf(g,n,i,d);layout.setDerivedSlotAnchors(g,n,anchors);';
    const calls: string[] = [];
    const readChunk = async (url: string) => {
      calls.push(url);
      return url === component ? source : sources[STORE]!;
    };
    const publish = jest.fn();
    const store = { setDerivedSlotAnchors: publish, derivedSlotAnchorOf: () => undefined };
    const load = jest.fn(async (_url: string) => ({ z: store }));
    const sync = await loadRestyledCardSlotRemeasure(document, readChunk, load, component);
    cubeCard(document);
    sync();
    expect(calls).toEqual([component, 'http://host/assets/moved.js']);
    expect(load.mock.calls).toEqual([['http://host/assets/moved.js']]);
    expect(publish).toHaveBeenCalledTimes(1);
    expect(publish.mock.calls[0]?.slice(0, 2)).toEqual(['root', 'cube-1']);
  },
);

test('an incomplete component search never retries its child through the entry', async () => {
  const document = mountHost();
  const component = 'http://host/assets/GraphView-a.js';
  const calls: string[] = [];
  const load = jest.fn(async () => ({}));
  const fetch = async (url: string) => {
    calls.push(url);
    if (url === component)
      return 'import{l}from"./graphTraversalUtil-b.js";l.derivedSlotAnchorOf(g,n,i,d);l.setDerivedSlotAnchors(g,n,a);';
    if (url === STORE) throw new TypeError('lost connection');
    return sources[ENTRY]!;
  };
  await expect(loadRestyledCardSlotRemeasure(document, fetch, load, component)).rejects.toThrow(
    'lost connection',
  );
  expect(calls).toEqual([component, STORE]);
  expect(load).not.toHaveBeenCalled();
});

test('a complete component miss leaves unrelated entry declarations alone', async () => {
  const document = mountHost();
  const component = 'http://host/assets/GraphView-a.js';
  const fetch = jest.fn(async (url: string) => sources[url] ?? 'export {}');
  const load = jest.fn(async () => ({}));
  await loadRestyledCardSlotRemeasure(document, fetch, load, component);
  expect(fetch.mock.calls).toEqual([[component]]);
  expect(load).not.toHaveBeenCalled();
});

test('two distinct layout stores stay untouched, while aliases of one owner bind once', async () => {
  const left = { setDerivedSlotAnchors: jest.fn(), derivedSlotAnchorOf: () => undefined };
  const right = { setDerivedSlotAnchors: jest.fn(), derivedSlotAnchorOf: () => undefined };
  const first = left.setDerivedSlotAnchors;
  const second = right.setDerivedSlotAnchors;
  await expect(
    loadRestyledCardSlotRemeasure(mountHost(), read, async () => ({ left, right })),
  ).rejects.toThrow(/ambiguous/i);
  expect(left.setDerivedSlotAnchors).toBe(first);
  expect(right.setDerivedSlotAnchors).toBe(second);
  const document = mountHost();
  cubeCard(document);
  const sync = await loadRestyledCardSlotRemeasure(document, read, async () => ({
    left,
    alias: left,
  }));
  sync();
  expect(first).toHaveBeenCalledTimes(1);
});
test('one receiver serves separately owned documents and ambiguous publications pass through', async () => {
  const a = mountHost(),
    b = mountHost();
  cubeCard(a);
  cubeCard(b);
  const previous = jest.fn();
  const store = { setDerivedSlotAnchors: previous, derivedSlotAnchorOf: () => null };
  const acquire = async () => ({ layout: store });
  const first = await loadRestyledCardSlotRemeasure(a, read, acquire);
  const installed = store.setDerivedSlotAnchors;
  const peer = await loadRestyledCardSlotRemeasure(a, read, acquire);
  const other = await loadRestyledCardSlotRemeasure(b, read, acquire);
  expect(store.setDerivedSlotAnchors).toBe(installed);
  const unchanged = { input: new Map(), output: new Map() };
  store.setDerivedSlotAnchors('root', 'cube-1', unchanged);
  expect(previous.mock.calls[0]?.[2]).toBe(unchanged);
  first.dispose?.();
  first.dispose?.();
  expect(store.setDerivedSlotAnchors).toBe(installed);
  other.dispose?.();
  store.setDerivedSlotAnchors('root', 'cube-1', unchanged);
  expect(previous.mock.calls[1]?.[2]).not.toBe(unchanged);
  store.setDerivedSlotAnchors('another', 'cube-1', unchanged);
  expect(previous.mock.calls[2]?.[2]).toBe(unchanged);
  peer.dispose?.();
  expect(store.setDerivedSlotAnchors).toBe(previous);
  peer();
  first();
  other();
  expect(previous).toHaveBeenCalledTimes(3);
});

test('negative and rejected lookups stay coalesced until the application is replaced', async () => {
  for (const state of ['absent', 'rejected']) {
    const document = mountHost();
    cubeCard(document);
    let ready = false;
    const fetcher = jest.fn(async (url: string) => {
      if (ready) return read(url);
      if (state === 'rejected') throw new TypeError('offline');
      return 'export {}';
    });
    const previous = jest.fn();
    const store = { setDerivedSlotAnchors: previous, derivedSlotAnchorOf: () => null };
    const acquire = jest.fn(async () => ({ layout: store }));
    const load = () => loadRestyledCardSlotRemeasure(document, fetcher, acquire);
    const before = await Promise.allSettled([load(), load()]);
    expect(before.map((x) => x.status)).toEqual(
      Array(2).fill(state === 'absent' ? 'fulfilled' : 'rejected'),
    );
    ready = true;
    await Promise.allSettled([load()]);
    expect(fetcher).toHaveBeenCalledTimes(1);
    expect(acquire).not.toHaveBeenCalled();
    mountApplication(document);
    const [one, two] = await Promise.all([load(), load()]);
    expect(fetcher).toHaveBeenCalledTimes(3);
    expect(acquire).toHaveBeenCalledTimes(1);
    one();
    expect(previous).toHaveBeenCalledTimes(1);
    one.dispose?.();
    const replacement = jest.fn();
    store.setDerivedSlotAnchors = replacement;
    two.dispose?.();
    expect(store.setDerivedSlotAnchors).toBe(replacement);
  }
});

test('a late import never installs a stale wrapper and fifty replacements restore their owner', async () => {
  const document = mountHost();
  cubeCard(document);
  const original = jest.fn();
  const store = { setDerivedSlotAnchors: original, derivedSlotAnchorOf: () => null };
  let finish: (m: Record<string, unknown>) => void = () => undefined;
  let began: () => void = () => undefined;
  const started = new Promise<void>((resolve) => {
    began = resolve;
  });
  const pending = loadRestyledCardSlotRemeasure(
    document,
    read,
    () =>
      new Promise((resolve) => {
        finish = resolve;
        began();
      }),
  );
  await started;
  mountApplication(document);
  finish({ layout: store });
  await expect(pending).rejects.toThrow(/retired/);
  expect(store.setDerivedSlotAnchors).toBe(original);
  for (let i = 0; i < 50; i++) {
    const sync = await loadRestyledCardSlotRemeasure(document, read, async () => ({
      layout: store,
    }));
    expect(store.setDerivedSlotAnchors).not.toBe(original);
    sync();
    mountApplication(document);
    sync();
    sync.dispose?.();
    expect(store.setDerivedSlotAnchors).toBe(original);
  }
  expect(original).toHaveBeenCalledTimes(50);
});
test('requires the export the card actually uses and restores an inherited publisher', async () => {
  const document = mountHost();
  cubeCard(document);
  const component = 'http://host/assets/Card.js';
  const fetcher = async (url: string) =>
    url === component
      ? 'import{l as layout}from"./graphTraversalUtil-b.js";layout.derivedSlotAnchorOf(g,n,i,d);layout.setDerivedSlotAnchors(g,n,a);'
      : read(url);
  class Layout {
    derivedSlotAnchorOf() {
      return null;
    }
    setDerivedSlotAnchors() {
      return undefined;
    }
  }
  const store = new Layout();
  await expect(
    loadRestyledCardSlotRemeasure(document, fetcher, async () => ({ decoy: store }), component),
  ).rejects.toThrow(/unique layout/);
  expect(Object.hasOwn(store, 'setDerivedSlotAnchors')).toBe(false);
  mountApplication(document);
  const sync = await loadRestyledCardSlotRemeasure(
    document,
    fetcher,
    async () => ({ l: store }),
    component,
  );
  expect(Object.hasOwn(store, 'setDerivedSlotAnchors')).toBe(true);
  sync.dispose?.();
  expect(Object.hasOwn(store, 'setDerivedSlotAnchors')).toBe(false);
});

test('an unrelated per-card name cannot trigger execution', async () => {
  const document = mountHost();
  const load = jest.fn(async () => ({}));
  const fetcher = async () => 'function syncSlotOffsets(e,t,n){return e}';
  await expect(loadRestyledCardSlotRemeasure(document, fetcher, load, ENTRY)).rejects.toThrow(
    /measurement/,
  );
  expect(load).not.toHaveBeenCalled();
});
test('disposing a queued card before its first read creates no request or subscriber', async () => {
  const doc = mountHost();
  const fetcher = jest.fn(read);
  const load = jest.fn(async () => ({}));
  const request = deferredRestyledCardSlotRemeasure(doc, fetcher, load, ENTRY);
  request();
  request.dispose?.();
  await Promise.resolve();
  expect(fetcher).not.toHaveBeenCalled();
  expect(load).not.toHaveBeenCalled();
});

test('a detached owner passes through host writes and leaves its replacement untouched', async () => {
  const doc = mountHost();
  const card = cubeCard(doc);
  const prior = jest.fn();
  const store = { setDerivedSlotAnchors: prior, derivedSlotAnchorOf: () => null };
  const sync = await loadRestyledCardSlotRemeasure(doc, read, async () => ({ l: store }));
  const rows = { input: new Map(), output: new Map() };
  card.remove();
  store.setDerivedSlotAnchors('root', 'cube-1', rows);
  expect(prior.mock.calls[0]?.[2]).toBe(rows);
  doc.getElementById('vue-app')?.remove();
  store.setDerivedSlotAnchors('root', 'cube-1', rows);
  expect(store.setDerivedSlotAnchors).toBe(prior);
  expect(prior.mock.calls[1]?.[2]).toBe(rows);
  sync.dispose?.();
});
