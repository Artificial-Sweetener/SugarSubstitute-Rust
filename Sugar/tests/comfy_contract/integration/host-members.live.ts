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
/** Compare the actual live host objects used throughout the source dependency inventory. */
import { readFile } from 'node:fs/promises';
import { test, expect } from '../support/LiveComfy.js';

import {
  LINKED_IMAGES_WORKFLOW,
  command,
  loadWorkflow,
  setting,
} from '../support/NativeWorkflow.js';
import type {
  ComfyApplication,
  ComfyGraph,
  ComfyNode,
} from '../../../frontend/comfyui/ui/types/graph.js';

import { nativeMemberRequests } from '../support/NativeMemberRequests.js';

test('live host members consumed by SugarCubes remain reachable on the representative graph', async ({
  loaded: page,
}) => {
  const inventory = JSON.parse(
    await readFile(new URL('../support/host-dependencies.json', import.meta.url), 'utf8'),
  ) as Record<string, string[]>;
  const members = await page.evaluate(
    async ({ targets, workflow }) => {
      const { app } = await import('/scripts/app.js');
      const host = app as unknown as {
        loadGraphData(value: unknown): Promise<void>;
        graph: ComfyGraph & { getNodeById(id: number): ComfyNode | null };
      };
      await host.loadGraphData(workflow);
      const link = host.graph.getLink?.(1);
      const manager: unknown = Reflect.get(app, 'extensionManager');
      const node = window.LiteGraph?.createNode('EmptyImage');
      const ui: unknown = Reflect.get(app, 'ui');
      const graphHelpers = '/extensions/SugarCubes/comfyui/ui/graph/GraphQuery.js';
      const { getGraphGroups }: typeof import('../../../frontend/comfyui/ui/graph/GraphQuery.js') =
        await import(graphHelpers);
      const objects: Record<string, unknown> = {
        group: getGraphGroups(host.graph).find((group) => group.title === 'SugarCubes slot group'),
        input: host.graph.getNodeById(2)?.inputs?.[0],
        app,
        ui,
        settings: ui && typeof ui === 'object' ? Reflect.get(ui, 'settings') : null,
        graph: app.graph,
        canvas: Reflect.get(app, 'canvas'),
        litegraph: window.LiteGraph,
        api: Reflect.get(app, 'api'),
        extensionmanager: manager,
        workflow: manager && typeof manager === 'object' ? Reflect.get(manager, 'workflow') : null,
        node,
        link,
        widget: node?.widgets?.[0],
        output: node?.outputs?.[0],
      };
      const result: Record<string, Record<string, string>> = {};
      function valueKind(host: object, key: string): string {
        try {
          const value: unknown = Reflect.get(host, key);
          if (value === null) return 'null';
          if (typeof value === 'function') return 'callable';
          if (Array.isArray(value)) return 'array';
          if (ArrayBuffer.isView(value)) return 'buffer view';
          if (value instanceof Map) return 'map';
          if (value instanceof Set) return 'set';
          return typeof value;
        } catch (error) {
          return error instanceof Error ? 'throws ' + error.name : 'throws';
        }
      }
      for (const { owner, key } of targets) {
        if (!Object.hasOwn(objects, owner))
          throw new Error('Missing installed sample for ' + owner + '.' + key);
        const host = objects[owner];
        if (!host || (typeof host !== 'object' && typeof host !== 'function') || !(key in host))
          continue;
        (result[owner] ??= {})[key] = valueKind(host, key);
      }
      return result;
    },
    {
      targets: nativeMemberRequests(inventory),
      workflow: {
        ...LINKED_IMAGES_WORKFLOW,
        groups: [
          { id: 7, title: 'SugarCubes slot group', bounding: [50, 50, 640, 300], flags: {} },
        ],
      },
    },
  );
  expect
    .soft(Object.keys(members))
    .toEqual(
      expect.arrayContaining([
        'app',
        'graph',
        'canvas',
        'node',
        'widget',
        'input',
        'output',
        'group',
        'link',
      ]),
    );
  expect(JSON.stringify(members, null, 2)).toMatchSnapshot('native-members.json');
});

test('node layout measures and restores an actual native node in both renderer conventions', async ({
  loaded: page,
}) => {
  const measured = await page.evaluate(async (workflow) => {
    const { app } = await import('/scripts/app.js');
    const url = '/extensions/SugarCubes/comfyui/ui/geometry/ComfyNodeGeometry.js';
    const geometry: typeof import('../../../frontend/comfyui/ui/geometry/ComfyNodeGeometry.js') =
      await import(url);
    const host = app as typeof app & {
      loadGraphData(graph: unknown): Promise<void>;
      graph: { getNodeById(id: number): ComfyNode | null };
    };
    await host.loadGraphData(workflow);
    const node = host.graph.getNodeById(1);
    if (!node?.flags) throw new Error('Comfy did not restore EmptyImage with its layout flags.');
    const restored = geometry.measureNodePresentationRect(node);
    const restoredOrigin = restored && [restored.x, restored.y];
    const rect = { x: 120, y: 190, w: 270, h: 140 };
    const measurements = [];
    for (const renderer of ['litegraph', 'vue'] as const) {
      for (const collapsed of [false, true]) {
        node.flags.collapsed = collapsed;
        geometry.writeNodePresentationPosition(node, rect, renderer);
        const read = geometry.measureNodePresentationRect(node, { renderer, document: null });
        measurements.push({
          renderer,
          collapsed,
          origin: read && [read.x, read.y],
          hasArea: Boolean(read && read.w > 0 && read.h > 0),
          nativeOrigin: node.pos && [node.pos[0], node.pos[1]],
        });
      }
    }
    return { restoredOrigin, moves: measurements };
  }, LINKED_IMAGES_WORKFLOW);
  expect
    .soft(measured.restoredOrigin, 'position restored from the workflow before any layout writes')
    .toEqual([100, 100]);
  for (const [i, renderer] of (['litegraph', 'vue'] as const).entries()) {
    for (const [j, collapsed] of [false, true].entries()) {
      expect.soft(measured.moves[2 * i + j]).toEqual({
        renderer,
        collapsed,
        origin: [120, 190],
        hasArea: true,
        nativeOrigin: [120, renderer === 'vue' || collapsed ? 220 : 190],
      });
    }
  }
});

test('advanced disclosure and native field visibility survive a full widget lifecycle', async ({
  loaded: page,
}) => {
  const result = await page.evaluate(async () => {
    const advancedUrl = '/extensions/SugarCubes/comfyui/ui/surface/NativeAdvancedInputControl.js';
    const {
      nativeAdvancedInputControl,
    }: typeof import('../../../frontend/comfyui/ui/surface/NativeAdvancedInputControl.js') =
      await import(advancedUrl);
    const fieldsUrl = '/extensions/SugarCubes/comfyui/ui/surface/NativeNodeFields.js';
    const {
      NativeNodeFields,
    }: typeof import('../../../frontend/comfyui/ui/surface/NativeNodeFields.js') = await import(
      fieldsUrl
    );
    const node = window.LiteGraph?.createNode('EmptyImage');
    const width = node?.widgets?.find((widget) => widget.name === 'width');
    if (!node || !width) throw new Error('The native EmptyImage width field is missing.');
    let refreshes = 0;
    const control = () =>
      nativeAdvancedInputControl(node, () => {
        refreshes++;
      });
    const initiallyOrdinary = control() === null;
    width.advanced = true;
    const advanced = control();
    const initial = advanced?.shown();
    advanced?.setShown(true);
    const shown = advanced?.shown();
    advanced?.setShown(true);
    advanced?.setShown(false);
    const presentationUrl =
      '/extensions/SugarCubes/comfyui/ui/surface/NativePresentationWidgets.js';
    const {
      nativePresentationWidgets,
    }: typeof import('../../../frontend/comfyui/ui/surface/NativePresentationWidgets.js') =
      await import(presentationUrl);
    const fields = new NativeNodeFields(node, 'proof', document);
    const field = fields.mountNumber('Probe', () => {}, { min: 0, max: 10, step: 1, precision: 0 });
    field.update(7, false, true);
    const widget = nativePresentationWidgets(node).find((item) => item.label === 'Probe');
    if (!widget) throw new Error('The registered presentation field is missing.');
    const active = [widget.value, widget.hidden, widget.disabled];
    field.update(8, false, false);
    const hidden = [widget.value, widget.hidden, widget.disabled];
    field.update(9, false, true);
    const restored = [widget.value, widget.hidden, widget.disabled];
    field.dispose();
    return {
      initiallyOrdinary,
      initial,
      shown,
      closed: advanced?.shown(),
      refreshes,
      active,
      hidden,
      restored,
      released: [widget.value, widget.hidden, widget.disabled],
      removed: !nativePresentationWidgets(node).includes(widget),
    };
  });
  expect(result).toEqual({
    initiallyOrdinary: true,
    initial: false,
    shown: true,
    closed: false,
    refreshes: 2,
    active: [7, false, false],
    hidden: [8, true, false],
    restored: [9, false, false],
    released: ['', true, true],
    removed: true,
  });
});

test('editing native dimensions notifies the owning widget and survives saving and reopening the workflow', async ({
  loaded: page,
}) => {
  await loadWorkflow(page);
  const actual = await page.evaluate(async () => {
    const { app } = await import('/scripts/app.js');
    const host = app as unknown as {
      graph: ComfyGraph & {
        getNodeById(id: number): ComfyNode;
        serialize(): { nodes: { id: number; widgets_values: unknown[] }[] };
      };
      loadGraphData(data: unknown): Promise<void>;
    };
    const path = '/extensions/SugarCubes/comfyui/ui/';
    const {
      ComfyDimensionAuthorityWriter,
    }: typeof import('../../../frontend/comfyui/ui/input_canvas/infrastructure/ComfyDimensionAuthorityWriter.js') =
      await import(path + 'input_canvas/infrastructure/ComfyDimensionAuthorityWriter.js');
    const {
      captureNodeWidgetValues,
    }: typeof import('../../../frontend/comfyui/ui/graph/WorkflowWidgetSnapshotCapture.js') =
      await import(path + 'graph/WorkflowWidgetSnapshotCapture.js');
    const node: ComfyNode = host.graph.getNodeById(1);
    const width = node.widgets?.find((widget) => widget.name === 'width');
    if (!width) throw new Error('EmptyImage must expose its native width widget');
    const previous = node.onWidgetChanged;
    const descriptor = Object.getOwnPropertyDescriptor(node, 'onWidgetChanged');
    const notifications: unknown[] = [];
    const callbacks: unknown[] = [];
    const callback = width.callback;
    const callbackDescriptor = Object.getOwnPropertyDescriptor(width, 'callback');
    width.callback = function (this: unknown, ...args: unknown[]) {
      callbacks.push({ receiver: this === width, arguments: args, value: width.value });
      return callback?.apply(this, args);
    };
    node.onWidgetChanged = function (this: unknown, ...args: unknown[]) {
      notifications.push([this === node, args[0], args[1], args[2], args[3] === width]);
      if (typeof previous === 'function') return previous.apply(this, args);
    };
    try {
      const writer = new ComfyDimensionAuthorityWriter(
        () => node,
        () => host.graph,
      );
      writer.write([{ node: '1', output: 0, width: 'width', height: 'height' }], 64, 16);
    } finally {
      if (descriptor) Object.defineProperty(node, 'onWidgetChanged', descriptor);
      else delete node.onWidgetChanged;
      if (callbackDescriptor) Object.defineProperty(width, 'callback', callbackDescriptor);
      else delete width.callback;
    }
    const snapshot = captureNodeWidgetValues(node);
    const saved = host.graph.serialize() as { nodes: { id: number; widgets_values: unknown[] }[] };
    const serialized = saved.nodes.find((item) => item.id === 1)?.widgets_values.slice(0, 2);
    await host.loadGraphData(saved);
    const restored = captureNodeWidgetValues(host.graph.getNodeById(1));
    return {
      callbacks,
      notifications,
      captured: [snapshot.width, snapshot.height],
      serialized,
      reopened: [restored.width, restored.height],
    };
  });
  await test.info().attach('measured-host-state', {
    body: JSON.stringify(actual),
    contentType: 'application/json',
  });
  expect(actual).toEqual({
    callbacks: [{ receiver: true, arguments: [64], value: 64 }],
    notifications: [[true, 'width', 64, 32, true]],
    captured: [64, 16],
    serialized: [64, 16],
    reopened: [64, 16],
  });
});

test('native proximity sockets retain their graph coordinates through renderer transitions', async ({
  loaded: page,
}) => {
  await page.evaluate(async (workflow) => {
    const { app } = await import('/scripts/app.js');
    const host = app as unknown as { loadGraphData(data: unknown): Promise<void> };
    await host.loadGraphData(workflow);
  }, LINKED_IMAGES_WORKFLOW);
  const card = page.locator('.lg-node[data-node-id="2"]');
  const measurements = [];
  for (const nodes2 of [true, false, true]) {
    await setting(page, 'Comfy.VueNodes.Enabled', nodes2);
    if (nodes2) await expect(card).toBeVisible();
    else await expect(card).toHaveCount(0);
    measurements.push(
      await page.evaluate(async () => {
        const { app } = await import('/scripts/app.js');
        const path = '/extensions/SugarCubes/comfyui/ui/overlays/proximity/ComfyGraphGeometry.js';
        const {
          ComfyGraphGeometry,
        }: typeof import('../../../frontend/comfyui/ui/overlays/proximity/ComfyGraphGeometry.js') =
          await import(path);
        const graph = app.graph as unknown as { getNodeById(id: number): ComfyNode };
        const source = graph.getNodeById(1);
        const target = graph.getNodeById(2);
        const geometry = new ComfyGraphGeometry(console);
        return {
          output: geometry.slotPosition(source, true, 0),
          input: geometry.slotPosition(target, false, 0),
        };
      }),
    );
  }
  await test.info().attach('measured-host-state', {
    body: JSON.stringify(measurements),
    contentType: 'application/json',
  });
  const reference = measurements.map(({ input, output }, index) => ({
    renderer: ['Nodes 2.0', 'Nodes 1.0', 'Nodes 2.0 restored'][index],
    output: output.map((coordinate) => Math.round(coordinate * 10) / 10),
    input: input.map((coordinate) => Math.round(coordinate * 10) / 10),
  }));
  await test.info().attach('measured-host-outcome', {
    body: JSON.stringify(reference),
    contentType: 'application/json',
  });
  expect(JSON.stringify(reference, null, 2)).toMatchSnapshot('native-proximity-sockets.json');
});

test('the Cube-root notifier delivers the graphCleared notification to native API subscribers', async ({
  loaded: page,
}) => {
  const delivery = await page.evaluate(async () => {
    const { api } = await import('/scripts/api.js');
    const url = '/extensions/SugarCubes/comfyui/ui/affordance/ComfyGraphClearNotifier.js';
    const {
      notifyComfyGraphCleared,
    }: typeof import('../../../frontend/comfyui/ui/affordance/ComfyGraphClearNotifier.js') =
      await import(url);
    if (!(api instanceof EventTarget)) throw new Error('Comfy API has no native event target');
    const events: { type: string; fromApi: boolean; detail: unknown }[] = [];
    const warnings: string[] = [];
    const collect = (event: Event) => {
      events.push({
        type: event.type,
        fromApi: event.target === api,
        detail: event instanceof CustomEvent ? event.detail : undefined,
      });
    };
    api.addEventListener('graphCleared', collect);
    try {
      notifyComfyGraphCleared(api, { warn: (message: string) => warnings.push(message) });
    } finally {
      api.removeEventListener('graphCleared', collect);
    }
    return { events, warnings };
  });
  await test.info().attach('measured-host-state', {
    body: JSON.stringify(delivery),
    contentType: 'application/json',
  });
  expect(delivery).toEqual({
    events: [{ type: 'graphCleared', fromApi: true, detail: null }],
    warnings: [],
  });
});

test('advanced field changes bracket each real edit on the attached graph and skip repeated choices', async ({
  loaded: page,
}) => {
  await loadWorkflow(page);
  const transitions = await page.evaluate(async () => {
    const { app } = await import('/scripts/app.js');
    const graph = (
      app as unknown as { graph: ComfyGraph & { getNodeById(id: number): ComfyNode | null } }
    ).graph;
    const node = graph.getNodeById(1);
    if (!node || node.graph !== graph)
      throw new Error('EmptyImage must belong to the loaded workflow graph');
    const width = node.widgets?.find((widget) => widget.name === 'width');
    if (!width) throw new Error('The native width field is missing');
    const url = '/extensions/SugarCubes/comfyui/ui/surface/NativeAdvancedInputControl.js';
    const {
      nativeAdvancedInputControl,
    }: typeof import('../../../frontend/comfyui/ui/surface/NativeAdvancedInputControl.js') =
      await import(url);
    width.advanced = true;
    const events: [string, boolean][] = [];
    const control = nativeAdvancedInputControl(node, () =>
      events.push(['refresh', node.showAdvanced === true]),
    );
    if (!control) throw new Error('The width field must expose advanced disclosure');
    const initial = control.shown();
    const restore: (() => void)[] = [];
    try {
      for (const key of ['beforeChange', 'afterChange'] as const) {
        const method = graph[key];
        if (typeof method !== 'function')
          throw new Error('Missing native graph history method ' + key);
        const previous = Object.getOwnPropertyDescriptor(graph, key);
        Object.defineProperty(graph, key, {
          configurable: true,
          value: function (this: ComfyGraph, ...args: unknown[]) {
            if (this !== graph) throw new Error('Incorrect graph receiver for ' + key);
            events.push([key, node.showAdvanced === true]);
            return Reflect.apply(method, this, args);
          },
        });
        restore.push(() => {
          if (previous) Object.defineProperty(graph, key, previous);
          else Reflect.deleteProperty(graph, key);
        });
      }
      control.setShown(!initial);
      control.setShown(!initial);
      control.setShown(initial);
      return { initial, events };
    } finally {
      for (const reset of restore.reverse()) reset();
    }
  });
  await test.info().attach('measured-host-state', {
    body: JSON.stringify(transitions),
    contentType: 'application/json',
  });
  const { initial, events } = transitions;
  expect
    .soft(initial, 'Advanced fields on the loaded EmptyImage must initially be closed')
    .toBe(false);
  expect(
    events,
    'The live graph must observe the old state at begin and the new state at finish before refresh',
  ).toEqual([
    ['beforeChange', initial],
    ['afterChange', !initial],
    ['refresh', !initial],
    ['beforeChange', !initial],
    ['afterChange', initial],
    ['refresh', initial],
  ]);
});

test('native graph observers deliver insertion and removal once and release the listener', async ({
  loaded: page,
}) => {
  const observations = await page.evaluate(async () => {
    const { app } = await import('/scripts/app.js');
    const url = '/extensions/SugarCubes/comfyui/ui/surface/NativeSubgraphChangeObserver.js';
    const {
      NativeSubgraphChangeObserver,
    }: typeof import('../../../frontend/comfyui/ui/surface/NativeSubgraphChangeObserver.js') =
      await import(url);
    const graph = app.graph as ComfyGraph;
    const node = window.LiteGraph?.createNode('EmptyImage') as ComfyNode | undefined;
    if (!node || typeof graph?.add !== 'function' || typeof graph.remove !== 'function')
      throw new Error('The installed graph must accept and remove an EmptyImage node');
    const batches: string[][] = [];
    const observer = new NativeSubgraphChangeObserver(
      graph,
      (changes) => {
        batches.push(
          changes.map((change) => (change.info === node ? change.kind : 'unexpected node')),
        );
      },
      (kind) => kind !== 'change',
    );
    try {
      graph.add(node);
      graph.remove(node);
      observer.flush();
    } finally {
      observer.dispose();
      if (node.graph === graph) graph.remove(node);
    }
    try {
      graph.add(node);
    } finally {
      if (node.graph === graph) graph.remove(node);
    }
    await Promise.resolve();
    return batches;
  });
  expect(
    observations,
    'One batch must preserve native node identity and insertion/removal order. A released observer stays silent.',
  ).toEqual([['add', 'remove']]);
});

test('modal backdrop panning moves the native viewport by the drag distance at its current zoom', async ({
  loaded: page,
}) => {
  await loadWorkflow(page);
  const state = await page.evaluate(async () => {
    const { app } = await import('/scripts/app.js');
    const base = '/extensions/SugarCubes/comfyui/ui/';
    const { ComfyAdapter }: typeof import('../../../frontend/comfyui/ui/core/ComfyAdapter.js') =
      await import(base + 'core/ComfyAdapter.js');
    const {
      CreateModalGraphNavigator,
    }: typeof import('../../../frontend/comfyui/ui/dialogs/CreateModalGraphNavigator.js') =
      await import(base + 'dialogs/CreateModalGraphNavigator.js');
    const host = app as unknown as ComfyApplication;
    const adapter = new ComfyAdapter({ app: host });
    const navigator = new CreateModalGraphNavigator({ adapter });
    const canvas = navigator.resolveCanvas();
    const ds = canvas?.ds;
    if (!canvas || !ds || typeof ds.scale !== 'number' || !ds.offset || ds.offset.length < 2)
      throw new Error('The native viewport must expose a scale and two offsets');
    const [x, y] = ds.offset;
    if (x === undefined || y === undefined) throw new Error('Missing native viewport coordinates');
    const zoom = ds.scale;
    try {
      navigator.panBy(24, -12);
      return {
        primary: canvas === host.canvas,
        core: canvas === adapter.getCanvas(),
        zoom,
        storage: Object.prototype.toString.call(ds.offset),
        before: [x, y],
        after: [ds.offset[0], ds.offset[1]],
      };
    } finally {
      ds.offset[0] = x;
      ds.offset[1] = y;
      canvas.setDirty?.(true, true);
    }
  });
  await test.info().attach('measured-host-state', {
    body: JSON.stringify(state),
    contentType: 'application/json',
  });
  expect(state.core).toBe(true);
  const [x, y] = state.before;
  const [pannedX, pannedY] = state.after;
  if (x === undefined || y === undefined || pannedX === undefined || pannedY === undefined)
    throw new Error('Missing viewport offsets');
  expect(pannedX, 'Horizontal viewport offset after a 24 px drag on ' + state.storage).toBeCloseTo(
    x + 24 / state.zoom,
    3,
  );
  expect(pannedY, 'Vertical viewport offset after a -12 px drag on ' + state.storage).toBeCloseTo(
    y - 12 / state.zoom,
    3,
  );
});

test('collapsed native nodes keep their title anchor and regain their expanded Cube bounds across renderers', async ({
  loaded: page,
}) => {
  await page.evaluate(async (workflow) => {
    const { app } = await import('/scripts/app.js');
    await (app as unknown as { loadGraphData(data: unknown): Promise<void> }).loadGraphData(
      workflow,
    );
  }, LINKED_IMAGES_WORKFLOW);
  const card = page.locator('.lg-node[data-node-id="1"]');
  for (const vue of [true, false, true]) {
    await setting(page, 'Comfy.VueNodes.Enabled', vue);
    if (vue) await expect(card).toBeVisible();
    else await expect(card).toHaveCount(0);
    const { expanded, collapsed, restored, titleHeight } = await page.evaluate(async () => {
      const { app } = await import('/scripts/app.js');
      const module = '/extensions/SugarCubes/comfyui/ui/graph/CubeBounds.js';
      const {
        computeInstanceBounds,
      }: typeof import('../../../frontend/comfyui/ui/graph/CubeBounds.js') = await import(module);
      type NativeNode = ComfyNode & {
        pos: ArrayLike<number>;
        size: ArrayLike<number>;
        collapse(force?: boolean): void;
        getBounding(): ArrayLike<number>;
      };
      const node = (app.graph as unknown as { getNodeById(id: number): NativeNode }).getNodeById(1);
      const titleHeight = Number(LiteGraph.NODE_TITLE_HEIGHT);
      const measure = () => ({
        collapsed: node.flags?.collapsed === true,
        vectorPosition: Array.isArray(node.pos) || ArrayBuffer.isView(node.pos),
        vectorSize: Array.isArray(node.size) || ArrayBuffer.isView(node.size),
        nativePosition: Array.from(node.pos),
        nativeSize: Array.from(node.size),
        nativeBounds: Array.from(node.getBounding()),
        frame: computeInstanceBounds([node], []),
      });
      const expanded = measure();
      node.collapse();
      let collapsed;
      try {
        collapsed = measure();
      } finally {
        node.collapse();
      }
      return {
        titleHeight: Number.isFinite(titleHeight) ? titleHeight : 30,
        expanded,
        collapsed,
        restored: measure(),
      };
    });
    await test.info().attach('measured-host-state', {
      body: JSON.stringify({ vue, expanded, collapsed, restored, titleHeight }),
      contentType: 'application/json',
    });
    expect([expanded.collapsed, collapsed.collapsed, restored.collapsed]).toEqual([
      false,
      true,
      false,
    ]);
    for (const state of [expanded, collapsed]) {
      const usePosition = state.vectorPosition && (state.collapsed || state.vectorSize);
      const [x, y] = (usePosition ? state.nativePosition : state.nativeBounds) as [number, number];
      const top = usePosition && state.collapsed ? y - titleHeight : y;
      const [w, h] = (
        usePosition && !state.collapsed ? state.nativeSize : state.nativeBounds.slice(2)
      ) as [number, number];
      expect(w).toBeGreaterThan(0);
      expect(h).toBeGreaterThan(0);
      expect(state.frame).toEqual({ minX: x, minY: top, maxX: x + w, maxY: top + h });
    }
    const reference = { minX: 100, minY: 70, maxX: 370, maxY: 246 };
    expect(expanded.frame, 'Pinned EmptyImage frame including its native title').toEqual(reference);
    expect(
      collapsed.frame,
      'Pinned immediate layout after toggling the native collapse flag',
    ).toEqual(reference);
    expect(restored.frame).toEqual(expanded.frame);
  }
});

test('Cube placement uses the mounted drawing element for the viewport center before a pointer is recorded', async ({
  loaded: page,
}) => {
  await setting(page, 'SugarCubes.OutputCanvas.Visible', false);
  await loadWorkflow(page);
  const pane = page.locator('.sc-output-workspace-pane');
  await expect(pane).toBeAttached();
  await expect(pane).toBeHidden();
  const drawing = page.locator('#graph-canvas');
  const closedWidth = await drawing.evaluate((element) => element.getBoundingClientRect().width);
  const panel = page.locator('.graph-canvas-panel');
  try {
    for (const paneOpen of [false, true]) {
      if (paneOpen) {
        await command(page, 'SugarCubes.ToggleOutputCanvas');
        await expect(pane).toBeVisible();
        await expect
          .poll(() => drawing.evaluate((element) => element.getBoundingClientRect().width))
          .toBeLessThan(closedWidth);
        await expect
          .poll(() =>
            drawing.evaluate((element) => {
              const root = document.getElementById('graph-canvas-container');
              return element.getBoundingClientRect().width === root?.getBoundingClientRect().width;
            }),
          )
          .toBe(true);
      }
      const measured = await page.evaluate(async () => {
        const { app } = await import('/scripts/app.js');
        const url = '/extensions/SugarCubes/comfyui/ui/import/ComfyCanvasDropOriginAdapter.js';
        const {
          ComfyCanvasDropOriginAdapter,
        }: typeof import('../../../frontend/comfyui/ui/import/ComfyCanvasDropOriginAdapter.js') =
          await import(url);
        const coordinatesUrl = '/extensions/SugarCubes/comfyui/ui/core/ComfyCanvasTransform.js';
        const {
          optionalComfyCanvasOffset,
        }: typeof import('../../../frontend/comfyui/ui/core/ComfyCanvasTransform.js') =
          await import(coordinatesUrl);
        const host = app as unknown as {
          canvas: {
            canvas: HTMLCanvasElement;
            ds: { scale: number; offset: [number, number] };
            convertCanvasToOffset(point: [number, number]): [number, number];
          };
        };
        const native = host.canvas;
        const element = native.canvas;
        const rect = element.getBoundingClientRect();
        const center: [number, number] = [rect.width / 2, rect.height / 2];
        const calls: [number, number][] = [];
        const placement = new ComfyCanvasDropOriginAdapter({
          getCanvas: () => ({
            canvas: element,
            convertCanvasToOffset(point) {
              calls.push([...point]);
              return native.convertCanvasToOffset(point);
            },
          }),
          logger: console,
        });
        const transform = native.ds;
        const { scale, offset } = transform;
        const [previousX, previousY] = offset;
        try {
          transform.scale = 2;
          offset[0] = 17;
          offset[1] = -11;
          return {
            mounted: element === document.getElementById('graph-canvas'),
            center,
            expected: [center[0] / 2 - 17, center[1] / 2 + 11],
            placed: placement.compute(),
            embedded: optionalComfyCanvasOffset(native, center),
            calls,
          };
        } finally {
          transform.scale = scale;
          offset[0] = previousX;
          offset[1] = previousY;
        }
      });
      const paneWidth = await pane.evaluate((element) => element.getBoundingClientRect().width);
      const panelWidth = await panel.evaluate((element) => element.getBoundingClientRect().width);
      const drawingWidth = measured.center[0] * 2;
      await test.info().attach('measured-host-state', {
        body: JSON.stringify({ paneOpen, paneWidth, panelWidth, drawingWidth, ...measured }),
        contentType: 'application/json',
      });
      expect(measured.mounted).toBe(true);
      expect(measured.center.every((value) => value > 0)).toBe(true);
      expect(measured.calls).toEqual([measured.center]);
      expect
        .soft(
          measured.placed,
          'Cube placement maps the viewport center through native 2x zoom and pan',
        )
        .toEqual(measured.expected);
      expect
        .soft(
          measured.embedded,
          'Embedded widget hit coordinates map to the same graph point at native 2x zoom and pan',
        )
        .toEqual(measured.expected);
      expect
        .soft(drawingWidth, 'Mounted drawing element must span the visible graph panel')
        .toBe(panelWidth);
      expect
        .soft(drawingWidth, 'Output pane must reserve its full width from the drawing element')
        .toBe(closedWidth - paneWidth);
    }
  } finally {
    await setting(page, 'SugarCubes.OutputCanvas.Visible', false);
  }
});

test('a linked width socket removes only its bound Cube control and disconnecting restores it', async ({
  loaded: page,
}) => {
  await loadWorkflow(page);
  const captures = await page.evaluate(async () => {
    const { app } = await import('/scripts/app.js');
    const url = '/extensions/SugarCubes/comfyui/ui/surface/CubeFaceWidgetPolicy.js';
    const {
      cubeFaceUnconsumedWidgets,
    }: typeof import('../../../frontend/comfyui/ui/surface/CubeFaceWidgetPolicy.js') = await import(
      url
    );
    interface SavedSocket {
      name: string;
      type: string;
      link?: number | null;
      widget?: { name: string };
    }
    interface SavedNode {
      id: number;
      type: string;
      inputs: SavedSocket[];
    }
    const host = app as unknown as {
      graph: {
        serialize(): {
          nodes: SavedNode[];
          links: unknown[];
          last_node_id: number;
          last_link_id: number;
        };
        getNodeById(id: number): ComfyNode & { disconnectInput(slot: number): void };
      };
      loadGraphData(data: unknown): Promise<void>;
    };
    const saved = structuredClone(host.graph.serialize());
    const image = saved.nodes.find((node) => node.id === 1);
    if (!image) throw new Error('EmptyImage is missing from the saved graph');
    let slot = image.inputs.findIndex((input) => input.name === 'width');
    if (slot < 0) slot = image.inputs.length;
    image.inputs[slot] = { name: 'width', type: 'INT', link: 1, widget: { name: 'width' } };
    const integer = {
      id: 2,
      type: 'PrimitiveInt',
      pos: [20, 20],
      size: [160, 100],
      flags: {},
      order: 0,
      mode: 0,
      inputs: [],
      outputs: [{ name: 'INT', type: 'INT', links: [1] }],
      properties: {},
      widgets_values: [32, 'fixed'],
    };
    saved.nodes.push(integer);
    saved.links = [[1, 2, 0, 1, slot, 'INT']];
    saved.last_node_id = 2;
    saved.last_link_id = 1;
    await host.loadGraphData(saved);
    const read = () => {
      const node = host.graph.getNodeById(1);
      const widthSlot = node.inputs?.findIndex((input) => input.widget?.name === 'width') ?? -1;
      const width = node.inputs?.[widthSlot];
      const controls = cubeFaceUnconsumedWidgets(node).map((widget) => widget.name);
      return {
        widthSlot,
        binding: width?.widget?.name,
        linked: width?.link != null,
        widthControl: controls.includes('width'),
        heightControl: controls.includes('height'),
      };
    };
    const connected = read();
    await host.loadGraphData(structuredClone(host.graph.serialize()));
    const reopened = read();
    if (reopened.widthSlot >= 0) host.graph.getNodeById(1).disconnectInput(reopened.widthSlot);
    return { connected, reopened, disconnected: read() };
  });
  await test.info().attach('measured-host-state', {
    body: JSON.stringify(captures),
    contentType: 'application/json',
  });
  expect(captures.connected).toMatchObject({
    binding: 'width',
    linked: true,
    widthControl: false,
    heightControl: true,
  });
  expect(captures.reopened).toEqual(captures.connected);
  expect(captures.disconnected).toMatchObject({
    linked: false,
    widthControl: true,
    heightControl: true,
  });
});

test('Cube root lookup returns the loaded node and invokes the current native method on its graph', async ({
  loaded: page,
}) => {
  await loadWorkflow(page);
  await expect(page.locator('.lg-node[data-node-id="1"]')).toBeVisible();
  const observed = await page.evaluate(async () => {
    const { app } = await import('/scripts/app.js');
    const graph = (app as unknown as { graph: ComfyGraph }).graph;
    const path = '/extensions/SugarCubes/comfyui/ui/cube/ComfyCubeRootMutationAdapter.js';
    const {
      ComfyCubeRootMutationAdapter,
    }: typeof import('../../../frontend/comfyui/ui/cube/ComfyCubeRootMutationAdapter.js') =
      await import(path);
    const reader = new ComfyCubeRootMutationAdapter(graph);
    const queryPath = '/extensions/SugarCubes/comfyui/ui/graph/GraphQuery.js';
    const { getGraphNodes }: typeof import('../../../frontend/comfyui/ui/graph/GraphQuery.js') =
      await import(queryPath);
    const nodes = getGraphNodes(graph);
    const loaded = nodes.find((node) => String(node.id) === '1');
    const numeric = reader.getNodeById(1);
    const text = reader.getNodeById('1');
    const absent = reader.getNodeById('missing-sugarcubes-lookup');
    const original = Object.getOwnPropertyDescriptor(graph, 'getNodeById');
    const calls: unknown[] = [];
    const sentinel = {};
    try {
      Object.defineProperty(graph, 'getNodeById', {
        configurable: true,
        value(this: unknown, id: unknown) {
          calls.push({ receiver: this === graph, id });
          return sentinel;
        },
      });
      return {
        loaded: !!loaded,
        nodes: nodes.map(({ id, type }) => ({ id, type })),
        numericIsLoaded: numeric === loaded,
        textIsLoaded: text === loaded,
        absent: absent === null ? 'null' : typeof absent,
        replaced: reader.getNodeById('02') === sentinel,
        calls,
      };
    } finally {
      if (original) Object.defineProperty(graph, 'getNodeById', original);
      else Reflect.deleteProperty(graph, 'getNodeById');
    }
  });
  await test.info().attach('measured-host-state', {
    body: JSON.stringify(observed),
    contentType: 'application/json',
  });
  expect(observed).toMatchObject({
    loaded: true,
    numericIsLoaded: true,
    replaced: true,
    calls: [{ receiver: true, id: '02' }],
  });
  expect(['null', 'undefined']).toContain(observed.absent);
});
