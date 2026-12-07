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
import { expect, jest, test } from '@jest/globals';

import { loadRestyledCardSlotRemeasure } from '../../../frontend/comfyui/ui/surface/ComfySlotOffsetSync.js';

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
  Reflect.set(mount, '__vue_app__', {
    config: {
      globalProperties: { $pinia: { _s: new Map([['canvas', { rootGraphId: 'root' }]]) } },
    },
  });
  document.body.append(mount);
  return document;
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
    'http://host/assets/slots-c.js': 'function syncSlotOffsets(e,t,n){}export{s as l};',
  };
  const readOwn = async (url: string): Promise<string> => own[url] ?? '';
  // The older form imports a copy of the host chunk from a blob, which jsdom cannot mint.
  Object.assign(URL, { createObjectURL: () => 'blob:copy', revokeObjectURL: () => undefined });
  const remeasure = await loadRestyledCardSlotRemeasure(document, readOwn, async () => ({
    sugarcubesSyncSlotOffsets: sync,
  }));
  remeasure();
  expect(sync.mock.calls.map(([, root, node]) => [root, node])).toEqual([['root', 'cube-1']]);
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
