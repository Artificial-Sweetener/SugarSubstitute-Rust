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
import { observeInstalledBehavior } from '../support/InstalledObservation.js';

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
  ComfyWidget,
} from '../../../frontend/comfyui/ui/types/graph.js';

import { nativeMemberRequests } from '../support/NativeMemberRequests.js';

test('live host members consumed by SugarCubes remain reachable on the representative graph', async ({
  loaded: page,
}, info) => {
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
        command: manager && typeof manager === 'object' ? Reflect.get(manager, 'command') : null,
        queuesettings:
          manager && typeof manager === 'object' ? Reflect.get(manager, 'queueSettings') : null,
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
  const history = Object.fromEntries(
    ['onBeforeChange', 'onAfterChange', 'emitBeforeChange', 'emitAfterChange'].map((key) => [
      key,
      members.canvas?.[key],
    ]),
  );
  await observeInstalledBehavior(
    info,
    { history },
    { callable: Object.values(history).every((value) => value === 'callable') },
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
  await test.info().attach('measured-host-state', {
    body: JSON.stringify(measured),
    contentType: 'application/json',
  });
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
  await test.info().attach('measured-host-state', {
    body: JSON.stringify(result),
    contentType: 'application/json',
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

test('native choice fields preserve blocked values, retained labels and final release', async ({
  loaded: page,
}) => {
  const actual = await page.evaluate(async () => {
    const base = '/extensions/SugarCubes/comfyui/ui/';
    const {
      NativeNodeFields,
    }: typeof import('../../../frontend/comfyui/ui/surface/NativeNodeFields.js') = await import(
      base + 'surface/NativeNodeFields.js'
    );
    const {
      nativePresentationWidgets,
    }: typeof import('../../../frontend/comfyui/ui/surface/NativePresentationWidgets.js') =
      await import(base + 'surface/NativePresentationWidgets.js');
    const {
      NativeRelationWidgetRenderer,
    }: typeof import('../../../frontend/comfyui/ui/relations/infrastructure/NativeRelationWidgetRenderer.js') =
      await import(base + 'relations/infrastructure/NativeRelationWidgetRenderer.js');
    const {
      readNativeWidgetMount,
    }: typeof import('../../../frontend/comfyui/ui/surface/NativeWidgetMountBoundary.js') =
      await import(base + 'surface/NativeWidgetMountBoundary.js');
    const { isRecord }: typeof import('../../../frontend/comfyui/ui/types/common.js') =
      await import(base + 'types/common.js');
    const {
      comfyProjectedWidget,
    }: typeof import('../../../frontend/comfyui/ui/surface/ComfyProjectedWidget.js') = await import(
      base + 'surface/ComfyProjectedWidget.js'
    );
    const node = window.LiteGraph?.createNode('EmptyImage');
    if (!node) throw new Error('EmptyImage is unavailable.');
    const root = document.createElement('div');
    document.body.append(root);
    const errors: unknown[] = [];
    const fields = new NativeNodeFields(node, 'choices', document);
    const field = fields.mountChoice(root, 'Layer', () => {});
    const relation = new NativeRelationWidgetRenderer(document, (err) =>
      errors.push(err),
    ).mountChoice(root, 'Linked layer', () => {});
    try {
      const choices = [
        { value: 'b', label: 'Blocked', blockers: ['peer'] },
        { value: 'a', label: 'Original label', blockers: [] },
        { value: 'a', label: 'Duplicate', blockers: [] },
      ];
      field.update('a', choices);
      relation.update('a', choices);
      const deadline = performance.now() + 15000;
      while (!readNativeWidgetMount(root) && !errors.length && performance.now() < deadline)
        await new Promise<void>((resolve) => setTimeout(resolve, 25));
      if (errors.length) throw errors[0];
      // A Comfy that keeps widgets in its value store mounts the field with the widget's id.
      const mounted = readNativeWidgetMount(root)?.vnode.component;
      const widget = isRecord(mounted) ? comfyProjectedWidget(mounted) : undefined;
      const linked = isRecord(widget) ? widget.options : undefined;
      const projected = nativePresentationWidgets(node).find((item) => item.label === 'Layer');
      const options = projected?.options;
      if (
        !isRecord(linked) ||
        typeof linked.getOptionLabel !== 'function' ||
        !options ||
        typeof options.getOptionLabel !== 'function'
      )
        throw new Error('The projected or linked native combo did not publish its label provider.');
      const fieldLabel = options.getOptionLabel;
      const linkLabel = linked.getOptionLabel;
      const before = [options, linked].map((item) => [item.values, item.allowedValues]);
      const labels = [fieldLabel('a'), linkLabel('a'), fieldLabel('custom'), linkLabel('custom')];
      const next = [{ value: 'a', label: 'Renamed', blockers: [] }];
      field.update('a', next);
      relation.update('a', next);
      const retainedLabels = [fieldLabel('a'), linkLabel('a')];
      const sameOptions = options === projected?.options;
      field.dispose();
      return {
        before,
        labels,
        retainedLabels,
        sameOptions,
        released: [options.values, options.allowedValues, 'getOptionLabel' in options],
      };
    } finally {
      field.dispose();
      relation.dispose();
      root.remove();
    }
  });
  await test.info().attach('measured-host-state', {
    body: JSON.stringify(actual),
    contentType: 'application/json',
  });
  expect(actual).toEqual({
    before: [
      [
        ['b', 'a', 'a'],
        ['a', 'a'],
      ],
      [
        ['b', 'a', 'a'],
        ['a', 'a'],
      ],
    ],
    labels: ['Original label', 'Original label', 'custom', 'custom'],
    retainedLabels: ['Original label', 'Renamed'],
    sameOptions: true,
    released: [[], [], false],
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
}, info) => {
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
    let beforeRelease: string[][];
    try {
      graph.add(node);
      graph.remove(node);
      observer.flush();
      beforeRelease = batches.map((batch) => [...batch]);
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
    return { beforeRelease, batches, detached: node.graph !== graph };
  });
  const result = {
    singleBatch: observations.beforeRelease.length === 1,
    silent: observations.batches.length === observations.beforeRelease.length,
    detached: observations.detached,
  };
  await observeInstalledBehavior(info, observations, result);
  expect(result).toEqual({ singleBatch: true, silent: true, detached: true });
  expect(
    observations.batches,
    'One batch must preserve native node identity and insertion/removal order. A released observer stays silent.',
  ).toEqual([['add', 'remove']]);
});

test(
  'modal backdrop wheel zooms the installed canvas at the cursor and leaves dialog wheel input alone',
  { tag: '@browser' },
  async ({ loaded: page }, info) => {
    const state = await page.evaluate(async () => {
      const { app } = await import('/scripts/app.js');
      const url = '/extensions/SugarCubes/comfyui/ui/dialogs/CreateModalGraphNavigator.js';
      const {
        CreateModalGraphNavigator,
      }: typeof import('../../../frontend/comfyui/ui/dialogs/CreateModalGraphNavigator.js') =
        await import(url);
      const navigator = new CreateModalGraphNavigator({
        adapter: { getApp: () => app as unknown as ComfyApplication },
      });
      const canvas = navigator.resolveCanvas();
      const ds = canvas?.ds;
      if (!canvas || !ds || typeof ds.scale !== 'number' || !ds.offset)
        throw new Error('Expected the installed canvas to have a numeric scale and offsets');
      const before = ds.scale;
      const [x, y] = ds.offset;
      if (x === undefined || y === undefined)
        throw new Error('Expected both native viewport offsets');
      if (!(canvas.canvas instanceof HTMLCanvasElement))
        throw new Error('Missing native drawing canvas');
      const rect = canvas.canvas.getBoundingClientRect();
      const clientX = Math.round(rect.left) + 137,
        clientY = Math.round(rect.top) + 83;
      const graphX = (clientX - rect.left) / before - x,
        graphY = (clientY - rect.top) / before - y;
      const cursorDrift = () => ({
        x: (graphX + Number(ds.offset?.[0])) * Number(ds.scale) + rect.left - clientX,
        y: (graphY + Number(ds.offset?.[1])) * Number(ds.scale) + rect.top - clientY,
      });
      const mount = document.body.appendChild(document.createElement('div'));
      const dialog = mount.appendChild(document.createElement('section'));
      const wheel = (target: Element, deltaY: number) =>
        !target.dispatchEvent(
          new WheelEvent('wheel', {
            clientX,
            clientY,
            deltaY,
            bubbles: true,
            cancelable: true,
          }),
        );
      try {
        navigator.attach(mount, dialog);
        const insideConsumed = wheel(dialog, -1);
        const insideScale = ds.scale;
        const upConsumed = wheel(mount, -1);
        const upScale = ds.scale;
        const upDrift = cursorDrift();
        const downConsumed = wheel(mount, 1);
        const downScale = ds.scale;
        navigator.detach();
        const afterDetach = wheel(mount, -1);
        return {
          before,
          speed: Number(canvas.zoom_speed) || 1.1,
          insideConsumed,
          insideScale,
          upConsumed,
          upScale,
          downConsumed,
          downScale,
          afterDetach,
          finalScale: ds.scale,
          upDrift,
          finalDrift: cursorDrift(),
        };
      } finally {
        navigator.detach();
        mount.remove();
        ds.scale = before;
        ds.offset[0] = x;
        ds.offset[1] = y;
        canvas.setDirty?.(true, true);
      }
    });
    await info.attach('measured-host-state', {
      body: JSON.stringify(state),
      contentType: 'application/json',
    });
    expect(state).toMatchObject({
      insideConsumed: false,
      insideScale: state.before,
      upConsumed: true,
      downConsumed: true,
      afterDetach: false,
    });
    expect(state.upScale).toBeCloseTo(state.before * state.speed, 6);
    expect(state.downScale).toBeCloseTo(state.before, 6);
    expect(state.finalScale).toBe(state.downScale);
    for (const drift of [state.upDrift, state.finalDrift]) {
      expect(
        drift.x,
        'Horizontal movement of the graph point under the wheel cursor (pixels)',
      ).toBeCloseTo(0, 3);
      expect(
        drift.y,
        'Vertical movement of the graph point under the wheel cursor (pixels)',
      ).toBeCloseTo(0, 3);
    }
  },
);

test(
  'modal navigation honors both legacy active canvas holders and forwards wheel coordinates and redraw',
  { tag: '@browser' },
  async ({ loaded: page }, info) => {
    const state = await page.evaluate(async () => {
      const url = '/extensions/SugarCubes/comfyui/ui/dialogs/CreateModalGraphNavigator.js';
      const {
        CreateModalGraphNavigator,
      }: typeof import('../../../frontend/comfyui/ui/dialogs/CreateModalGraphNavigator.js') =
        await import(url);
      const frame = document.body.appendChild(document.createElement('iframe'));
      const mount = document.body.appendChild(document.createElement('div'));
      const globalHolder = Object.getOwnPropertyDescriptor(window, 'LGraphCanvas');
      const operations: unknown[] = [];
      const canvas = {
        ds: {
          scale: 2,
          offset: [0, 0],
          changeScale(scale: number, center: [number, number], roundToScaleOne: boolean) {
            operations.push(['zoom', this === canvas.ds, scale, center, roundToScaleOne]);
          },
        },
        setDirty(foreground: boolean, background: boolean) {
          operations.push(['redraw', this === canvas, foreground, background]);
        },
      };
      const fallback = { id: 'global' };
      const navigator = new CreateModalGraphNavigator({
        adapter: { getWindow: () => frame.contentWindow },
      });
      try {
        const host = frame.contentWindow;
        if (!host) throw new Error('Missing isolated window for legacy canvas holders');
        Object.defineProperty(window, 'LGraphCanvas', {
          configurable: true,
          value: { active_canvas: fallback },
        });
        host.LGraphCanvas = { active_canvas: canvas };
        const windowWins = navigator.resolveCanvas() === canvas;
        navigator.attach(mount, null);
        mount.dispatchEvent(
          new WheelEvent('wheel', {
            clientX: 23,
            clientY: 41,
            deltaY: -1,
            bubbles: true,
            cancelable: true,
          }),
        );
        host.LGraphCanvas = Object.assign(function Constructor() {}, { active_canvas: canvas });
        const skipsFunction = navigator.resolveCanvas() === fallback;
        host.LGraphCanvas = { active_canvas: 0 };
        const globalWins = navigator.resolveCanvas() === fallback;
        return { windowWins, skipsFunction, globalWins, operations };
      } finally {
        if (globalHolder) Object.defineProperty(window, 'LGraphCanvas', globalHolder);
        else Reflect.deleteProperty(window, 'LGraphCanvas');
        navigator.detach();
        mount.remove();
        frame.remove();
      }
    });
    await info.attach('measured-host-state', {
      body: JSON.stringify(state),
      contentType: 'application/json',
    });
    expect(state).toEqual({
      windowWins: true,
      skipsFunction: true,
      globalWins: true,
      operations: [
        ['zoom', true, 2.2, [23, 41], false],
        ['redraw', true, true, true],
      ],
    });
  },
);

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
    // The card's left, top and right are authored; its bottom is the host's own measured bounds.
    const reference = {
      minX: 100,
      minY: 70,
      maxX: 370,
      maxY: expanded.nativeBounds[1]! + expanded.nativeBounds[3]!,
    };
    expect(expanded.frame, 'Pinned EmptyImage frame including its native title').toEqual(reference);
    expect(
      collapsed.frame,
      'Pinned immediate layout after toggling the native collapse flag',
    ).toEqual(reference);
    expect(restored.frame).toEqual(expanded.frame);
  }
});

test(
  'Cube placement uses the mounted drawing element for the viewport center before a pointer is recorded',
  { tag: '@browser' },
  async ({ loaded: page }) => {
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
                return (
                  element.getBoundingClientRect().width === root?.getBoundingClientRect().width
                );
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
  },
);

test('prompt fields route through either socket alias and keep the first matching port', async ({
  loaded: page,
}) => {
  await loadWorkflow(page);
  const routing = await page.evaluate(async () => {
    const { app } = await import('/scripts/app.js');
    const url = '/extensions/SugarCubes/comfyui/ui/cube/graph/NativeSubgraphBoundaryResolver.js';
    const {
      NativeSubgraphBoundaryResolver,
    }: typeof import('../../../frontend/comfyui/ui/cube/graph/NativeSubgraphBoundaryResolver.js') =
      await import(url);
    const host = app as unknown as {
      graph: {
        getNodeById(id: number): ComfyNode & {
          addInput(name: string, type: string, options: Record<string, unknown>): void;
          removeInput(index: number): void;
        };
      };
    };
    const node = host.graph.getNodeById(1);
    const start = node.inputs?.length ?? 0;
    const resolver = new NativeSubgraphBoundaryResolver(console);
    function lookup(name: string) {
      return resolver.resolveWidgetTargets(node, name).map(({ inputSlot, inputName }) => ({
        port: inputSlot - start,
        inputName,
      }));
    }
    try {
      node.addInput('sc-wire', 'INT', { widget: { name: 'sc-field' }, label: 'sc-caption' });
      node.addInput('sc-field', 'INT', { widget: { name: 'sc-other' } });
      return {
        widget: lookup('sc-field'),
        socket: lookup('sc-wire'),
        second: lookup('sc-other'),
        label: lookup('sc-caption'),
        wrongCase: lookup('SC-FIELD'),
      };
    } finally {
      while ((node.inputs?.length ?? 0) > start) node.removeInput(node.inputs!.length - 1);
    }
  });
  await test.info().attach('measured-host-state', {
    body: JSON.stringify(routing),
    contentType: 'application/json',
  });
  const first = [{ port: 0, inputName: 'sc-wire' }];
  expect(routing).toEqual({
    widget: first,
    socket: first,
    second: [{ port: 1, inputName: 'sc-field' }],
    label: [],
    wrongCase: [],
  });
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

test('disconnecting a native image wire refreshes associations after Comfy and preserves replacement listeners', async ({
  loaded: page,
}, info) => {
  const measured = await page.evaluate(async (workflow) => {
    const { app } = await import('/scripts/app.js');
    const url =
      '/extensions/SugarCubes/comfyui/ui/input_canvas/infrastructure/ComfyInputAssociationObserver.js';
    const {
      ComfyInputAssociationObserver,
      observeComfyInputRemoval,
    }: typeof import('../../../frontend/comfyui/ui/input_canvas/infrastructure/ComfyInputAssociationObserver.js') =
      await import(url);
    interface NativeNode extends ComfyNode {
      onConnectionsChange?: (...args: unknown[]) => unknown;
      disconnectInput(index: number): void;
    }
    const host = app as unknown as {
      loadGraphData(data: unknown): Promise<void>;
      graph: ComfyGraph & { getNodeById(id: number): NativeNode };
    };
    const Graph = Object.getPrototypeOf(app.graph).constructor as new () => ComfyGraph & {
      configure(data: unknown): void;
      getNodeById(id: number): ComfyNode | null;
      remove(node: ComfyNode): void;
    };
    const isolated = new Graph();
    const previous = isolated.configure;
    let changes = 0;
    const first = new ComfyInputAssociationObserver(isolated, () => {
      throw new Error('retired subscriber');
    });
    const shared = isolated.configure;
    const second = new ComfyInputAssociationObserver(isolated, (membership) => {
      if (membership) changes++;
    });
    first.dispose();
    const retained = isolated.configure === shared && shared !== previous;
    let removals = 0;
    let restored = false;
    try {
      isolated.configure(structuredClone(workflow));
      const member = isolated.getNodeById(2);
      if (!member) throw new Error('configuration lost target');
      second.reconcile();
      const original = member.onRemoved;
      const a = observeComfyInputRemoval(member, () => {
        removals += 10;
      });
      const b = observeComfyInputRemoval(member, () => {
        removals++;
      });
      a();
      try {
        isolated.remove(member);
      } finally {
        b();
      }
      restored = original === member.onRemoved && isolated.getNodeById(2) == null;
    } finally {
      second.dispose();
    }
    const lifecycle = {
      retained,
      changed: changes > 0,
      removals,
      restored,
      configure: isolated.configure === previous,
    };
    await host.loadGraphData(workflow);
    const source = host.graph.getNodeById(1);
    const target = host.graph.getNodeById(2);
    const original = target.onConnectionsChange;
    const sourceCallback = source.onConnectionsChange;
    const calls: string[] = [];
    target.onConnectionsChange = function (...args) {
      calls.push(this === target ? 'native target' : 'wrong receiver');
      return original?.apply(this, args);
    };
    const observer = new ComfyInputAssociationObserver(host.graph, (membership) => {
      calls.push(membership ? 'membership' : 'connections');
    });
    try {
      const installed = target.onConnectionsChange;
      observer.reconcile();
      const stable = target.onConnectionsChange === installed;
      const linked = target.inputs?.[0]?.link != null;
      target.disconnectInput(0);
      const replaced = () => true;
      target.onConnectionsChange = replaced;
      observer.dispose();
      return {
        lifecycle,
        linked,
        disconnected: target.inputs?.[0]?.link == null,
        stable,
        calls,
        replacementKept: target.onConnectionsChange === replaced,
        sourceRestored: source.onConnectionsChange === sourceCallback,
      };
    } finally {
      observer.dispose();
      target.onConnectionsChange = original;
    }
  }, LINKED_IMAGES_WORKFLOW);
  await observeInstalledBehavior(info, measured, measured);
  expect(measured).toMatchObject({
    lifecycle: { retained: true, changed: true, removals: 1, restored: true, configure: true },
    linked: true,
    disconnected: true,
    stable: true,
    replacementKept: true,
    sourceRestored: true,
  });
  const native = measured.calls.indexOf('native target');
  expect(native).toBeGreaterThanOrEqual(0);
  expect(measured.calls[native + 1]).toBe('connections');
  expect(measured.calls).not.toContain('wrong receiver');
});

test(
  'an embedded native widget receives graph coordinates and saves its edited value',
  { tag: '@browser' },
  async ({ loaded: page }, info) => {
    await setting(page, 'Comfy.VueNodes.Enabled', false);
    await loadWorkflow(page);
    const measured = await page.evaluate(async () => {
      const { app } = await import('/scripts/app.js');
      const url = '/extensions/SugarCubes/comfyui/ui/surface/ComfyLiteGraphWidgetInteraction.js';
      type Interaction =
        typeof import('../../../frontend/comfyui/ui/surface/ComfyLiteGraphWidgetInteraction.js');
      type Options = ConstructorParameters<Interaction['ComfyLiteGraphWidgetInteraction']>[0];
      type Node = Parameters<Options['processWidgetClick']>[1];
      const { ComfyLiteGraphWidgetInteraction }: Interaction = await import(url);
      const host = app as unknown as {
        canvas: {
          graph_mouse: Options['graphMouse'];
          processWidgetClick: Options['processWidgetClick'];
          draw(front: boolean, back: boolean): void;
        };
        graph: {
          getNodeById(id: number): Node;
          serialize(): { nodes: { id: number; widgets_values: unknown[] }[] };
        };
        loadGraphData(workflow: unknown): Promise<void>;
      };
      host.canvas.draw(true, true);
      const node = host.graph.getNodeById(1);
      const width = node.widgets?.find((widget) => widget.name === 'width');
      if (!width) throw new Error('EmptyImage has no width widget');
      const x = node.pos[0] + node.size[0] - 18;
      let y = node.pos[1];
      while (y < node.pos[1] + node.size[1] && node.getWidgetOnPos(x, y) !== width) y++;
      const before = width.value;
      const down = new PointerEvent('pointerdown', { cancelable: true, clientX: 20, clientY: 20 });
      const move = new PointerEvent('pointermove', { clientX: 20, clientY: 20 });
      const up = new PointerEvent('pointerup', { clientX: 20, clientY: 20 });
      let forwarded = false;
      const interaction = new ComfyLiteGraphWidgetInteraction({
        graphMouse: host.canvas.graph_mouse,
        processWidgetClick(event, target, widget, pointer) {
          forwarded = event === down && target === node && widget === width;
          host.canvas.processWidgetClick(event, target, widget, pointer);
        },
      });
      const coordinates = (event: PointerEvent) =>
        Reflect.get(event, 'canvasX') === x &&
        Reflect.get(event, 'canvasY') === y &&
        host.canvas.graph_mouse[0] === x &&
        host.canvas.graph_mouse[1] === y;
      const session = interaction.begin(node, down, x, y);
      const pressed = coordinates(down);
      session?.move(move, x, y);
      const moved = coordinates(move);
      session?.finish(up, x, y, false);
      const released = coordinates(up);
      const after = width.value;
      const workflow = host.graph.serialize();
      const saved = workflow.nodes.find(({ id }) => id === 1)?.widgets_values[0];
      await host.loadGraphData(workflow);
      const restored = host.graph
        .getNodeById(1)
        .widgets?.find((widget) => widget.name === 'width')?.value;
      return { before, forwarded, pressed, moved, released, after, saved, restored };
    });
    await info.attach('measured-host-state', {
      body: JSON.stringify(measured),
      contentType: 'application/json',
    });
    expect(measured).toMatchObject({
      before: 32,
      forwarded: true,
      pressed: true,
      moved: true,
      released: true,
    });
    expect(measured.after).toBeGreaterThan(32);
    expect(measured.saved).toBe(measured.after);
    expect(measured.restored).toBe(measured.after);
  },
);

test('native prompt text and dimension settings preserve live values and historical storage', async ({
  loaded: page,
}, info) => {
  const measured = await page.evaluate(async () => {
    const root = '/extensions/SugarCubes/comfyui/ui/';
    const {
      promptField,
    }: typeof import('../../../frontend/comfyui/ui/input_canvas/infrastructure/ComfyRegionalPrompts.js') =
      await import(root + 'input_canvas/infrastructure/ComfyRegionalPrompts.js');
    const {
      readCurrentWidgetValue,
    }: typeof import('../../../frontend/comfyui/ui/graph/WidgetValueSerialization.js') =
      await import(root + 'graph/WidgetValueSerialization.js');
    const {
      nativeDimensionLimits,
    }: typeof import('../../../frontend/comfyui/ui/editor_actions/infrastructure/NativeDimensionFieldMetadata.js') =
      await import(root + 'editor_actions/infrastructure/NativeDimensionFieldMetadata.js');
    const prompt = window.LiteGraph?.createNode('CLIPTextEncode') as ComfyNode | undefined;
    const image = window.LiteGraph?.createNode('EmptyImage') as ComfyNode | undefined;
    const text = prompt?.widgets?.find((w) => w.name === 'text');
    const width = image?.widgets?.find((w) => w.name === 'width');
    if (!prompt || !text || !width)
      throw new Error('Expected native CLIPTextEncode.text and EmptyImage.width widgets.');
    text.value = ' live, λ ';
    const current = promptField(prompt);
    const liveWidth = nativeDimensionLimits(width);
    const input = (getter: () => unknown): ComfyWidget =>
      Object.create(text, {
        name: { value: 'value' },
        value: { get: getter },
        last_value: { value: 'previous', configurable: true },
      }) as ComfyWidget;
    let acceptedReads = 0;
    const changing = input(() => (++acceptedReads === 1 ? 'guard' : 'second read'));
    const accepted = promptField({ widgets: [changing, text] });
    let rejectedReads = 0;
    const absent = input(() => {
      rejectedReads++;
      return null;
    });
    const fallback = promptField({ widgets: [absent, text] });
    const promptReads = rejectedReads;
    const previous = readCurrentWidgetValue(absent);
    const stored = ['default', 0];
    Object.defineProperties(absent, {
      last_value: { value: null },
      options: { value: { value: stored } },
    });
    const cloned = readCurrentWidgetValue(absent);
    const empty = input(() => '');
    const grid = (options: () => unknown) =>
      nativeDimensionLimits(
        Object.create(width, {
          options: { get: options },
          spec: { value: ['INT', { min: 3, max: 63, step: 2 }] },
        }) as Record<string, unknown>,
      );
    let optionReads = 0;
    const acceptedGrid = grid(() =>
      ++optionReads === 1 ? {} : Object.assign([], { min: 7, max: 41, step2: 4, step: 90 }),
    );
    let primitiveReads = 0;
    const specGrid = grid(() => {
      primitiveReads++;
      return false;
    });
    return {
      current: [current?.value, current?.widget === text],
      serialized: readCurrentWidgetValue(text),
      empty: promptField({ widgets: [empty, text] })?.value,
      emptyStored: readCurrentWidgetValue(empty),
      accepted: [accepted?.widget === changing, accepted?.value, acceptedReads],
      fallback: [fallback?.widget === text, fallback?.value, promptReads],
      previous,
      cloned,
      separateClone: cloned !== stored,
      acceptedGrid,
      optionReads,
      specGrid,
      primitiveReads,
      liveWidthInRange:
        typeof width.value === 'number' &&
        width.value >= liveWidth.minimum &&
        width.value <= liveWidth.maximum &&
        liveWidth.multiple >= 1,
    };
  });
  await info.attach('measured-host-state', {
    body: JSON.stringify(measured, null, 2),
    contentType: 'application/json',
  });
  expect(measured).toEqual({
    current: [' live, λ ', true],
    serialized: ' live, λ ',
    empty: '',
    emptyStored: '',
    accepted: [true, 'second read', 2],
    fallback: [true, ' live, λ ', 1],
    previous: 'previous',
    cloned: ['default', 0],
    separateClone: true,
    acceptedGrid: { minimum: 7, maximum: 41, multiple: 4 },
    optionReads: 2,
    specGrid: { minimum: 3, maximum: 63, multiple: 2 },
    primitiveReads: 1,
    liveWidthInRange: true,
  });
});

test('discovering advanced Cube fields reveals the native widget and restores the disclosure state', async ({
  loaded: page,
}, info) => {
  const observed = await page.evaluate(async () => {
    const url = '/extensions/SugarCubes/comfyui/ui/surface/CubeFaceWidgetPolicy.js';
    const {
      cubeFaceVisibleWidgets,
      cubeFaceRevealableWidgets,
    }: typeof import('../../../frontend/comfyui/ui/surface/CubeFaceWidgetPolicy.js') = await import(
      url
    );
    const node = window.LiteGraph?.createNode('EmptyImage') as ComfyNode | undefined;
    const width = node?.widgets?.find((widget) => widget.name === 'width');
    if (!node || !width) throw new Error('Expected the width widget on a native EmptyImage.');
    width.advanced = true;
    node.showAdvanced = false;
    const ownedBefore = Object.hasOwn(node, 'showAdvanced');
    const hiddenBefore = !cubeFaceVisibleWidgets(node).includes(width);
    const discovered = cubeFaceRevealableWidgets(node).includes(width);
    return {
      hiddenBefore,
      discovered,
      closedAfter: node.showAdvanced === false,
      hiddenAfter: !cubeFaceVisibleWidgets(node).includes(width),
      retainedOwnership: Object.hasOwn(node, 'showAdvanced') === ownedBefore,
    };
  });
  await info.attach('measured-host-state', {
    body: JSON.stringify(observed, null, 2),
    contentType: 'application/json',
  });
  expect(observed).toEqual({
    hiddenBefore: true,
    discovered: true,
    closedAfter: true,
    hiddenAfter: true,
    retainedOwnership: true,
  });
});
