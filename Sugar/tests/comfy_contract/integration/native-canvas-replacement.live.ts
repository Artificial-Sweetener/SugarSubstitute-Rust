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

import { test, expect } from '../support/LiveComfy.js';
import {
  waitForWorkflowRestore,
  setting,
  importIntoBlank,
  command,
} from '../support/NativeWorkflow.js';
import { observeInstalledBehavior } from '../support/InstalledObservation.js';
import { OPERATION_HANG_GUARD_MS } from '../../frontend_core/support/HangGuard.js';
import type { Page } from '@playwright/test';
import type { ComfyCubeRuntimeLifecycle } from '../../../frontend/comfyui/ui/cube/ComfyCubeRuntimeLifecycle.js';
import type { ComfyNode } from '../../../frontend/comfyui/ui/types/graph.js';
type Callback = (...args: unknown[]) => unknown;
interface Node extends ComfyNode {
  id: number | string;
  title: string;
  pos: [number, number];
  subgraph?: Graph;
  widgets: { name: string; value: unknown }[];
  connect(out: number, to: Node, input: number): unknown;
}
interface Graph {
  [k: string]: unknown;
  id: string;
  _nodes: Node[];
  add(n: Node): void;
  remove(n: Node): void;
  serialize(): unknown;
}
interface Canvas {
  [k: string]: unknown;
  graph: Graph;
  canvas: HTMLCanvasElement;
  selectedItems: Set<Node>;
  drawNode(n: Node, c: CanvasRenderingContext2D): unknown;
  selectItems(ns: Node[]): void;
  processSelect(n: Node): void;
  deselectAll(): void;
  setGraph(g: Graph | null): void;
  openSubgraph(g: Graph, fromNode: object): void;
}
interface Tracker {
  undo(): Promise<unknown>;
  redo(): Promise<unknown>;
  checkState(): void;
  undoQueue: unknown[];
  captureCanvasState(): void;
  beforeChange(): void;
  afterChange(): void;
}
interface Host {
  graph: Graph;
  canvas: Canvas;
  dragOverNode: Node | null;
  extensionManager: { workflow: { activeWorkflow: { path: string; changeTracker: Tracker } } };
  loadGraphData(g: unknown): Promise<void>;
}
async function bindCanvases(page: Page) {
  await waitForWorkflowRestore(page);
  await setting(page, 'Comfy.VueNodes.Enabled', false);
  const lease = await page.evaluateHandle(async () => {
    const uri = '/extensions/SugarCubes/comfyui/ui/cube/ComfyCubeRuntimeLifecycle.js';
    const {
      ComfyCubeRuntimeLifecycle,
    }: typeof import('../../../frontend/comfyui/ui/cube/ComfyCubeRuntimeLifecycle.js') =
      await import(uri);
    let owner: ComfyCubeRuntimeLifecycle | undefined;
    const p = ComfyCubeRuntimeLifecycle.prototype,
      orig = p.require;
    p.require = function () {
      owner = this;
      return orig.call(this);
    };
    return {
      owner: () => owner,
      release: () => {
        p.require = orig;
      },
    };
  });
  await importIntoBlank(
    page,
    'use "Artificial-Sweetener/Base-Cubes/Compatibility.cube" as Source\nuse "Artificial-Sweetener/Base-Cubes/Invert.cube" as Filter',
  );
  return lease.evaluateHandle(async (l) => {
    const { app } = await import('/scripts/app.js');
    const h = app as unknown as Host,
      old = h.canvas,
      owner = l.owner();
    l.release();
    if (!owner) throw Error('Native Cube runtime was not acquired during import');
    const nativeGraph = old.graph.constructor as new () => Graph;
    const CanvasClass = old.constructor as new (
      e: HTMLCanvasElement,
      g: Graph,
      o: { skip_render: boolean; skip_events: boolean },
    ) => Canvas;
    const fresh = (g: Graph) => {
      const el = document.createElement('canvas');
      el.width = 800;
      el.height = 520;
      Object.assign(el.style, { width: '800px', height: '520px' });
      document.body.append(el);
      return new CanvasClass(el, g, { skip_render: true, skip_events: true });
    };
    return { h, old, owner, fresh, newGraph: () => new nativeGraph() };
  });
}
test('replacing the installed application canvas binds Cube selection and native card painting to the replacement', async ({
  loaded: page,
}, info) => {
  const scene = await bindCanvases(page);
  const state = await scene.evaluate(async (s) => {
    const { h, old, owner } = s,
      graph = h.graph,
      source = graph._nodes[0]!,
      filter = graph._nodes[1]!,
      next = s.fresh(graph);
    owner.reset();
    graph.remove(source);
    graph.remove(filter);
    const one = window.LiteGraph!.createNode('EmptyImage') as unknown as Node,
      two = window.LiteGraph!.createNode('PreviewImage') as unknown as Node;
    graph.add(one);
    graph.add(two);
    old.deselectAll();
    old.selectItems([two]);
    next.selectItems([one, two]);
    const layer = document.createElement('div');
    document.body.append(layer);
    const paints: string[] = [],
      errors: string[] = [];
    let draft: Node | undefined,
      position: number[] = [],
      nested = false;
    const tap = (c: Canvas, name: string) => {
      const draw = c.drawNode;
      c.drawNode = function (node, ctx) {
        if (node === draft) paints.push(name);
        return draw.call(this, node, ctx);
      };
      return () => {
        c.drawNode = draw;
      };
    };
    const selectionSizes = [old.selectedItems.size, next.selectedItems.size];
    const release = [tap(old, 'retired'), tap(next, 'replacement')];
    let count = -1,
      mounted = false,
      root = false;
    try {
      h.canvas = next;
      window.dispatchEvent(
        new CustomEvent('compatibility-new-runtime-canvas', { detail: { h, old, next } }),
      );
      const rt = owner.require();
      count = rt.authoring.selectedCount();
      root = rt.chain.available;
      const oldPointer = old.graph_mouse as Float32Array,
        newPointer = next.graph_mouse as Float32Array;
      oldPointer[0] = 45;
      oldPointer[1] = 60;
      newPointer[0] = 253;
      newPointer[1] = 187;
      const created = rt.authoring.createEmptyDraft({
        instanceId: crypto.randomUUID(),
        defaultAlias: 'Canvas placement',
      });
      draft = created.node as unknown as Node;
      position = Array.from(draft.pos);
      const ctx = next.canvas.getContext('2d')!;
      next.drawNode(draft, ctx);
      mounted = graph._nodes.includes(draft);
      next.openSubgraph(draft.subgraph!, draft);
      nested = !rt.chain.available;
      next.setGraph(graph);
    } catch (e) {
      errors.push(String(e));
    } finally {
      release.forEach((f) => f());
      h.canvas = old;
      layer.remove();
    }
    return { selections: selectionSizes, count, root, mounted, paints, position, nested, errors };
  });
  const outcome = {
    replacementSelections: state.selections[1],
    runtimeCount: state.count,
    root: state.root,
    position: state.position,
    nested: state.nested,
    painted: state.mounted && state.paints.includes('replacement'),
    retired: state.paints.includes('retired'),
  };
  await observeInstalledBehavior(info, state, outcome);
  expect(
    outcome,
    'A new runtime reads the replacement’s two selections, places the draft at its pointer, paints there and follows navigation into its native graph',
  ).toEqual({
    replacementSelections: 2,
    runtimeCount: 2,
    root: true,
    position: [253, 187],
    nested: true,
    painted: true,
    retired: false,
  });
});
test('native graph change callbacks forward the original arguments receiver and result before and after replacing the canvas', async ({
  loaded: page,
}, info) => {
  const scene = await bindCanvases(page);
  const state = await scene.evaluate(async (s) => {
    const url = '/extensions/SugarCubes/comfyui/ui/overlays/OverlayGraphHookLifecycle.js';
    const {
      OverlayGraphHookLifecycle,
    }: typeof import('../../../frontend/comfyui/ui/overlays/OverlayGraphHookLifecycle.js') =
      await import(url);
    type Options = ConstructorParameters<typeof OverlayGraphHookLifecycle>[0];
    const manager = Reflect.get(window.LiteGraph!, 'LGraphNode')!.prototype
      .__sugarcubes_collapse_manager as { graphHooks: Options };
    const {
      adapter,
      scheduler,
      target,
      proximity,
      chrome,
      proximityPointerMoves,
      proximityGraphMutations,
      events,
      containmentService,
      collisionService,
    } = manager.graphHooks;
    const dirty: string[] = [];
    const life = new OverlayGraphHookLifecycle({
      adapter,
      scheduler,
      target,
      proximity,
      chrome,
      proximityPointerMoves,
      proximityGraphMutations,
      events,
      containmentService,
      collisionService,
      requestDirtyRefresh: (o) => {
        dirty.push(String(o.reason));
      },
    });
    const keys = ['onNodeAdded', 'onNodeRemoved', 'onConnectionChange', 'onNodeConnectionChange'];
    const phases = [];
    for (const label of ['first', 'replacement']) {
      const graph = s.newGraph(),
        canvas = s.fresh(graph);
      s.h.canvas = canvas;
      const seen: { key: string; self: boolean; args: boolean }[] = [];
      const arg = { label },
        other = { which: 2 };
      for (const key of keys)
        graph[key] = function (this: Graph, ...args: unknown[]) {
          if (args[0] === arg)
            seen.push({ key, self: this === graph, args: args[1] === other && args.length === 2 });
          return label + key;
        };
      window.dispatchEvent(new CustomEvent('compatibility-graph-callbacks', { detail: graph }));
      life.ensureGraphHooks();
      const start = dirty.length;
      const results = keys.map((key) => (graph[key] as Callback).call(graph, arg, other));
      const direct = dirty.slice(start);
      const a = window.LiteGraph!.createNode('EmptyImage') as unknown as Node,
        b = window.LiteGraph!.createNode('PreviewImage') as unknown as Node;
      const initial = dirty.length;
      graph.add(a);
      graph.add(b);
      a.connect(0, b, 0);
      graph.remove(b);
      phases.push({ label, seen, results, direct, mutations: dirty.slice(initial) });
    }
    s.h.canvas = s.old;
    return phases;
  });
  const phases = state.map((p) => ({
    forwarded: p.seen.length === 4 && p.seen.every((x) => x.self && x.args),
    returned: p.seen.length === 4 && p.seen.every((x, i) => p.results[i] === p.label + x.key),
    dirty: p.direct,
    added: p.mutations.includes('onNodeAdded'),
    removed: p.mutations.includes('onNodeRemoved'),
    connected: p.mutations.includes('onConnectionChange') || p.mutations.includes('graph-change'),
  }));
  const expected = {
    forwarded: true,
    returned: true,
    dirty: ['onNodeAdded', 'onNodeRemoved', 'onConnectionChange', 'onNodeConnectionChange'],
    added: true,
    removed: true,
    connected: true,
  };
  await observeInstalledBehavior(info, state, phases);
  expect(
    phases,
    'Original graph callbacks retain receiver, arguments and result; actual native adds, removal and connections refresh both canvases',
  ).toEqual([expected, expected]);
});

test('overlapping native history notifications record one undoable edit and finish on the workflow that began it', async ({
  loaded: page,
}, info) => {
  await waitForWorkflowRestore(page);
  await command(page, 'Comfy.NewBlankWorkflow');
  const scene = await page.evaluateHandle(async () => {
    const { app } = await import('/scripts/app.js');
    const h = app as unknown as Host;
    const get = () => h.extensionManager.workflow.activeWorkflow;
    const add = (title: string) => {
      const n = window.LiteGraph!.createNode('PrimitiveString') as unknown as Node;
      n.title = title;
      h.graph.add(n);
      get().changeTracker.checkState();
    };
    const first = get();
    add('History A');
    const tracker = () => get().changeTracker;
    const actions: string[] = [];
    const notify = (name: string) => {
      const f = h.canvas[name];
      if (typeof f === 'function') {
        actions.push(name);
        f.call(h.canvas);
        return true;
      }
      return false;
    };
    const read = () => h.graph._nodes.map((n) => n.title);
    return { get, first, tracker, read, add, notify, actions, h };
  });
  await command(page, 'Comfy.NewBlankWorkflow');
  await scene.evaluate((s) => s.add('History B'));
  await command(page, 'Workspace.PreviousOpenedWorkflow');
  const edit = await scene.evaluate(async (s) => {
    const t = s.tracker();
    t.checkState();
    const depth = t.undoQueue.length,
      before = s.read();
    s.notify('onBeforeChange');
    s.notify('emitBeforeChange');
    s.h.graph._nodes[0]!.title = 'Edited A';
    s.notify('emitAfterChange');
    s.notify('onAfterChange');
    t.checkState();
    const after = s.read(),
      entries = t.undoQueue.length - depth;
    await t.undo();
    const undone = s.read();
    await t.redo();
    return {
      before,
      after,
      entries,
      undone,
      redone: s.read(),
      active: s.get().path,
      forms: s.actions.slice(),
    };
  });
  const pending = await scene.evaluateHandle((s) => {
    const a = s.tracker(),
      before = a.beforeChange,
      after = a.afterChange,
      capture = a.captureCanvasState;
    let starts = 0,
      ends = 0,
      inactiveCaptures = 0;
    a.captureCanvasState = function () {
      if (s.tracker() !== a) inactiveCaptures++;
      return capture.call(this);
    };
    a.beforeChange = function () {
      starts++;
      return before.call(this);
    };
    a.afterChange = function () {
      ends++;
      return after.call(this);
    };
    s.notify('onBeforeChange');
    return {
      a,
      counts: () => ({ starts, ends, inactiveCaptures }),
      release: () => {
        a.beforeChange = before;
        a.afterChange = after;
        a.captureCanvasState = capture;
      },
    };
  });
  await command(page, 'Workspace.NextOpenedWorkflow');
  const before = await pending.evaluate((p) => p.counts());
  const other = await scene.evaluate((s) => {
    const t = s.tracker();
    return { title: s.read(), depth: t.undoQueue.length, path: s.get().path };
  });
  await page.evaluate(() => window.dispatchEvent(new Event('compatibility-history-finish')));
  await scene.evaluate((s) => s.notify('onAfterChange'));
  const finished = await pending.evaluate((p) => {
    const c = p.counts();
    p.release();
    return c;
  });
  const end = await scene.evaluate((s) => ({
    title: s.read(),
    depth: s.tracker().undoQueue.length,
    path: s.get().path,
  }));
  const outcome = {
    forms: edit.forms,
    entries: edit.entries,
    versions: [edit.before, edit.after, edit.undone, edit.redone],
    other:
      other.path !== edit.active &&
      JSON.stringify(other) === JSON.stringify(end) &&
      end.title[0] === 'History B',
    inactiveCaptures: finished.inactiveCaptures - before.inactiveCaptures,
    finishedOriginal: finished.ends === before.ends + 1 && finished.starts >= 1,
  };
  await observeInstalledBehavior(info, { edit, before, finished, other, end }, outcome);
  expect(
    outcome,
    'The callback and emitter bracket one edit with exact native undo/redo. Its completion after a tab switch balances the original tracker and preserves the neighboring workflow',
  ).toEqual({
    forms: ['onBeforeChange', 'emitBeforeChange', 'emitAfterChange', 'onAfterChange'],
    entries: 1,
    versions: [['History A'], ['Edited A'], ['History A'], ['Edited A']],
    other: true,
    inactiveCaptures: 0,
    finishedOriginal: true,
  });
});
test(
  'dragging an offered file between two projected Cube faces routes each drop to its inner node and clears on leave',
  { tag: '@browser' },
  async ({ loaded: page }, info) => {
    await waitForWorkflowRestore(page);
    await setting(page, 'Comfy.VueNodes.Enabled', true);
    await importIntoBlank(
      page,
      'use "Artificial-Sweetener/Base-Cubes/Compatibility.cube" as Source\nuse "Artificial-Sweetener/Base-Cubes/Compatibility.cube" as Filter',
    );
    const state = await page.evaluate(async (guard) => {
      const { app } = await import('/scripts/app.js');
      const h = app as unknown as Host;
      const [a, b] = h.graph._nodes,
        outer = [a!, b!],
        inn = outer.map((n) => n.subgraph!._nodes[0]!);
      const seen: string[] = [];
      for (const [i, n] of inn.entries()) {
        Object.assign(n, {
          onDragOver: () => true,
          onDragDrop: (e: DragEvent) => {
            seen.push(String(i) + ':' + e.dataTransfer?.files[0]?.name);
            return true;
          },
        });
      }
      const transfer = new DataTransfer();
      transfer.items.add(new File(['swatch'], 'compatibility-swatch.png', { type: 'image/png' }));
      const send = (node: Element, type: string) =>
        node.dispatchEvent(
          new DragEvent(type, { bubbles: true, cancelable: true, dataTransfer: transfer }),
        );
      const target = () => {
        const n = h.dragOverNode;
        return n === null || !n
          ? null
          : inn.includes(n)
            ? 'inner' + inn.indexOf(n)
            : outer.includes(n)
              ? 'outer' + outer.indexOf(n)
              : String(n.id);
      };
      const url = '/extensions/SugarCubes/comfyui/ui/surface/ComfyVueCubeDropTargetBridge.js';
      const {
        ComfyVueCubeDropTargetBridge,
      }: typeof import('../../../frontend/comfyui/ui/surface/ComfyVueCubeDropTargetBridge.js') =
        await import(url);
      const rows = [];
      const delivered: (string | null)[] = [];
      document.body.addEventListener('drop', () => delivered.push(target()));
      for (const [i, n] of outer.entries()) {
        (h.canvas as unknown as { centerOnNode(n: Node): void }).centerOnNode(n);
        const id = String(inn[i]!.id);
        let face: HTMLElement | null = null;
        // A busy host mounts the face late, so the wait is bounded by the hang guard, not by frames.
        const abandoned = performance.now() + guard;
        while (!face && performance.now() < abandoned) {
          await new Promise((r) => requestAnimationFrame(r));
          face = document.querySelector<HTMLElement>(
            '.lg-node[data-node-id="' + n.id + '"] [data-cube-node-id="' + id + '"]',
          );
        }
        const nativeMounted = !!face;
        let bridge: InstanceType<typeof ComfyVueCubeDropTargetBridge> | null = null;
        if (!face) {
          // Mount the bridge on the real outer card so a failed face renderer cannot hide
          // an independent change in Comfy's document-level drop delivery.
          const parent = document.querySelector<HTMLElement>(
            '.lg-node[data-node-id="' + n.id + '"]',
          );
          if (parent) {
            const boundary = document.createElement('div');
            face = document.createElement('div');
            face.dataset.cubeNodeId = id;
            boundary.append(face);
            parent.append(boundary);
            bridge = new ComfyVueCubeDropTargetBridge({
              face: boundary,
              nodes: [inn[i]!],
              setDropTarget: (node) => {
                h.dragOverNode = node as Node;
              },
            });
          }
        }
        const actual = face?.querySelector('.lg-node') ?? face;
        const hovered = actual ? (send(actual, 'dragover'), target()) : null;
        if (actual) send(actual, 'drop');
        await Promise.resolve();
        const dropped = target();
        if (actual) {
          send(actual, 'dragover');
          document.body.addEventListener('drop', (e) => e.stopPropagation(), { once: true });
          send(actual, 'drop');
        }
        const beforeLeave = target();
        send(h.canvas.canvas, 'dragleave');
        bridge?.dispose();
        rows.push({
          face: nativeMounted,
          downstream: !!actual,
          hovered,
          dropped,
          beforeLeave,
          left: target(),
          outer: String(n.id),
          inner: id,
        });
      }
      return {
        rows,
        seen,
        delivered,
        visible: [...document.querySelectorAll('[data-cube-node-id]')].map((e) => [
          e.getAttribute('data-cube-node-id'),
          e.closest('.lg-node')?.getAttribute('data-node-id'),
        ]),
      };
    }, OPERATION_HANG_GUARD_MS);
    const outcome = {
      mounted: state.rows.map((r) => r.face),
      downstream: state.rows.map((r) => r.downstream),
      targets: state.delivered,
      received: state.seen,
      offered: state.rows.map((r) => r.beforeLeave),
      cleared: state.rows.map((r) => r.left),
    };
    await observeInstalledBehavior(info, state, outcome);
    expect(
      outcome,
      'Each projected child receives the offered filename once, the hovered Cube changes from Source to Filter and leaving the canvas clears Comfy’s active target',
    ).toEqual({
      mounted: [true, true],
      downstream: [true, true],
      targets: ['inner0', 'inner0', 'inner1', 'inner1'],
      received: ['0:compatibility-swatch.png', '1:compatibility-swatch.png'],
      offered: ['inner0', 'inner1'],
      cleared: [null, null],
    });
  },
);
