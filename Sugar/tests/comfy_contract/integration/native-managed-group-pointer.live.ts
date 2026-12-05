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
  loadWorkflow,
} from '../support/NativeWorkflow.js';
import { observeInstalledBehavior } from '../support/InstalledObservation.js';
import type { Page } from '@playwright/test';
import type { ComfyNode, ComfyGraph } from '../../../frontend/comfyui/ui/types/graph.js';
import type { OverlayGraphHookLifecycle } from '../../../frontend/comfyui/ui/overlays/OverlayGraphHookLifecycle.js';
interface Member extends ComfyNode {
  id: number;
  pos: [number, number];
  size: [number, number];
  widgets: { name: string; value: unknown }[];
  connect(slot: number, n: Member, index: number): unknown;
  disconnectInput(index: number): void;
  getConnectionPos(input: boolean, slot: number): ArrayLike<number>;
}
interface Group {
  title: string;
  pos: [number, number];
  size: [number, number];
  resize(w: number, h: number): void;
}
interface Graph {
  _nodes: Member[];
  add(n: Member | Group): void;
  serialize(): { nodes: { id: number; pos: number[] }[]; groups: { title: string }[] };
}
interface Canvas {
  graph: Graph;
  canvas: HTMLCanvasElement;
  selected_nodes: Record<string, Member>;
  selectedItems: Set<Member>;
  selectItems(n: Member[]): void;
  onNodeMoved?(n: Member): unknown;
  onAfterChange?(): unknown;
  processMouseUp?(e: PointerEvent): unknown;
  draw(a: boolean, b: boolean): unknown;
  ds: { scale: number; offset: number[] };
  node_dragged: Member | null;
}
type HookOptions = ConstructorParameters<typeof OverlayGraphHookLifecycle>[0];
interface Manager {
  graphHooks: HookOptions;
  ensureGraphHooks(): void;
  collectMovedNodes(node: Member, canvas: Canvas): Member[];
  proximity: {
    setEnabled(v: boolean): void;
    runPreview(): void;
    isProximityEnabled(): boolean;
    schedulePreview(o: { graph: ComfyGraph }): void;
    executionDebugState(): { overlay: { output_id: unknown; input_id: unknown }[] };
  };
}
async function managed(page: Page) {
  await waitForWorkflowRestore(page);
  await setting(page, 'Comfy.VueNodes.Enabled', false);
  await loadWorkflow(page);
  return page.evaluateHandle(async () => {
    const { app } = await import('/scripts/app.js'),
      host = app as unknown as { graph: Graph; canvas: Canvas };
    const graph = host.graph,
      old = host.canvas;
    const base = '/extensions/SugarCubes/comfyui/ui/';
    const { setGroupSugarcubes } = (await import(base + 'graph/GroupMetadata.js')) as {
      setGroupSugarcubes(g: Group, o: unknown): void;
    };
    const {
      CubeContainmentService,
    }: typeof import('../../../frontend/comfyui/ui/layout/CubeContainmentService.js') =
      await import(base + 'layout/CubeContainmentService.js');
    const {
      OverlayGraphHookLifecycle,
    }: typeof import('../../../frontend/comfyui/ui/overlays/OverlayGraphHookLifecycle.js') =
      await import(base + 'overlays/OverlayGraphHookLifecycle.js');
    const lite = window.LiteGraph! as unknown as {
      createNode(s: string): Member;
      LGraphGroup: new (t: string) => Group;
      LGraphNode: { prototype: { __sugarcubes_collapse_manager: Manager } };
    };
    const manager = lite.LGraphNode.prototype.__sugarcubes_collapse_manager;
    const create = (type: string, x: number) => {
      const n = lite.createNode(type);
      n.pos = [x, 315];
      graph.add(n);
      return n;
    };
    const left = create('SugarCubes.CubeInput', 140),
      a = create('ImageInvert', 450),
      b = create('ImageInvert', 660),
      third = create('ImageInvert', 870),
      right = create('SugarCubes.CubeOutput', 1100);
    for (const n of [left, right])
      for (const [name, value] of Object.entries({
        cube_id: 'local/personal/Any/Bound.cube',
        instance_id: 'contained-graph',
        default_alias: 'Any/Bound',
        instance_alias: 'Contained',
      })) {
        const w = n.widgets.find((w) => w.name === name);
        if (w) w.value = value;
      }
    left.connect(0, a, 0);
    a.connect(0, b, 0);
    b.connect(0, third, 0);
    third.connect(0, right, 0);
    const group = new lite.LGraphGroup('Contained native movement');
    group.pos = [100, 100];
    group.resize(1450, 800);
    graph.add(group);
    setGroupSugarcubes(group, {
      managed: true,
      instance_id: 'contained-graph',
      markers: { inputs: [String(left.id)], outputs: [String(right.id)] },
      bounds: { x: 100, y: 100, w: 1450, h: 800, padding: 18, header: 31 },
    });
    const containment = manager.graphHooks.containmentService ?? CubeContainmentService.prototype,
      original = containment.enforceForNodes;
    const calls: { ids: string[]; members: string[]; clamped: number }[] = [];
    containment.enforceForNodes = function (options) {
      const answer = original.call(this, options);
      const index = this.buildIndex(graph as unknown as ComfyGraph),
        entry = index.instanceByNodeId.get(String(a.id));
      calls.push({
        ids: (options?.nodes ?? []).map((n) => String(n.id)),
        members: entry?.nodes.map((member) => String(member.id)) ?? [],
        clamped: answer.clamped,
      });
      return answer;
    };
    const thirdPos = Array.from(third.pos);
    const current = () => {
      const saved = graph.serialize();
      return {
        pos: [a, b, third].map((n) => Array.from(n.pos)),
        saved: [a, b, third].map((n) =>
          Array.from(saved.nodes.find((r) => String(r.id) === String(n.id))?.pos ?? []),
        ),
        serializedNodes: saved.nodes.map((n) => [n.id, Reflect.get(n, 'type'), n.pos]),
        nativeNodes: graph._nodes.map((n) => [n.id, n.type]),
        groupTitles: saved.groups.map((g) => g.title),
        group: saved.groups.some((g) => g.title === group.title),
        bounds: [...group.pos, ...group.size],
        calls: calls.splice(0),
        thirdPos,
        ids: [a.id, b.id, third.id].map(String),
      };
    };
    const settle = async () => {
      for (let i = 0; i < 4; i++) await new Promise(requestAnimationFrame);
    };
    const forwarded: string[] = [];
    return {
      current,
      async pointerStart() {
        await settle();
        const cv = host.canvas;
        const rect = cv.canvas.getBoundingClientRect();
        cv.ds.scale = 0.7;
        cv.ds.offset[0] = 80;
        cv.ds.offset[1] = 40;
        cv.draw(true, true);
        await settle();
        const x = rect.left + (a.pos[0] + 80 + 35) * 0.7,
          y = rect.top + (a.pos[1] + 40 - 12) * 0.7;
        return {
          x,
          y,
          end: rect.left + 95,
          initial: Array.from(a.pos),
          startBounds: [...group.pos, ...group.size],
        };
      },
      pointerEnd() {
        return {
          pos: Array.from(a.pos),
          membership: containment
            .buildIndex(graph as unknown as ComfyGraph)
            .instanceByNodeId.get(String(a.id))?.instanceId,
          group: group.title,
        };
      },
      async move(mode: 'modern' | 'historical' | 'rebound', single: boolean) {
        let canvas = host.canvas;
        const prior = canvas;
        let automaticRebound = true;
        if (mode === 'rebound') {
          const element = document.createElement('canvas');
          element.width = 900;
          element.height = 650;
          document.body.append(element);
          const Type = old.constructor as new (
            el: HTMLCanvasElement,
            g: Graph,
            o: unknown,
          ) => Canvas;
          canvas = new Type(element, graph, { skip_render: true, skip_events: true });
          host.canvas = canvas;
          canvas.onNodeMoved = function (n) {
            if (this === canvas && n === a) forwarded.push('move');
            return 'native move';
          };
          const originalUp = canvas.processMouseUp;
          canvas.processMouseUp = function (e) {
            if (this === canvas) forwarded.push('up');
            return originalUp?.call(this, e);
          };
          const nativeMove = canvas.onNodeMoved;
          manager.ensureGraphHooks();
          automaticRebound = canvas.onNodeMoved !== nativeMove;
        }
        canvas.selectItems(single ? [a] : [a, b]);
        const selection = Object.values(canvas.selected_nodes ?? {}).map((n) => String(n.id));
        if (mode === 'rebound' && !automaticRebound) {
          const life = new OverlayGraphHookLifecycle(manager.graphHooks);
          life.ensureGraphHooks();
        }
        const set = Object.getOwnPropertyDescriptor(canvas, 'selectedItems');
        if (mode === 'historical')
          Object.defineProperty(canvas, 'selectedItems', { value: undefined, configurable: true });
        a.pos = [-850, 323];
        if (!single) b.pos = [2100, 350];
        const outside = Array.from(a.pos);
        const geometry = [a, b].map((n) => ({
          id: n.id,
          posType: Object.prototype.toString.call(n.pos),
          sizeType: Object.prototype.toString.call(n.size),
          posArray: Array.isArray(n.pos),
          posView: ArrayBuffer.isView(n.pos),
          sizeArray: Array.isArray(n.size),
          sizeView: ArrayBuffer.isView(n.size),
          pos: Array.from(n.pos),
          size: Array.from(n.size),
        }));
        calls.length = 0;
        window.dispatchEvent(
          new CustomEvent('compatibility-contained-motion', {
            detail: { canvas, mode, single, a, b },
          }),
        );
        const hostSelection = Object.values(canvas.selected_nodes ?? {}).map((n) => String(n.id));
        const selectedForMove = manager.collectMovedNodes(a, canvas).map((n) => String(n.id));
        const beforeBounds = [...group.pos, ...group.size];
        const membership = containment
          .buildIndex(graph as unknown as ComfyGraph)
          .instanceByNodeId.get(String(a.id))?.instanceId;
        const response = canvas.onNodeMoved?.(a);
        if (mode === 'historical') {
          if (set) Object.defineProperty(canvas, 'selectedItems', set);
          else Reflect.deleteProperty(canvas, 'selectedItems');
        }
        const point = new PointerEvent('pointerup', {
          bubbles: true,
          clientX: 150,
          clientY: 170,
          button: 0,
        });
        canvas.canvas.dispatchEvent(point);
        if (single) {
          canvas.processMouseUp?.(new PointerEvent('pointerup', { clientX: 150, clientY: 170 }));
          canvas.onAfterChange?.();
        }
        await settle();
        const result = {
          ...current(),
          response,
          selection,
          hostSelection,
          selectedForMove,
          beforeBounds,
          membership,
          geometry,
          outside,
          forwarded: [...forwarded],
          automaticRebound,
        };
        if (mode === 'rebound') host.canvas = prior;
        return result;
      },
      release() {
        containment.enforceForNodes = original;
        host.canvas = old;
      },
    };
  });
}
function outcome(
  s: {
    pos: number[][];
    saved: number[][];
    group: boolean;
    bounds: number[];
    calls: { ids: string[]; members: string[]; clamped: number }[];
    thirdPos: number[];
    ids: string[];
  },
  count: number,
) {
  const inside = s.pos
    .slice(0, count)
    .every(
      (p) =>
        p[0]! >= s.bounds[0]! &&
        p[0]! < s.bounds[0]! + s.bounds[2]! &&
        p[1]! >= s.bounds[1]! &&
        p[1]! < s.bounds[1]! + s.bounds[3]!,
    );
  return {
    inside,
    persisted: JSON.stringify(s.pos) === JSON.stringify(s.saved) && s.group,
    unselected: JSON.stringify(s.pos[2]) === JSON.stringify(s.thirdPos),
    enforced: s.calls.some(
      (c) =>
        s.ids.slice(0, count).every((id) => c.ids.includes(id) && c.members.includes(id)) &&
        c.clamped === count,
    ),
  };
}
test(
  'two selected native graph nodes settle within their group without moving an unselected member',
  { tag: '@browser' },
  async ({ loaded: page }, info) => {
    const scene = await managed(page),
      modern = await scene.evaluate((s) => s.move('modern', false)),
      legacy = await scene.evaluate((s) => s.move('historical', false));
    await scene.evaluate((s) => s.release());
    const measured = {
      modern: outcome(modern, 2),
      legacy: outcome(legacy, 2),
      legacySelection: legacy.ids.slice(0, 2).every((id) => legacy.hostSelection.includes(id)),
      nativeSelection: modern.ids.slice(0, 2).every((id) => modern.hostSelection.includes(id)),
      selected: [modern, legacy].map(
        (s) =>
          s.ids.slice(0, 2).every((id) => s.selectedForMove.includes(id)) &&
          s.selectedForMove.length === 2,
      ),
    };
    await observeInstalledBehavior(info, { modern, legacy }, measured);
    const expected = { inside: true, persisted: true, unselected: true, enforced: true };
    expect(measured).toEqual({
      modern: expected,
      legacy: expected,
      legacySelection: true,
      nativeSelection: true,
      selected: [true, true],
    });
  },
);
test(
  'releasing a managed native drag preserves membership and saved containment after canvas rebinding',
  { tag: '@browser' },
  async ({ loaded: page }, info) => {
    const scene = await managed(page);
    const gesture = await scene.evaluate((s) => s.pointerStart());
    await page.mouse.move(gesture.x, gesture.y);
    await page.mouse.down();
    await page.mouse.move(gesture.end, gesture.y, { steps: 12 });
    await page.mouse.up();
    const released = await scene.evaluate((s) => s.pointerEnd());
    const first = await scene.evaluate((s) => s.move('modern', true)),
      rebound = await scene.evaluate((s) => s.move('rebound', true));
    await scene.evaluate((s) => s.release());
    const measured = {
      gestureMoved: released.pos[0] !== gesture.initial[0],
      memberRetained:
        released.membership === 'contained-graph' &&
        first.membership === released.membership &&
        rebound.membership === released.membership,
      first: outcome(first, 1),
      rebound: outcome(rebound, 1),
      automaticRebound: rebound.automaticRebound,
      forwarded: rebound.forwarded,
      returned: rebound.response,
    };
    await observeInstalledBehavior(info, { gesture, released, first, rebound }, measured);
    const expected = { inside: true, persisted: true, unselected: true, enforced: true };
    expect(measured).toEqual({
      gestureMoved: true,
      memberRetained: true,
      first: expected,
      rebound: expected,
      automaticRebound: true,
      forwarded: ['move', 'up'],
      returned: 'native move',
    });
  },
);
test(
  'pointer proximity follows the socket on a replacement graph container and clears the separated pair',
  { tag: '@browser' },
  async ({ loaded: page }, info) => {
    await waitForWorkflowRestore(page);
    await importIntoBlank(
      page,
      'use "Artificial-Sweetener/Base-Cubes/Compatibility.cube" as Left\nuse "Artificial-Sweetener/Base-Cubes/Invert.cube" as Right',
    );
    const result = await page.evaluate(async () => {
      const { app } = await import('/scripts/app.js'),
        h = app as unknown as { graph: Graph; canvas: Canvas },
        canvas = h.canvas,
        el = canvas.canvas;
      const manager = Reflect.get(window.LiteGraph!, 'LGraphNode')!.prototype
          .__sugarcubes_collapse_manager as Manager,
        p = manager.proximity;
      const path =
        '/extensions/SugarCubes/comfyui/ui/overlays/proximity/ProximityPointerMoveTracker.js';
      const {
        ProximityPointerMoveTracker,
      }: typeof import('../../../frontend/comfyui/ui/overlays/proximity/ProximityPointerMoveTracker.js') =
        await import(path);
      const left = h.graph._nodes.find((n) => n.title === 'Left')!,
        right = h.graph._nodes.find((n) => n.title === 'Right')!;
      right.disconnectInput(0);
      p.setEnabled(true);
      const expected = [String(left.id), String(right.id)].join('>');
      const calls: boolean[] = [],
        schedule = p.schedulePreview;
      p.schedulePreview = function (o) {
        calls.push(o.graph === (h.graph as unknown as ComfyGraph));
        return schedule.call(this, o);
      };
      const tracker = new ProximityPointerMoveTracker(p),
        surface = { graph: h.graph as unknown as ComfyGraph, node_dragged: right };
      const original = el.closest<HTMLElement>('.graph-canvas-container') ?? el.parentElement!,
        parent = el.parentElement!,
        next = el.nextSibling;
      const read = () =>
        p
          .executionDebugState()
          .overlay.map((v) => [String(v.output_id), String(v.input_id)].join('>'));
      const event = (target: Element) => {
        const socket = right.getConnectionPos(true, 0);
        const r = el.getBoundingClientRect();
        target.dispatchEvent(
          new PointerEvent('pointermove', {
            bubbles: true,
            clientX: r.left + (socket[0]! + canvas.ds.offset[0]!) * canvas.ds.scale,
            clientY: r.top + (socket[1]! + canvas.ds.offset[1]!) * canvas.ds.scale,
            buttons: 1,
          }),
        );
      };
      const run = async (container: HTMLElement) => {
        const child = document.createElement('span');
        container.append(child);
        const outside = document.createElement('div');
        document.body.append(outside);
        tracker.attach(el, surface);
        right.pos = [left.pos[0] + left.size[0] + 800, left.pos[1]];
        p.runPreview();
        calls.length = 0;
        right.pos = [left.pos[0] + left.size[0] + 30, left.pos[1]];
        event(outside);
        const external = calls.length;
        event(child);
        const accepted = calls.includes(true);
        for (let i = 0; i < 12 && !read().includes(expected); i++)
          await new Promise(requestAnimationFrame);
        const near = read();
        right.pos = [left.pos[0] + left.size[0] + 800, left.pos[1]];
        calls.length = 0;
        event(child);
        const clearedOnCurrent = calls.includes(true);
        for (let i = 0; i < 12 && read().includes(expected); i++)
          await new Promise(requestAnimationFrame);
        child.remove();
        outside.remove();
        return { near, far: read(), accepted, clearedOnCurrent, external };
      };
      const first = await run(original);
      const replacement = document.createElement('div');
      replacement.className = 'graph-canvas-container';
      replacement.id = 'compatibility-replaced-graph';
      document.body.append(replacement);
      const inner = document.createElement('div');
      replacement.append(inner);
      inner.append(el);
      window.dispatchEvent(
        new CustomEvent('compatibility-replaced-container', { detail: replacement }),
      );
      const rebound = await run(replacement);
      parent.insertBefore(el, next);
      replacement.remove();
      p.schedulePreview = schedule;
      return { first, rebound, expected };
    });
    await observeInstalledBehavior(info, result, { first: result.first, rebound: result.rebound });
    const expected = {
      near: [result.expected],
      far: [],
      accepted: true,
      clearedOnCurrent: true,
      external: 0,
    };
    expect([result.first, result.rebound]).toEqual([expected, expected]);
  },
);
