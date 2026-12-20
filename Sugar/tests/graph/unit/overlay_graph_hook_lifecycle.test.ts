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
/** Prove the overlay's host callbacks keep the host working, release cleanly and respect other wrappers. */
import { expect, jest, test } from '@jest/globals';
import { OverlayNodeMovementCoordinator } from '../../../frontend/comfyui/ui/overlays/OverlayNodeMovementCoordinator.js';
import { OverlayDrawHookLifecycle } from '../../../frontend/comfyui/ui/overlays/OverlayDrawHookLifecycle.js';
import { ProximityGraphMutationTracker } from '../../../frontend/comfyui/ui/overlays/proximity/ProximityGraphMutationTracker.js';
import { OverlayGraphHookLifecycle } from '../../../frontend/comfyui/ui/overlays/OverlayGraphHookLifecycle.js';

type Callback = (this: unknown, ...args: unknown[]) => unknown;
const canvasMembers = [
  'onAfterChange',
  'onNodeMoved',
  'processMouseDown',
  'processMouseUp',
] as const;

/** A host canvas class whose four callbacks live on the prototype, as LiteGraph's do. */
function hostCanvas() {
  const calls: [string, unknown, unknown[]][] = [];
  const prototype: Record<string, Callback> = {};
  for (const name of canvasMembers)
    prototype[name] = function (this: unknown, ...args: unknown[]) {
      calls.push([name, this, args]);
      return `${name} result`;
    };
  const graph = { _nodes: [] };
  const canvas = Object.assign(Object.create(prototype) as Record<string, unknown>, { graph });
  return { canvas, prototype, graph, calls };
}

function lifecycle(canvas: object) {
  const errors: unknown[] = [];
  const collapse = jest.fn(function (this: { flags: { collapsed?: boolean } }) {
    this.flags.collapsed = !this.flags.collapsed;
    return 'collapsed';
  });
  const nodePrototype: Record<string, unknown> = { collapse };
  const clean = jest.fn(() => 'cleaned');
  const app = { canvas, clean };
  const target = {
    snapshotManagedGroupBounds: jest.fn(() => new Map()),
    commitSelectedGroupBounds: jest.fn(() => null),
    commitManagedGroupBoundsChanges: jest.fn(() => []),
    ensureOverlayHook: jest.fn(),
    enqueueNodeMove: jest.fn(),
    flushNodeMoves: jest.fn(),
    scheduleBoundsReconcile: jest.fn(),
    clearGroupDragState: jest.fn(),
    captureGroupDragState: jest.fn(),
    commitGroupDrag: jest.fn(() => null),
    onNodeCollapseToggled: jest.fn(),
  };
  const proximity = {
    resetOverlayState: jest.fn(),
    schedulePreview: jest.fn(),
    isProximityEnabled: () => false,
  };
  const chrome = { handleMouseDown: jest.fn(() => false), handlePointerMove: jest.fn() };
  const requestDirtyRefresh = jest.fn();
  const hooks = new OverlayGraphHookLifecycle({
    adapter: {
      getApp: () => app,
      getLiteGraph: () => ({ LGraphNode: { prototype: nodePrototype } }),
      getConsole: () => ({ error: (_message: unknown, error: unknown) => errors.push(error) }),
    },
    scheduler: { timeout: jest.fn(() => null) },
    target,
    proximity,
    chrome,
    proximityPointerMoves: { attach: jest.fn() },
    proximityGraphMutations: new ProximityGraphMutationTracker(proximity, null),
    events: null,
    requestDirtyRefresh,
    containmentService: null,
    collisionService: null,
  } as unknown as ConstructorParameters<typeof OverlayGraphHookLifecycle>[0]);
  const install = (): void => {
    hooks.ensureGraphHooks();
    hooks.ensureCollapseHook();
    hooks.ensureCleanHook();
  };
  return {
    hooks,
    install,
    target,
    chrome,
    errors,
    app,
    clean,
    nodePrototype,
    collapse,
    requestDirtyRefresh,
  };
}

test('a SugarCubes failure inside a wrapped callback is reported and the host callback still runs', () => {
  const host = hostCanvas();
  const overlay = lifecycle(host.canvas);
  overlay.install();
  const failure = new Error('overlay bookkeeping failed');
  overlay.target.snapshotManagedGroupBounds.mockImplementation(() => {
    throw failure;
  });
  overlay.chrome.handleMouseDown.mockImplementation(() => {
    throw failure;
  });
  overlay.target.enqueueNodeMove.mockImplementation(() => {
    throw failure;
  });
  const event = { type: 'pointerdown' };
  const after = host.canvas.onAfterChange as Callback;
  const down = host.canvas.processMouseDown as Callback;
  const moved = host.canvas.onNodeMoved as Callback;
  expect(after.call(host.canvas, 'a', 1)).toBe('onAfterChange result');
  expect(down.call(host.canvas, event)).toBe('processMouseDown result');
  expect(moved.call(host.canvas, 'node')).toBe('onNodeMoved result');
  expect(host.calls).toEqual([
    ['onAfterChange', host.canvas, ['a', 1]],
    ['processMouseDown', host.canvas, [event]],
    ['onNodeMoved', host.canvas, ['node']],
  ]);
  expect(overlay.errors).toEqual([failure, failure, failure, failure]);
  // The work after the host's change still ran, until its own failure.
  expect(overlay.target.ensureOverlayHook).toHaveBeenCalledTimes(1);
});

test('the host callback keeps its own errors and rejections', async () => {
  const host = hostCanvas();
  const native = new Error('native failure');
  host.prototype.onAfterChange = () => {
    throw native;
  };
  const rejected = Promise.reject(new Error('native rejection'));
  rejected.catch(() => undefined);
  host.prototype.processMouseUp = () => rejected;
  const overlay = lifecycle(host.canvas);
  overlay.install();
  expect(() => (host.canvas.onAfterChange as Callback).call(host.canvas)).toThrow(native);
  expect((host.canvas.processMouseUp as Callback).call(host.canvas)).toBe(rejected);
  await expect(rejected).rejects.toThrow('native rejection');
  expect(overlay.errors).toEqual([]);
});

test('release puts back every host member it replaced, newest first, and stops its retries', () => {
  const host = hostCanvas();
  const overlay = lifecycle(host.canvas);
  const ownClean = overlay.app.clean;
  overlay.install();
  for (const name of canvasMembers) expect(Object.hasOwn(host.canvas, name)).toBe(true);
  expect(overlay.app.clean).not.toBe(ownClean);
  expect(overlay.nodePrototype.collapse).not.toBe(overlay.collapse);
  overlay.hooks.dispose();
  // Inherited members become inherited again; own members get their own value back.
  for (const name of canvasMembers) expect(Object.hasOwn(host.canvas, name)).toBe(false);
  expect(overlay.app.clean).toBe(ownClean);
  expect(overlay.nodePrototype.collapse).toBe(overlay.collapse);
  expect(overlay.nodePrototype.__sugarcubes_collapse_hooked).toBeUndefined();
  expect(overlay.nodePrototype.__sugarcubes_collapse_manager).toBeUndefined();
  overlay.hooks.ensureGraphHooks();
  overlay.hooks.ensureCleanHook();
  overlay.hooks.ensureCollapseHook();
  expect(Object.hasOwn(host.canvas, 'onAfterChange')).toBe(false);
  expect(overlay.app.clean).toBe(ownClean);
});

test.each(['before', 'after'] as const)(
  'another extension installed %s SugarCubes keeps its receiver, arguments, return and cleanup',
  (order) => {
    const host = hostCanvas();
    const overlay = lifecycle(host.canvas);
    const seen: [unknown, unknown[]][] = [];
    let extensionInstalled: Callback | null = null;
    const installExtension = (): void => {
      const previous = host.canvas.onAfterChange as Callback;
      extensionInstalled = function (this: unknown, ...args: unknown[]) {
        seen.push([this, args]);
        return previous.call(this, ...args);
      };
      host.canvas.onAfterChange = extensionInstalled;
    };
    if (order === 'before') installExtension();
    overlay.install();
    if (order === 'after') installExtension();

    expect((host.canvas.onAfterChange as Callback).call(host.canvas, 'x')).toBe(
      'onAfterChange result',
    );
    expect(seen).toEqual([[host.canvas, ['x']]]);
    expect(overlay.target.snapshotManagedGroupBounds).toHaveBeenCalledTimes(1);

    overlay.hooks.dispose();
    // The extension's wrapper survives either way and SugarCubes no longer acts inside the chain.
    expect(host.canvas.onAfterChange).toBe(extensionInstalled);
    expect((host.canvas.onAfterChange as Callback).call(host.canvas, 'y')).toBe(
      'onAfterChange result',
    );
    expect(seen).toEqual([
      [host.canvas, ['x']],
      [host.canvas, ['y']],
    ]);
    expect(host.calls.filter(([name]) => name === 'onAfterChange')).toHaveLength(2);
    expect(overlay.target.snapshotManagedGroupBounds).toHaveBeenCalledTimes(1);
  },
);

test('a collapse keeps its receiver and result and a failing collapse observer does not stop it', () => {
  const host = hostCanvas();
  const overlay = lifecycle(host.canvas);
  overlay.install();
  const failure = new Error('collapse bookkeeping failed');
  overlay.target.onNodeCollapseToggled.mockImplementation(() => {
    throw failure;
  });
  const node = { flags: { collapsed: false } };
  const collapse = overlay.nodePrototype.collapse as Callback;
  expect(collapse.call(node, true)).toBe('collapsed');
  expect(overlay.collapse.mock.contexts[0]).toBe(node);
  expect(node.flags.collapsed).toBe(true);
  expect(overlay.errors).toEqual([failure]);
});

/** Real callback owners, with a renderer that records each paint instead of drawing pixels. */
function drawScene() {
  const chrome = jest.fn();
  const preview = jest.fn();
  const dirty = jest.fn();
  const ensurePreview = jest.fn();
  const frames: FrameRequestCallback[] = [];
  const proximity = {
    ensurePreview,
    render: jest.fn(),
    isProximityEnabled: () => true,
    schedulePreview: preview,
  };
  const first = {
    graph: { key: 'first' },
    onDrawForeground: jest.fn((...args: unknown[]) => args[1]),
    onDrawBackground: jest.fn((...args: unknown[]) => args[1]),
  };
  const second = { ...first, graph: { key: 'second' } };
  const app = { canvas: first };
  const prototype = { drawForeground: jest.fn((...args: unknown[]) => args[1]) };
  const adapter = {
    getApp: () => app,
    getLiteGraph: () => ({ LGraphCanvas: { prototype } }),
    getConsole: () => ({ error: jest.fn() }),
  };
  const changes = new ProximityGraphMutationTracker(
    proximity,
    { raf: (callback) => frames.push(callback) },
    () => app.canvas.graph,
  );
  const hooks = new OverlayDrawHookLifecycle(
    ...([adapter, null, proximity, { render: chrome }, changes] as unknown as ConstructorParameters<
      typeof OverlayDrawHookLifecycle
    >),
  );
  const ctx = {} as CanvasRenderingContext2D;
  const attach = () => {
    changes.attach(app.canvas.graph, dirty);
    hooks.ensureOverlayHook();
  };
  return {
    chrome,
    ensurePreview,
    dirty,
    preview,
    frames,
    app,
    first,
    second,
    prototype,
    hooks,
    changes,
    ctx,
    attach,
  };
}

test.each(['onDrawForeground', 'onDrawBackground'] as const)(
  'native %s preserves receiver, result, throw and rejection on both sides of a peer',
  async (key) => {
    for (const order of ['first', 'last']) {
      const f = drawScene();
      const canvas = f.first;
      const prior = canvas[key];
      const peer = () => {
        const inner = canvas[key];
        const wrapped = jest.fn(function (this: unknown, ...args: unknown[]) {
          return Reflect.apply(inner, this, args);
        });
        canvas[key] = wrapped;
        return wrapped;
      };
      if (order === 'first') f.attach();
      const other = peer();
      if (order === 'last') f.attach();
      const result = {};
      expect(canvas[key](f.ctx, result)).toBe(result);
      expect(prior.mock.contexts).toEqual([canvas]);
      expect(other.mock.calls).toEqual([[f.ctx, result]]);
      const failure = Error('native error');
      prior.mockImplementationOnce(() => {
        throw failure;
      });
      expect(() => canvas[key](f.ctx)).toThrow(failure);
      const rejection = Promise.reject(failure);
      const settled = expect(rejection).rejects.toBe(failure);
      prior.mockImplementationOnce(() => rejection);
      expect(canvas[key](f.ctx)).toBe(rejection);
      await settled;
      f.hooks.dispose();
      f.changes.dispose();
      expect(canvas[key]).toBe(other);
      expect(canvas[key](f.ctx, result)).toBe(result);
    }
  },
);

test('replacement hooks the new canvas and a held renderer cannot paint or schedule the old graph', () => {
  const f = drawScene();
  f.attach();
  const old = f.first;
  const held = old.onDrawForeground;
  const cb = old.graph as unknown as { onConnectionChange(): void; onNodeAdded(): void };
  cb.onConnectionChange();
  f.dirty.mockClear();
  f.app.canvas = f.second;
  f.attach();
  expect(held.call(old, f.ctx, 17)).toBe(17);
  expect(old.onDrawBackground(f.ctx, 19)).toBe(19);
  cb.onNodeAdded();
  for (const frame of f.frames) frame(0);
  expect(f.chrome).not.toHaveBeenCalled();
  expect(f.dirty).not.toHaveBeenCalled();
  expect(f.preview).not.toHaveBeenCalled();
  expect(f.ensurePreview).not.toHaveBeenCalled();
  expect(f.second.onDrawForeground(f.ctx, 23)).toBe(23);
  expect(f.second.onDrawBackground(f.ctx, 25)).toBe(25);
  expect(f.chrome).toHaveBeenCalledWith(f.ctx, f.second);
  expect(f.ensurePreview).toHaveBeenCalledWith(f.second.graph);
  f.hooks.dispose();
  f.changes.dispose();
});

test('held movement and history callbacks have no overlay authority after native canvas replacement', () => {
  const first = hostCanvas(),
    second = hostCanvas();
  const overlay = lifecycle(first.canvas);
  overlay.install();
  overlay.app.canvas = second.canvas;
  overlay.hooks.ensureGraphHooks();
  const fired = (canvas: typeof first.canvas, name: string) =>
    (canvas[name] as Callback).call(canvas, {});
  for (const name of canvasMembers) expect(fired(first.canvas, name)).toBe(name + ' result');
  expect(overlay.target.enqueueNodeMove).not.toHaveBeenCalled();
  expect(overlay.target.captureGroupDragState).not.toHaveBeenCalled();
  expect(overlay.requestDirtyRefresh).not.toHaveBeenCalled();
  expect(fired(second.canvas, 'onNodeMoved')).toBe('onNodeMoved result');
  expect(overlay.target.enqueueNodeMove).toHaveBeenCalledTimes(1);
  overlay.hooks.dispose();
});

test('afterChange does not reconcile a replacement graph installed inside another extension', () => {
  const first = hostCanvas();
  first.prototype.onAfterChange = function () {
    first.canvas.graph = { _nodes: [] };
    return 19;
  };
  const overlay = lifecycle(first.canvas);
  overlay.install();
  expect((first.canvas.onAfterChange as Callback).call(first.canvas)).toBe(19);
  expect(overlay.target.enqueueNodeMove).not.toHaveBeenCalled();
  expect(overlay.requestDirtyRefresh).not.toHaveBeenCalled();
  overlay.hooks.dispose();
});

test('a second configuration on the same root revokes retained listeners', () => {
  const host = hostCanvas();
  const overlay = lifecycle(host.canvas);
  overlay.install();
  const held = host.canvas.onNodeMoved as Callback;
  overlay.hooks.releaseGraph();
  overlay.hooks.ensureGraphHooks();
  expect(held.call(host.canvas, 1)).toBe('onNodeMoved result');
  expect(overlay.target.enqueueNodeMove).not.toHaveBeenCalled();
  expect((host.canvas.onNodeMoved as Callback).call(host.canvas, 2)).toBe('onNodeMoved result');
  expect(overlay.target.enqueueNodeMove).toHaveBeenCalledTimes(1);
  overlay.hooks.dispose();
});

test('retired frames never move a reused node ID or reconcile the previous canvas', () => {
  const frames: FrameRequestCallback[] = [];
  const one = { _nodes: [] },
    two = { _nodes: [] };
  const canvas = { graph: one };
  const adapter = { getApp: () => ({ canvas, graph: one }) };
  const scheduler = { raf: (cb: FrameRequestCallback) => frames.push(cb) };
  const enforceForNodes = jest.fn(() => ({ instances: new Set() }));
  const reconcileAll = jest.fn(() => ({ changed: new Set() }));
  const coordinator = new OverlayNodeMovementCoordinator(
    ...([
      adapter,
      scheduler,
      { buildIndex: () => null, enforceForNodes },
      {},
      { reconcileAll },
      null,
    ] as unknown as ConstructorParameters<typeof OverlayNodeMovementCoordinator>),
  );
  const first = { id: 1, graph: one },
    second = { id: 1, graph: two };
  coordinator.enqueueNodes(one, [first]);
  coordinator.scheduleBoundsReconcile(one);
  canvas.graph = two;
  while (frames.length) frames.shift()?.(0);
  expect(enforceForNodes).not.toHaveBeenCalled();
  expect(reconcileAll).not.toHaveBeenCalled();
  coordinator.enqueueNodes(two, [second]);
  coordinator.scheduleBoundsReconcile(two);
  coordinator.reset();
  coordinator.enqueueNodes(two, [second]);
  coordinator.scheduleBoundsReconcile(two);
  while (frames.length) frames.shift()?.(0);
  expect(enforceForNodes).toHaveBeenCalledTimes(1);
  expect(enforceForNodes).toHaveBeenCalledWith(
    expect.objectContaining({ graph: two, nodes: [second] }),
  );
  expect(reconcileAll).toHaveBeenCalledTimes(1);
  expect(reconcileAll).toHaveBeenCalledWith({ graph: two });
});

test('a native draw invoking an instance callback paints chrome once and resets after throws', () => {
  const f = drawScene();
  const original = f.prototype.drawForeground;
  original.mockImplementation((...args: unknown[]) => f.first.onDrawForeground(...args));
  f.attach();
  original.mockImplementationOnce(() => {
    throw Error('draw failed');
  });
  expect(() => f.prototype.drawForeground.call(f.first, f.ctx)).toThrow('draw failed');
  expect(f.first.onDrawForeground(f.ctx, 2)).toBe(2);
  expect(f.prototype.drawForeground.call(f.first, f.ctx, 3)).toBe(3);
  expect(f.chrome).toHaveBeenCalledTimes(2);
  f.hooks.dispose();
  f.changes.dispose();
  expect(f.prototype.drawForeground).toBe(original);
});

test('the native dirty marker follows the active graph subscription', () => {
  const first = hostCanvas(),
    second = hostCanvas();
  const overlay = lifecycle(first.canvas);
  overlay.install();
  expect(first.graph).toHaveProperty('__sugarcubes_dirty_wrapped', true);
  overlay.app.canvas = second.canvas;
  overlay.hooks.ensureGraphHooks();
  expect(first.graph).toHaveProperty('__sugarcubes_dirty_wrapped', false);
  expect(second.graph).toHaveProperty('__sugarcubes_dirty_wrapped', true);
  overlay.hooks.dispose();
  expect(second.graph).toHaveProperty('__sugarcubes_dirty_wrapped', false);
});

test('releases canvas ownership when a graph callback refuses installation and allows a retry', () => {
  const { graph, canvas } = hostCanvas();
  const { hooks, requestDirtyRefresh } = lifecycle(canvas);
  const before = Object.getOwnPropertyDescriptors(canvas);
  const failure = new Error('Host refused graph callback');
  Object.defineProperty(graph, 'onConnectionChange', {
    configurable: true,
    set() {
      throw failure;
    },
  });
  expect(() => hooks.ensureGraphHooks()).toThrow(failure);
  expect(Object.getOwnPropertyDescriptors(canvas)).toEqual(before);
  expect(Object.hasOwn(graph, 'onNodeAdded')).toBe(false);
  Reflect.deleteProperty(graph, 'onConnectionChange');
  hooks.ensureGraphHooks();
  const notify: unknown = Reflect.get(graph, 'onNodeAdded');
  if (typeof notify !== 'function') throw new Error('Missing callback after retry');
  notify.call(graph);
  expect(requestDirtyRefresh).toHaveBeenCalledTimes(1);
  hooks.dispose();
  expect(Object.hasOwn(graph, 'onNodeAdded')).toBe(false);
});

test.each(['locked', 'write then throw'])(
  'allows retry after a canvas callback refuses installation (%s)',
  (mode) => {
    const { canvas } = hostCanvas();
    const { hooks } = lifecycle(canvas);
    const failure = new Error('interrupted');
    const original = jest.fn();
    let value: unknown = original;
    const descriptor =
      mode === 'locked'
        ? { writable: false, value: original }
        : {
            get: () => value,
            set: (next: unknown) => {
              value = next;
              if (next !== original) throw failure;
            },
          };
    Object.defineProperty(canvas, 'onNodeMoved', { configurable: true, ...descriptor });
    const before = Object.getOwnPropertyDescriptors(canvas);
    expect(() => hooks.ensureGraphHooks()).toThrow(mode === 'locked' ? TypeError : failure);
    expect(canvas.onNodeMoved).toBe(original);
    expect(Object.getOwnPropertyDescriptors(canvas)).toEqual(before);
    Object.defineProperty(canvas, 'onNodeMoved', {
      configurable: true,
      writable: true,
      value: original,
    });
    hooks.ensureGraphHooks();
    expect(canvas.onNodeMoved).not.toBe(original);
    hooks.dispose();
    expect(canvas.onNodeMoved).toBe(original);
  },
);
