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
import { importIntoBlank, waitForWorkflowRestore } from '../support/NativeWorkflow.js';
import { observeInstalledBehavior } from '../support/InstalledObservation.js';
import type { ComfyGraph, ComfyNode } from '../../../frontend/comfyui/ui/types/graph.js';

interface Widget {
  name: string;
  value: unknown;
}
interface Node {
  id: number | string;
  type: string;
  title: string;
  widgets: Widget[];
  inputs: Slot[];
  outputs: Slot[];
  properties: Record<string, unknown>;
  subgraph: Graph;
  serialize(): SavedNode;
}
interface Slot {
  name: string;
  widget?: { name: string };
  link?: unknown;
  links?: unknown[];
}
interface Boundary {
  connect(slot: Slot, node: Node): unknown;
}
interface SavedNode {
  id: number | string;
  type: string;
  inputs: Slot[];
  widgets_values: unknown[];
}
interface Definition {
  id: string;
  nodes: SavedNode[];
}
interface Graph {
  id: string;
  _nodes: Node[];
  subgraphs: Map<string, Graph>;
  _subgraphs: Map<string, Graph>;
  add(n: Node): void;
  addInput(name: string, type: string): Boundary;
  addOutput(name: string, type: string): Boundary;
  convertToSubgraph(nodes: Set<Node>): { node: Node; subgraph: Graph };
  serialize(): Definition;
}
interface Host {
  graph: Graph;
  canvas: { graph: Graph };
  loadGraphData(data: unknown): Promise<void>;
  extensions: {
    name: string;
    getCanvasMenuItems?(canvas: unknown): { content: string; callback(): unknown }[];
    afterConfigureGraph?(types: unknown[], app: unknown): unknown;
  }[];
}
const single = 'use "Artificial-Sweetener/Base-Cubes/Compatibility.cube" as Swatch';

test('reopening a historical Cube definition maps reversed native widget positions by name', async ({
  loaded: page,
}, info) => {
  await waitForWorkflowRestore(page);
  await importIntoBlank(page, single);
  const state = await page.evaluate(async () => {
    const { app } = await import('/scripts/app.js');
    const h = app as unknown as Host;
    const g = h.graph._nodes[0]!.subgraph;
    const both = [0, 1].map((i) => {
      const n = window.LiteGraph!.createNode('EmptyLatentImage') as unknown as Node;
      g.add(n);
      n.widgets.find((w) => w.name === 'width')!.value = i ? 256 : 704;
      n.widgets.find((w) => w.name === 'height')!.value = i ? 640 : 320;
      n.widgets.find((w) => w.name === 'batch_size')!.value = i ? 1 : 2;
      return n;
    });
    const file = JSON.parse(JSON.stringify(h.graph.serialize())) as {
      definitions: { subgraphs: Definition[] };
    };
    const def = file.definitions.subgraphs.find((d) => d.id === g.id)!;
    const legacy = def.nodes.find((n) => String(n.id) === String(both[0]!.id))!;
    const inds = ['height', 'width', 'batch_size'].map(
      (key) => legacy.inputs.find((i) => i.widget?.name === key)!,
    );
    legacy.inputs = inds;
    legacy.widgets_values = [320, 704, 2];
    const savedInput = structuredClone(legacy);
    const url = '/extensions/SugarCubes/comfyui/ui/cube/CubeSerializedWidgetRehydrator.js';
    const {
      CubeSerializedWidgetRehydrator,
    }: typeof import('../../../frontend/comfyui/ui/cube/CubeSerializedWidgetRehydrator.js') =
      await import(url);
    const loader = new CubeSerializedWidgetRehydrator(
      (type) =>
        window.LiteGraph!.createNode(
          type,
        ) as unknown as import('../../../frontend/comfyui/ui/types/graph.js').ComfyNode,
    );
    const link = {
      id: 273,
      origin_id: -10,
      origin_slot: 0,
      target_id: both[0]!.id,
      target_slot: 1,
      type: 'INT',
    };
    const conflict = { ...link, id: '273', target_id: both[1]!.id };
    const linked = structuredClone(legacy);
    Object.assign(linked.inputs[1]!, { link: 273 });
    const wire = [273, -10, 0, linked.id, 1, 'INT', null, { other: 'keep' }];
    const originalWire = JSON.stringify(wire);
    loader.prepare({
      definitions: {
        subgraphs: [
          { id: g.id, extra: { sugarcubes_kind: 'cube' }, nodes: [linked], links: [wire] },
        ],
      },
    });
    const positional = {
      values: linked.widgets_values,
      intact: JSON.stringify(wire) === originalWire,
    };
    const attempts = [];
    for (const links of [
      [link, conflict],
      [conflict, link],
    ]) {
      const nodes = both.map((node, i) => ({
        ...structuredClone(legacy),
        id: node.id,
        widgets_values: i ? [640, 256, 1] : [320, 704, 2],
      }));
      for (const node of nodes) Object.assign(node.inputs[1]!, { link: 273 });
      const bad = {
        definitions: {
          subgraphs: [{ id: g.id, extra: { sugarcubes_kind: 'cube' }, nodes, links }],
        },
      };
      const original = JSON.stringify(bad);
      let failure = '';
      try {
        loader.prepare(bad);
      } catch (error) {
        failure = String(error);
      }
      attempts.push({
        ids: links.map((item) => item.id),
        failure,
        unchanged: JSON.stringify(bad) === original,
      });
    }
    await h.loadGraphData(file);
    const live = h.graph._nodes[0]!.subgraph;
    const sample = (id: unknown) => {
      const n = live._nodes.find((n) => String(n.id) === String(id))!;
      return {
        values: n.widgets.map((w) => [w.name, w.value]),
        payload: n.serialize().widgets_values,
      };
    };
    return {
      savedInput,
      attempts,
      positional,
      registered: h.graph.subgraphs.get(live.id) === live,
      changed: sample(both[0]!.id),
      neighbor: sample(both[1]!.id),
    };
  });
  const actual = { registered: state.registered, changed: state.changed, neighbor: state.neighbor };
  await observeInstalledBehavior(info, state, actual);
  expect(state.positional).toEqual({ values: [704, 320, 2], intact: true });
  expect(state.attempts.map((r) => r.ids)).toEqual([
    [273, '273'],
    ['273', 273],
  ]);
  for (const result of state.attempts) {
    expect(result.failure).toMatch(/ambiguous subgraph boundary link/i);
    expect(result.unchanged).toBe(true);
  }
  expect(
    actual,
    'source-widget-rebind: native height and width retain their own values when the historical positions are reversed, and resaving emits the current width-height order',
  ).toEqual({
    registered: true,
    changed: {
      values: [
        ['width', 704],
        ['height', 320],
        ['batch_size', 2],
      ],
      payload: [704, 320, 2],
    },
    neighbor: {
      values: [
        ['width', 256],
        ['height', 640],
        ['batch_size', 1],
      ],
      payload: [256, 640, 1],
    },
  });
});
test('nested promoted values resolve through both installed registry views after a workflow reload', async ({
  loaded: page,
}, info) => {
  await waitForWorkflowRestore(page);
  await importIntoBlank(page, single);
  const state = await page.evaluate(async () => {
    const { app } = await import('/scripts/app.js');
    const h = app as unknown as Host;
    const source = h.graph._nodes[0]!.subgraph;
    const wrapped = source.convertToSubgraph(new Set([source._nodes[0]!]));
    const saved = JSON.parse(JSON.stringify(h.graph.serialize())) as {
      definitions: { subgraphs: Definition[] };
    };
    const outer = saved.definitions.subgraphs.find((d) => d.id === source.id)!;
    const entry = outer.nodes.find((n) => String(n.id) === String(wrapped.node.id))!;
    entry.widgets_values = [384];
    await h.loadGraphData(saved);
    const url = '/extensions/SugarCubes/comfyui/ui/cube/CubeNestedWidgetRestoration.js';
    const {
      CubeNestedWidgetRestoration,
    }: typeof import('../../../frontend/comfyui/ui/cube/CubeNestedWidgetRestoration.js') =
      await import(url);
    const parent = h.graph._nodes[0]!.subgraph;
    const nested = parent._nodes.find((n) => n.type === wrapped.subgraph.id)!;
    const field = nested.widgets.find((w) => w.name === 'width')!;
    const reopened = field.value;
    const prior = Object.getOwnPropertyDescriptor(h.graph, 'subgraphs');
    const results = [];
    for (const mode of ['public', 'backing'] as const) {
      const restoration = new CubeNestedWidgetRestoration();
      restoration.capture(
        outer as unknown as Record<string, unknown>,
        new Set([nested.type]),
        (type) => window.LiteGraph!.createNode(type)!,
      );
      field.value = 128;
      try {
        if (mode === 'backing')
          Object.defineProperty(h.graph, 'subgraphs', { configurable: true, value: undefined });
        restoration.restore(h.graph as unknown as ComfyGraph);
        const registered = (h.graph.subgraphs ?? h.graph._subgraphs).get(parent.id);
        results.push({
          mode,
          registered: registered === parent,
          owner: registered?._nodes.includes(nested),
          value: field.value,
          serialized: nested.serialize().widgets_values[0],
        });
      } finally {
        if (prior) Object.defineProperty(h.graph, 'subgraphs', prior);
        else Reflect.deleteProperty(h.graph, 'subgraphs');
      }
    }
    return {
      reopened,
      results,
      savedNames: entry.inputs.map((i) => i.widget?.name),
      outer: parent.id,
      nested: nested.id,
    };
  });
  const actual = { reopened: state.reopened, results: state.results };
  await observeInstalledBehavior(info, state, actual);
  expect(
    actual,
    'S40: nested width restores to 384 on the correct native instance through both registry handles and survives native serialization',
  ).toEqual({
    reopened: 384,
    results: ['public', 'backing'].map((mode) => ({
      mode,
      registered: true,
      owner: true,
      value: 384,
      serialized: 384,
    })),
  });
});
test('configured Cube widgets use the real root without marker refresh while the native canvas graph is unavailable', async ({
  loaded: page,
}, info) => {
  await waitForWorkflowRestore(page);
  await importIntoBlank(page, single);
  const state = await page.evaluate(async () => {
    const { app } = await import('/scripts/app.js');
    const h = app as unknown as Host;
    const base = '/extensions/SugarCubes/comfyui/ui/';
    const {
      CubeWorkflowPreconfiguration,
    }: typeof import('../../../frontend/comfyui/ui/cube/CubeWorkflowPreconfiguration.js') =
      await import(base + 'cube/CubeWorkflowPreconfiguration.js');
    const {
      InstanceManager,
    }: typeof import('../../../frontend/comfyui/ui/graph/InstanceManager.js') = await import(
      base + 'graph/InstanceManager.js'
    );
    const config = CubeWorkflowPreconfiguration.prototype,
      inst = InstanceManager.prototype,
      restore = config.restoreWidgets,
      schedule = inst.scheduleRefresh;
    const root = h.graph,
      canvas = h.canvas,
      prior = Object.getOwnPropertyDescriptor(canvas, 'graph');
    const restored: boolean[] = [],
      scheduled: boolean[] = [];
    config.restoreWidgets = function (graph) {
      restored.push(graph === (root as unknown as ComfyGraph));
      return restore.call(this, graph);
    };
    inst.scheduleRefresh = function (options) {
      if (options?.reason === 'configure')
        scheduled.push(options.graph === (root as unknown as ComfyGraph));
      return schedule.call(this, options);
    };
    let absent = false,
      issue = '';
    try {
      Object.defineProperty(canvas, 'graph', { configurable: true, value: undefined });
      absent = canvas.graph === undefined;
      const extension = h.extensions.find((e) => e.name === 'SugarCubes.UI')!;
      await extension.afterConfigureGraph?.([], app);
    } catch (e) {
      issue = String(e);
    } finally {
      if (prior) Object.defineProperty(canvas, 'graph', prior);
      else Reflect.deleteProperty(canvas, 'graph');
      config.restoreWidgets = restore;
      inst.scheduleRefresh = schedule;
    }
    return {
      absent,
      restored,
      scheduled,
      issue,
      cube: root._nodes[0]?.title,
      active: canvas.graph === root,
    };
  });
  await observeInstalledBehavior(info, state, state);
  expect(
    state,
    'S35: the registered native configure hook hydrates the original root Cube and skips legacy configure refreshes while its canvas has no graph',
  ).toEqual({
    absent: true,
    restored: [true],
    scheduled: [],
    issue: '',
    cube: 'Swatch',
    active: true,
  });
});
test('a real Cube draft exposes only boundary ports connected to the native inner node', async ({
  loaded: page,
}, info) => {
  await waitForWorkflowRestore(page);
  await importIntoBlank(page, single);
  const state = await page.evaluate(async () => {
    const { app } = await import('/scripts/app.js');
    const h = app as unknown as Host;
    const menu = h.extensions.find((e) => e.name === 'SugarCubes.UI')!.getCanvasMenuItems!(
      h.canvas,
    );
    await menu.find((a) => a.content === 'Create Empty SugarCube')!.callback();
    const draft = h.graph._nodes.find((n) => n.properties.sugarcubes_kind === 'cube_draft')!;
    const g = draft.subgraph,
      node = window.LiteGraph!.createNode('ImageInvert') as unknown as Node;
    g.add(node);
    const port = g.addInput('Camera image', 'IMAGE'),
      out = g.addOutput('Corrected image', 'IMAGE');
    const url = '/extensions/SugarCubes/comfyui/ui/cube/graph/CubeExternalInterface.js';
    const {
      resolveCubeExternalInterface,
    }: typeof import('../../../frontend/comfyui/ui/cube/graph/CubeExternalInterface.js') =
      await import(url);
    const sample = () => {
      const exposed = resolveCubeExternalInterface(
        draft as unknown as Parameters<typeof resolveCubeExternalInterface>[0],
      );
      return {
        inputs: exposed.inputSlots.map((i) => draft.inputs[i]!.name),
        outputs: exposed.outputSlots.map((i) => draft.outputs[i]!.name),
      };
    };
    const empty = sample();
    port.connect(node.inputs[0]!, node);
    const input = sample();
    out.connect(node.outputs[0]!, node);
    return {
      empty,
      input,
      complete: sample(),
      native: { input: node.inputs[0]?.link, output: node.outputs[0]?.links },
    };
  });
  const actual = {
    empty: state.empty,
    input: state.input,
    complete: state.complete,
    innerConnected: state.native.input != null && Boolean(state.native.output?.length),
  };
  await observeInstalledBehavior(info, state, actual);
  expect(
    actual,
    'S41: empty native draft ports stay off the closed face until the image input and corrected output connect independently',
  ).toEqual({
    empty: { inputs: [], outputs: [] },
    input: { inputs: ['Camera image'], outputs: [] },
    complete: { inputs: ['Camera image'], outputs: ['Corrected image'] },
    innerConnected: true,
  });
});
