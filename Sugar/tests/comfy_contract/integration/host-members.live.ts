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

import { LINKED_IMAGES_WORKFLOW, loadWorkflow } from '../support/NativeWorkflow.js';
import type { ComfyGraph, ComfyNode } from '../../../frontend/comfyui/ui/types/graph.js';

interface MemberRequest {
  owner: string;
  key: string;
}

/** Group exact source expressions by the representative host object that supplies the member. */
function requests(inventory: Record<string, string[]>): MemberRequest[] {
  const members = new Map<string, MemberRequest>();
  const classifiedOwners: Record<string, string> = {
    'UI registry': 'ui',
    'extension registry': 'app',
    'workflow registry': 'extensionmanager',
    'selected workflow': 'workflow',
    'settings operation': 'settings',
    'link endpoint': 'link',
    'graph hook': 'graph',
    'node identity': 'node',
    'node class': 'node',
    'node position': 'node',
    'node size': 'node',
    'node widget list': 'node',
    'widget identity': 'widget',
    'widget flag': 'widget',
    'previous widget value': 'widget',
    'widget change hook': 'node',
    'node attachment': 'node',
    'editor canvas': 'canvas',
  };
  const aliases: Record<string, string> = {
    appref: 'app',
    apprecord: 'app',
    comfyapp: 'app',
    graphcanvas: 'canvas',
    workflowstore: 'workflow',
    graph: 'graph',
    canvas: 'canvas',
    comfyapplication: 'app',
    comfygraph: 'graph',
    comfynode: 'node',
    comfylink: 'link',
    comfywidget: 'widget',
    comfyoutput: 'output',
    comfycanvas: 'canvas',
    litegraphhost: 'litegraph',
  };
  for (const entries of Object.values(inventory)) {
    for (const expression of entries) {
      const classified =
        /^host (extension registry|workflow registry|selected workflow|UI registry|settings operation|link endpoint|graph hook|node identity|node class|node position|node size|node widget list|widget identity|widget flag|previous widget value|widget change hook|node attachment|editor canvas) (\w+)$/.exec(
          expression,
        );
      if (classified) {
        const owner = classifiedOwners[classified[1]!]!;
        const key = classified[2]!;
        members.set(owner + '.' + key, { owner, key });
        continue;
      }
      const match =
        /^host member (?:this\.(?:#?options\.)?)?(app(?:Ref|Record)?|comfyApp|graph|canvas|graphCanvas|liteGraph|workflowStore|extensionManager|nodeData)\??\.([a-zA-Z_$][\w$]*)$/i.exec(
          expression,
        );
      const typed = /^typed host member (\w+)\.(\w+)$/.exec(expression);
      const privateAdapter = /^host adapter member (workflow|api|canvas|graph|app)\.([\w$]+)$/.exec(
        expression,
      );
      const access = typed ?? match ?? privateAdapter;
      if (!access || (typed && !aliases[access[1]!.toLowerCase()])) continue;
      const owner = aliases[access[1]!.toLowerCase()] ?? access[1]!.toLowerCase();
      const key = access[2]!;
      members.set(owner + '.' + key, { owner, key });
    }
  }
  return [...members.entries()]
    .sort(([a], [b]) => a.localeCompare(b, 'en'))
    .map(([, value]) => value);
}

test('live host members consumed by SugarCubes remain reachable on the representative graph', async ({
  loaded: page,
}) => {
  const inventory = JSON.parse(
    await readFile(new URL('../support/host-dependencies.json', import.meta.url), 'utf8'),
  ) as Record<string, string[]>;
  const members = await page.evaluate(
    async ({ targets, workflow }) => {
      const { app } = await import('/scripts/app.js');
      const host = app as typeof app & {
        loadGraphData(value: unknown): Promise<void>;
        graph: ComfyGraph;
      };
      await host.loadGraphData(workflow);
      const link = host.graph.getLink?.(1);
      const manager: unknown = Reflect.get(app, 'extensionManager');
      const node = window.LiteGraph?.createNode('EmptyImage');
      const ui: unknown = Reflect.get(app, 'ui');
      const objects: Record<string, unknown> = {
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
        const host = objects[owner];
        if (!host || (typeof host !== 'object' && typeof host !== 'function') || !(key in host))
          continue;
        (result[owner] ??= {})[key] = valueKind(host, key);
      }
      return result;
    },
    { targets: requests(inventory), workflow: LINKED_IMAGES_WORKFLOW },
  );
  expect
    .soft(Object.keys(members))
    .toEqual(expect.arrayContaining(['app', 'graph', 'canvas', 'node', 'widget', 'link']));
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
    }
    const snapshot = captureNodeWidgetValues(node);
    const saved = host.graph.serialize() as { nodes: { id: number; widgets_values: unknown[] }[] };
    const serialized = saved.nodes.find((item) => item.id === 1)?.widgets_values.slice(0, 2);
    await host.loadGraphData(saved);
    const restored = captureNodeWidgetValues(host.graph.getNodeById(1));
    return {
      notifications,
      captured: [snapshot.width, snapshot.height],
      serialized,
      reopened: [restored.width, restored.height],
    };
  });
  expect(actual).toEqual({
    notifications: [[true, 'width', 64, 32, true]],
    captured: [64, 16],
    serialized: [64, 16],
    reopened: [64, 16],
  });
});
