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

import type { Page } from '@playwright/test';
import { expect, test } from '../support/LiveComfy.js';
import { importIntoBlank, waitForWorkflowRestore } from '../support/NativeWorkflow.js';
import { observeInstalledBehavior } from '../support/InstalledObservation.js';

type Id = string | number;
interface Candidate {
  output_id: Id;
  input_id: Id;
}
interface NativeNode {
  id: Id;
  pos: [number, number];
  size: [number, number];
  inputs: { link: Id | null }[];
  outputs: { links?: Id[] | null }[];
  subgraph: NativeGraph;
  connect(slot: number, target: NativeNode, index: number): unknown;
  disconnectInput(index: number): void;
  onConnectionsChange?: (...args: unknown[]) => unknown;
  collapse(): void;
  flags: { collapsed?: boolean };
}
interface NativeGraph {
  id: string;
  _nodes: NativeNode[];
  clear(): void;
  setDirtyCanvas(...args: boolean[]): unknown;
  onConnectionChange?: (...args: unknown[]) => unknown;
  onNodeConnectionChange?: (...args: unknown[]) => unknown;
}
interface NativeCanvas {
  graph: NativeGraph;
  draw(foreground: boolean, background: boolean): void;
  openSubgraph(graph: NativeGraph, fromNode: object): void;
  setGraph(graph: NativeGraph): void;
  setDirty(...flags: boolean[]): unknown;
}
interface InstalledOverlay {
  ensureOverlayHook(): void;
  dispose(): void;
  proximity: {
    setEnabled(value: boolean): boolean;
    runPreview(): void;
    render(...args: unknown[]): unknown;
    executionDebugState(): { overlay: Candidate[]; authoritative: Candidate[] };
  };
  chrome: { render(...args: unknown[]): unknown };
  nodeMovement: { requestDirtyRefresh(options: { graph: NativeGraph; reason: string }): unknown };
}
interface Host {
  graph: NativeGraph;
  canvas: NativeCanvas;
  clean(): void;
}
interface InstalledGraphScene {
  host: Host;
  manager: InstalledOverlay;
  left: NativeNode;
  right: NativeNode;
}
declare global {
  interface Window {
    compatibilityGraphScene: InstalledGraphScene;
  }
}
async function openGraph(page: Page) {
  await waitForWorkflowRestore(page);
  await importIntoBlank(
    page,
    [
      'use "Artificial-Sweetener/Base-Cubes/Compatibility.cube" as Left',
      'use "Artificial-Sweetener/Base-Cubes/Invert.cube" as Right',
    ].join('\n'),
  );
  return page.evaluate(async () => {
    const { app } = await import('/scripts/app.js');
    const host = app as unknown as Host;
    const { LGraphNode } = Reflect.get(window, 'LiteGraph') as unknown as {
      LGraphNode: { prototype: { __sugarcubes_collapse_manager: InstalledOverlay } };
    };
    const manager = LGraphNode.prototype.__sugarcubes_collapse_manager;
    const [left, right] = host.graph._nodes;
    if (!left || !right || !manager)
      throw new Error(
        'Expected the two imported Cube instances and installed overlay on the native node prototype.',
      );
    right.disconnectInput(0);
    right.pos = [left.pos[0] + left.size[0] + 30, left.pos[1]];
    manager.proximity.setEnabled(true);
    manager.proximity.runPreview();
    window.compatibilityGraphScene = { host, manager, left, right };
    return {
      expected: [{ output_id: left.id, input_id: right.id }],
      actual: manager.proximity
        .executionDebugState()
        .overlay.map(({ output_id, input_id }) => ({ output_id, input_id })),
    };
  });
}

test('native socket connect and disconnect update both ends and the installed proximity preview', async ({
  loaded: page,
}, info) => {
  const before = await openGraph(page);
  const events = await page.evaluate(async () => {
    const { host, manager, left, right } = window.compatibilityGraphScene;
    const graph = host.graph;
    const callbacks: { key: string; onGraph: boolean }[] = [];
    for (const key of ['onConnectionChange', 'onNodeConnectionChange'] as const) {
      const previous = graph[key];
      graph[key] = function (...args) {
        callbacks.push({ key, onGraph: this === graph });
        return previous?.apply(this, args);
      };
    }
    for (const [label, node] of [
      ['source', left],
      ['target', right],
    ] as const) {
      const old = node.onConnectionsChange;
      node.onConnectionsChange = function (...args) {
        callbacks.push({ key: label + '.onConnectionsChange', onGraph: this === node });
        return old?.apply(this, args);
      };
    }
    const afterFrames = async () => {
      for (let i = 0; i < 5; i++) await new Promise(requestAnimationFrame);
    };
    const read = () => ({
      linked:
        right.inputs[0]!.link != null && left.outputs[0]!.links?.includes(right.inputs[0]!.link),
      free: right.inputs[0]!.link == null && !left.outputs[0]!.links?.length,
      pairs: manager.proximity
        .executionDebugState()
        .overlay.map(({ output_id, input_id }) => ({ output_id, input_id })),
      calls: callbacks.splice(0),
    });
    await afterFrames();
    callbacks.length = 0;
    left.connect(0, right, 0);
    await afterFrames();
    const connected = read();
    right.disconnectInput(0);
    await afterFrames();
    const started = performance.now();
    while (
      !manager.proximity
        .executionDebugState()
        .overlay.some((pair) => pair.output_id === left.id && pair.input_id === right.id) &&
      performance.now() - started < 3000
    ) {
      await new Promise(requestAnimationFrame);
    }
    return {
      connected,
      disconnected: read(),
      elapsedAfterDisconnectMs: Math.round(performance.now() - started),
      positions: [Array.from(left.pos), Array.from(right.pos)],
      widths: [left.size[0], right.size[0]],
    };
  });
  const { connected, disconnected } = events;
  const result = {
    before: before.actual,
    linked: connected.linked,
    owned: connected.pairs,
    free: disconnected.free,
    restored: disconnected.pairs,
    forwarded: [connected, disconnected].map(
      (step) => step.calls.some((call) => call.onGraph) && step.calls.every((call) => call.onGraph),
    ),
  };
  await observeInstalledBehavior(info, { before, events }, result);
  expect(
    result,
    'S10: real socket operations must transfer noodle ownership and refresh both endpoints after native mutations',
  ).toEqual({
    before: before.expected,
    linked: true,
    owned: [],
    free: true,
    restored: before.expected,
    forwarded: [true, true],
  });
});

test('native workflow clean clears the displayed proximity candidate before Comfy clears its root', async ({
  loaded: page,
}, info) => {
  const before = await openGraph(page);
  const raw = await page.evaluate(() => {
    const { host, manager } = window.compatibilityGraphScene;
    const graph = host.graph;
    const entries: { pairs: Candidate[]; members: number }[] = [];
    const original = graph.clear;
    graph.clear = function () {
      entries.push({
        pairs: manager.proximity.executionDebugState().overlay,
        members: this._nodes.length,
      });
      return original.call(this);
    };
    try {
      host.clean();
      return {
        entries,
        after: manager.proximity.executionDebugState(),
        members: graph._nodes.length,
      };
    } finally {
      graph.clear = original;
    }
  });
  const outcome = {
    before: before.actual,
    atClear: raw.entries.map((x) => x.pairs.length),
    membersAtClear: raw.entries.map((x) => x.members),
    after: raw.after.overlay.length,
    remaining: raw.members,
  };
  await observeInstalledBehavior(info, { before, raw }, outcome);
  expect(
    outcome,
    'S74: the displayed candidate disappears before native clean starts removing the two root nodes',
  ).toEqual({ before: before.expected, atClear: [0], membersAtClear: [2], after: 0, remaining: 0 });
});

test('native collapse and expansion refresh containment once on the expanded Cube graph', async ({
  loaded: page,
}, info) => {
  await openGraph(page);
  const outcome = await page.evaluate(async () => {
    const { host, manager, left } = window.compatibilityGraphScene;
    const move = manager.nodeMovement;
    const original = move.requestDirtyRefresh;
    const updates: boolean[] = [];
    move.requestDirtyRefresh = function (options) {
      if (options.reason === 'node-expand') updates.push(options.graph === host.graph);
      return original.call(this, options);
    };
    const step = async () => {
      left.collapse();
      for (let i = 0; i < 5; i++) await new Promise(requestAnimationFrame);
      return { collapsed: !!left.flags.collapsed, updates: updates.splice(0) };
    };
    try {
      return [await step(), await step()];
    } finally {
      move.requestDirtyRefresh = original;
    }
  });
  await observeInstalledBehavior(info, { transitions: outcome }, outcome);
  expect(
    outcome,
    'S75: collapsing the native Cube leaves containment alone and reopening it refreshes only its own graph once',
  ).toEqual([
    { collapsed: true, updates: [] },
    { collapsed: false, updates: [true] },
  ]);
});

test('native canvas background and foreground paint once per draw and release the overlay', async ({
  loaded: page,
}, info) => {
  await openGraph(page);
  const outcome = await page.evaluate(() => {
    const { host, manager } = window.compatibilityGraphScene;
    const canvas = host.canvas;
    const foreground = manager.chrome.render,
      background = manager.proximity.render;
    const calls: string[] = [];
    manager.chrome.render = function (...args) {
      if (args[1] === canvas) calls.push('foreground');
      return foreground.apply(this, args);
    };
    manager.proximity.render = function (...args) {
      if (args[1] === canvas) calls.push('background');
      return background.apply(this, args);
    };
    const draw = () => {
      calls.length = 0;
      canvas.draw(true, true);
      return [...calls];
    };
    try {
      const installed = draw();
      manager.ensureOverlayHook();
      manager.ensureOverlayHook();
      const repeated = draw();
      manager.dispose();
      return { installed, repeated, released: draw() };
    } finally {
      manager.chrome.render = foreground;
      manager.proximity.render = background;
    }
  });
  await observeInstalledBehavior(info, { callsByDraw: outcome }, outcome);
  expect(
    outcome,
    'S73: one native paint invokes background before foreground exactly once and a released overlay no longer paints',
  ).toEqual({
    installed: ['background', 'foreground'],
    repeated: ['background', 'foreground'],
    released: [],
  });
});

test('switching into a native subgraph recomputes proximity for the displayed graph and redraws it', async ({
  loaded: page,
}, info) => {
  const before = await openGraph(page);
  const raw = await page.evaluate(() => {
    const { host, manager, left, right } = window.compatibilityGraphScene;
    const root = host.graph,
      child = left.subgraph,
      c = host.canvas;
    const redraws: string[] = [];
    const dirty = c.setDirty;
    c.setDirty = function (...flags) {
      redraws.push(this.graph === child ? 'child' : this.graph === root ? 'root' : 'unknown');
      return dirty.apply(this, flags);
    };
    const read = () =>
      manager.proximity
        .executionDebugState()
        .overlay.map(({ output_id, input_id }) => ({ output_id, input_id }));
    try {
      c.openSubgraph(child, left);
      redraws.length = 0;
      manager.proximity.runPreview();
      const nested = {
        displayed: c.graph === child,
        pairs: read(),
        redrawn: redraws.includes('child'),
      };
      right.pos = [left.pos[0] + left.size[0] + 1000, left.pos[1]];
      manager.proximity.runPreview();
      const movedWhileNested = read();
      c.setGraph(root);
      manager.proximity.runPreview();
      const separated = read();
      right.pos = [left.pos[0] + left.size[0] + 30, left.pos[1]];
      redraws.length = 0;
      manager.proximity.runPreview();
      return {
        nested,
        movedWhileNested,
        separated,
        rejoined: read(),
        rootRedrawn: redraws.includes('root'),
      };
    } finally {
      c.setDirty = dirty;
    }
  });
  await observeInstalledBehavior(info, { before, raw }, raw);
  expect(
    { before: before.actual, ...raw },
    'proximity-displayed-graph: root candidates cannot leak into a nested display and the changed pair redraws its owning canvas',
  ).toEqual({
    before: before.expected,
    nested: { displayed: true, pairs: [], redrawn: true },
    movedWhileNested: [],
    separated: [],
    rejoined: before.expected,
    rootRedrawn: true,
  });
});

test('resizing a native managed group commits its bounds and leaves an ordinary group independent', async ({
  loaded: page,
}, info) => {
  await openGraph(page);
  const raw = await page.evaluate(async () => {
    const { host, left, manager } = window.compatibilityGraphScene;
    interface Group {
      title: string;
      pos: [number, number];
      size: [number, number];
      resize(w: number, h: number): boolean;
      serialize(): { bounding: number[]; properties?: { sugarcubes?: unknown } };
    }
    const lite = Reflect.get(window, 'LiteGraph') as unknown as {
      LGraphGroup: new (title: string) => Group;
    };
    const canvas = host.canvas as NativeCanvas & {
      resizingGroup: Group | null;
      onAfterChange(): void;
    };
    const graph = host.graph as NativeGraph & { add(group: Group): void };
    const mod = '/extensions/SugarCubes/comfyui/ui/graph/GroupMetadata.js';
    const metadata = (await import(mod)) as {
      setGroupSugarcubes(group: Group, meta: unknown): void;
      getGroupSugarcubes(group: Group): { bounds?: { w: number; h: number } } | null;
    };
    const managed = new lite.LGraphGroup('Managed resize witness'),
      ordinary = new lite.LGraphGroup('Ordinary resize witness');
    managed.pos = [100, 120];
    managed.resize(410, 230);
    ordinary.pos = [800, 120];
    ordinary.resize(360, 195);
    graph.add(managed);
    graph.add(ordinary);
    metadata.setGroupSugarcubes(managed, {
      managed: true,
      instance_id: String(left.id),
      bounds: { x: 100, y: 120, w: 410, h: 230, padding: 18, header: 31 },
    });
    const recorder = manager as unknown as {
      commitSelectedGroupBounds(g: NativeGraph, c: NativeCanvas): { group: Group } | null;
    };
    const commit = recorder.commitSelectedGroupBounds,
      handles: string[] = [];
    recorder.commitSelectedGroupBounds = function (g, c) {
      const result = commit.call(this, g, c);
      if (c === canvas) handles.push(result?.group.title ?? 'none');
      return result;
    };
    const resize = (group: Group, w: number, h: number) => {
      canvas.resizingGroup = group;
      try {
        group.resize(w, h);
        canvas.onAfterChange();
        return handles.splice(0);
      } finally {
        canvas.resizingGroup = null;
      }
    };
    try {
      const selected = resize(managed, 515, 280);
      const after = metadata.getGroupSugarcubes(managed)?.bounds;
      const sibling = resize(ordinary, 390, 215);
      return {
        selected,
        sibling,
        after,
        retained: metadata.getGroupSugarcubes(managed)?.bounds,
        ordinaryMetadata: metadata.getGroupSugarcubes(ordinary),
        ordinarySize: Array.from(ordinary.size),
      };
    } finally {
      recorder.commitSelectedGroupBounds = commit;
    }
  });
  const outcome = {
    managedSelected:
      raw.selected.length > 0 && raw.selected.every((n) => n === 'Managed resize witness'),
    ordinaryIgnored: raw.sibling.length > 0 && raw.sibling.every((n) => n === 'none'),
    managedBounds: [raw.after?.w, raw.after?.h],
    retainedBounds: [raw.retained?.w, raw.retained?.h],
    ordinaryManaged: !!raw.ordinaryMetadata,
    ordinarySize: raw.ordinarySize,
  };
  await observeInstalledBehavior(info, raw, outcome);
  expect(
    outcome,
    'S60: the resizingGroup handle commits only the managed rectangle, preserving its saved dimensions during the sibling resize',
  ).toEqual({
    managedSelected: true,
    ordinaryIgnored: true,
    managedBounds: [515, 280],
    retainedBounds: [515, 280],
    ordinaryManaged: false,
    ordinarySize: [390, 215],
  });
});

test('an installed overlay releases old movement callbacks before a saved root is reused', async ({
  loaded: page,
}, info) => {
  await openGraph(page);
  const observed = await page.evaluate(async () => {
    const { host, manager, left } = window.compatibilityGraphScene;
    type Moved = (this: NativeCanvas, node: NativeNode) => unknown;
    interface Movement {
      enqueueNodeMove(graph: NativeGraph, node: NativeNode, canvas: NativeCanvas): void;
    }
    const graph = host.graph as NativeGraph & { serialize(): unknown };
    const hostCanvas = host.canvas as NativeCanvas & { onNodeMoved?: Moved };
    const held = hostCanvas.onNodeMoved;
    if (!held) throw Error('Missing movement hook on the original canvas');
    const snapshot = JSON.parse(JSON.stringify(graph.serialize())) as unknown;
    await (host as Host & { loadGraphData(input: unknown): Promise<void> }).loadGraphData(snapshot);
    const canvas = host.canvas as NativeCanvas & { onNodeMoved?: Moved };
    const current = canvas.onNodeMoved;
    const node = host.graph._nodes.find((n) => String(n.id) === String(left.id));
    if (!node || !current || node === left)
      throw Error('Expected a new node with the saved identity and an active movement hook');
    const movement = manager as InstalledOverlay & Movement;
    const prior = movement.enqueueNodeMove;
    const own = Object.getOwnPropertyDescriptor(movement, 'enqueueNodeMove');
    const calls: { currentGraph: boolean; currentNode: boolean; currentCanvas: boolean }[] = [];
    try {
      movement.enqueueNodeMove = function (g, n, c) {
        calls.push({
          currentGraph: g === host.graph,
          currentNode: n === node,
          currentCanvas: c === canvas,
        });
        return prior.call(this, g, n, c);
      };
      held.call(hostCanvas, left);
      const retired = calls.splice(0);
      current.call(canvas, node);
      const fresh = calls.splice(0);
      const marker = () =>
        Reflect.get(host.graph, '__sugarcubes_dirty_wrapped') as boolean | undefined;
      const subscribed = marker();
      manager.dispose();
      return {
        subscribed,
        released: marker(),
        retired,
        fresh,
        sameGraph: graph === host.graph,
        sameCanvas: canvas === hostCanvas,
        rebound: current !== held,
      };
    } finally {
      if (own) Object.defineProperty(movement, 'enqueueNodeMove', own);
      else Reflect.deleteProperty(movement, 'enqueueNodeMove');
    }
  });
  await observeInstalledBehavior(info, observed, {
    rebound: observed.rebound,
    retired: observed.retired,
    fresh: observed.fresh,
  });
  expect(observed).toMatchObject({
    subscribed: true,
    released: false,
    rebound: true,
    retired: [],
    fresh: [{ currentGraph: true, currentNode: true, currentCanvas: true }],
  });
});
