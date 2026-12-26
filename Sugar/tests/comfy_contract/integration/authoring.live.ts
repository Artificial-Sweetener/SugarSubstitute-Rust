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
/** Exercise authoring, projection and serialization through the running pack's public entry points. */
import { test, expect } from '../support/LiveComfy.js';
import { isRecord } from '../../../frontend/comfyui/ui/types/common.js';
import {
  command,
  importIntoBlank,
  loadWorkflow,
  LINKED_IMAGES_WORKFLOW,
  setting,
} from '../support/NativeWorkflow.js';
import type { snapshotInstance } from '../../../frontend/comfyui/ui/graph/DirtySnapshotter.js';
import type {
  ComfyCanvas,
  ComfyGraph,
  ComfyNode,
} from '../../../frontend/comfyui/ui/types/graph.js';

test('dirty snapshots preserve native link endpoints and distinguish edits from moving a whole Cube', async ({
  loaded: page,
}) => {
  const observed = await page.evaluate(async (workflow) => {
    const { app } = await import('/scripts/app.js');
    const module = '/extensions/SugarCubes/comfyui/ui/graph/DirtySnapshotter.js';
    const dirty: { snapshotInstance: typeof snapshotInstance } = await import(module);
    // Comfy loads and owns these graph methods outside its published extension types.
    const host = app as unknown as {
      loadGraphData(graph: unknown): Promise<void>;
      graph: ComfyGraph & {
        getNodeById(id: number): {
          pos: [number, number];
          widgets: { name: string; value: unknown }[];
        };
      };
    };
    await host.loadGraphData(workflow);
    const capture = (x: number, y: number) =>
      dirty.snapshotInstance(host.graph, [1, 2], [], [x, y], null);
    const before = capture(100, 100);
    for (const id of [1, 2]) {
      const node = host.graph.getNodeById(id);
      node.pos = [node.pos[0] + 80, node.pos[1] + 30];
    }
    const moved = capture(180, 130);
    const width = host.graph.getNodeById(1).widgets.find((w) => w.name === 'width');
    if (!width) throw new Error('The EmptyImage width widget is missing');
    width.value = 48;
    const edited = capture(180, 130);
    width.value = 32;
    return { before, moved, edited, restored: capture(180, 130) };
  }, LINKED_IMAGES_WORKFLOW);
  await test.info().attach('measured-host-state', {
    body: JSON.stringify(observed),
    contentType: 'application/json',
  });
  expect(observed.before.links).toEqual([
    // DirtySnapshotter deliberately normalizes LiteGraph's renderer-specific link type.
    { origin: '1', origin_slot: 0, target: '2', target_slot: 0, type: '' },
  ]);
  expect(observed.before.nodes.map((n) => n.pos)).toEqual([
    [0, 0],
    [380, 60],
  ]);
  expect(observed.moved).toEqual(observed.before);
  expect(observed.edited.nodes[0]!.widgets).toContainEqual({ name: 'width', value: 48 });
  expect(observed.edited).not.toEqual(observed.before);
  expect(observed.restored).toEqual(observed.before);
});

test('native sockets recover the saved wire and project every upstream connection in order', async ({
  loaded: page,
}) => {
  const observed = await page.evaluate(async (workflow) => {
    const { app } = await import('/scripts/app.js');
    const queryUrl = '/extensions/SugarCubes/comfyui/ui/graph/GraphQuery.js';
    const policyUrl = '/extensions/SugarCubes/comfyui/ui/surface/CubeFaceCardPolicy.js';
    const { collectGraphLinks }: typeof import('../../../frontend/comfyui/ui/graph/GraphQuery.js') =
      await import(queryUrl);
    const {
      linkedOriginNodeIds,
    }: typeof import('../../../frontend/comfyui/ui/surface/CubeFaceCardPolicy.js') = await import(
      policyUrl
    );
    // Loading the active tab may race Comfy's restoration of its startup workflow. The socket
    // contract uses the installed graph constructor and registered nodes with an independent graph.
    const Graph = Object.getPrototypeOf(app.graph).constructor as new () => ComfyGraph & {
      configure(data: unknown): void;
      getNodeById(id: string): ComfyNode | null;
    };
    const graph = new Graph();
    graph.configure({
      ...workflow,
      nodes: workflow.nodes.map((node) => ({ ...node, id: String(node.id) })),
      links: workflow.links.map(([id, origin, output, target, input, type]) => [
        id,
        String(origin),
        output,
        String(target),
        input,
        type,
      ]),
    });
    const origin = graph.getNodeById('1');
    const target = graph.getNodeById('2');
    const input = target?.inputs?.[0];
    if (!origin?.outputs?.[0] || !target || !input)
      throw new Error(
        'Expected EmptyImage output 0 and ImageInvert input 0 after loading. Observed ' +
          JSON.stringify([origin?.type ?? null, target?.type ?? null]),
      );
    return {
      recovered: collectGraphLinks({ _nodes: [origin, target] }),
      upstream: linkedOriginNodeIds(target, graph),
      combined: linkedOriginNodeIds({ inputs: [{ links: [1, 1], link: input.link }] }, graph),
    };
  }, LINKED_IMAGES_WORKFLOW);
  await test.info().attach('measured-host-state', {
    body: JSON.stringify(observed),
    contentType: 'application/json',
  });
  expect(
    observed.recovered,
    'Both native sockets must reconstruct the saved IMAGE wire without either graph link table',
  ).toEqual([
    expect.objectContaining({
      id: 1,
      origin_id: '1',
      origin_slot: 0,
      target_id: '2',
      target_slot: 0,
      type: 'IMAGE',
    }),
  ]);
  expect(observed.upstream, 'The installed target input resolves the EmptyImage origin').toEqual([
    '1',
  ]);
  expect(
    observed.combined,
    'A historical input carrying both forms projects plural IDs first and retains the singular ID and duplicates',
  ).toEqual(['1', '1', '1']);
});

const script = [
  'use "Artificial-Sweetener/Base-Cubes/Compatibility.cube" as Left',
  'use "Artificial-Sweetener/Base-Cubes/Compatibility.cube" as Right',
  'set Left.color.width = 48',
  'set Right.color.width = 64',
].join('\n');

test('prompt relations expose only earlier compatible Cubes and restore independent editing', async ({
  loaded: page,
}) => {
  const cube = 'use "Artificial-Sweetener/Base-Cubes/PromptStudio.cube" as ';
  await importIntoBlank(page, cube + 'First\n' + cube + 'Second');
  await command(page, 'SugarCubes.ToggleMasonry');
  const masonry = page.locator('.sugarcubes-workflow-masonry');
  const editors = masonry.locator('.cm-content:visible');
  await expect(editors).toHaveCount(2);
  const selector = masonry.locator('.sc-node-link:visible');
  await expect(selector).toHaveCount(1);
  const before = { editors: await editors.count(), selectors: await selector.count() };
  await selector.getByText('Independent', { exact: true }).click();
  await page.getByText('🔗 First', { exact: true }).last().click();
  await expect(editors).toHaveCount(1);
  await expect(editors).toHaveText('sunlit garden');
  const linked = await editors.allTextContents();
  await selector.getByText('🔗 First', { exact: true }).click();
  await page.getByText('Independent', { exact: true }).last().click();
  await expect(editors).toHaveCount(2);
  const restored = await editors.allTextContents();
  await test.info().attach('measured-host-state', {
    contentType: 'application/json',
    body: JSON.stringify({ before, linked, restored }),
  });
});

test('native paste adds an ordinary node and rejects a buried Cube before changing the workflow', async ({
  loaded: page,
}) => {
  await loadWorkflow(page);
  const result = await page.evaluate(async () => {
    const { app } = await import('/scripts/app.js');
    interface SavedNode {
      id: number;
      type: string;
      pos: number[];
      widgets_values: unknown[];
    }
    const host = app as unknown as {
      graph: {
        serialize(): { nodes: SavedNode[]; definitions?: { subgraphs?: { id: string }[] } };
      };
      canvas: { _deserializeItems(data: unknown, options: { position: number[] }): unknown };
    };
    const source = host.graph.serialize().nodes.find((node) => node.id === 1);
    if (!source) throw new Error('Missing native EmptyImage clipboard source');
    const options = { position: [540, 320] };
    host.canvas._deserializeItems({ nodes: [structuredClone(source)] }, options);
    const graph = host.graph.serialize();
    const copy = graph.nodes.find((node) => node.id !== source.id);
    const graphState = () => {
      const workflow = host.graph.serialize();
      return {
        nodes: workflow.nodes.map((node) => node.id),
        definitions: workflow.definitions?.subgraphs?.map((def) => def.id) ?? [],
      };
    };
    const before = graphState();
    let rejection: string | null = null;
    try {
      host.canvas._deserializeItems(
        {
          nodes: [structuredClone(source)],
          subgraphs: [
            {
              id: '7cf06158-a09a-4c9c-b57d-d60b3836663f',
              nodes: [{ type: 'test-cube', properties: { sugarcubes_kind: 'cube' } }],
            },
          ],
        },
        options,
      );
    } catch (error: unknown) {
      rejection = error instanceof Error ? error.message : String(error);
    }
    return {
      count: graph.nodes.length,
      copied: copy && {
        type: copy.type,
        position: Array.from(copy.pos),
        widgets: copy.widgets_values,
      },
      before,
      after: graphState(),
      rejection,
    };
  });
  await test.info().attach('measured-host-state', {
    body: JSON.stringify(result),
    contentType: 'application/json',
  });
  expect(result.count).toBe(2);
  expect(result.copied).toEqual({
    type: 'EmptyImage',
    position: [540, 320],
    widgets: [32, 16, 1, 16711680],
  });
  expect(result.rejection).toContain('contains a SugarCube nested inside a Subgraph');
  expect(
    result.after,
    'Refusing the copied definition must preserve both existing nodes and every registered subgraph',
  ).toEqual(result.before);
});

test(
  'editing a projected Cube field in masonry persists the change when the card remounts',
  { tag: '@browser' },
  async ({ loaded: page }) => {
    await setting(page, 'Comfy.VueNodes.Enabled', true);
    await importIntoBlank(
      page,
      'use "Artificial-Sweetener/Base-Cubes/Compatibility.cube" as Swatch',
    );
    await command(page, 'SugarCubes.ToggleMasonry');
    const masonry = page.locator('.sugarcubes-workflow-masonry');
    const row = masonry.getByTestId('node-widget').filter({ has: page.getByText(/^height$/i) });
    const field = row.locator('input');
    await expect(field).toHaveValue('16');
    const before = await field.inputValue();
    await field.fill('24');
    await field.press('Enter');
    await expect(field).toHaveValue('24');
    const edited = await field.inputValue();
    await command(page, 'SugarCubes.ToggleMasonry');
    await expect(masonry).toBeHidden();
    await command(page, 'SugarCubes.ToggleMasonry');
    await expect(field).toHaveValue('24');
    const reopened = await field.inputValue();
    await test.info().attach('measured-host-state', {
      contentType: 'application/json',
      body: JSON.stringify({ before, edited, reopened }),
    });
  },
);

test('two authored Cubes retain distinct aliases and widths through live graph serialization and script replay', async ({
  loaded: page,
  request,
}) => {
  const installed = await page.evaluate(async (source) => {
    const { app } = await import('/scripts/app.js');
    const graph = app as typeof app & {
      loadGraphData(value: unknown): Promise<void>;
      graphToPrompt(): Promise<{ workflow: unknown }>;
    };
    await graph.loadGraphData({
      version: 0.4,
      last_node_id: 0,
      last_link_id: 0,
      nodes: [],
      links: [],
      groups: [],
      config: {},
      extra: {},
    });
    const receipt: unknown = await window.SugarCubes.importSugarScript(source);
    return { receipt, workflow: (await graph.graphToPrompt()).workflow };
  }, script);
  expect(installed.receipt).toMatchObject({
    instanceIds: [expect.any(String), expect.any(String)],
  });
  const rendered = await request.post('/api/sugarcubes/v2/sugarscript/render', {
    data: { workflow: installed.workflow },
  });
  await expect(rendered).toBeOK();
  const document: unknown = await rendered.json();
  if (!isRecord(document) || typeof document.source !== 'string')
    throw new Error('Missing exported SugarScript');
  expect(document.source).toContain(' as Left');
  expect(document.source).toContain(' as Right');
  expect(document.source).toContain('set Left.color.Width = 48');
  expect(document.source).toContain('set Right.color.Width = 64');
  const replay = await request.post('/api/sugarcubes/v2/sugarscript/compile', {
    data: { source: document.source },
  });
  await expect(replay).toBeOK();
  const compiled: unknown = await replay.json();
  await test.info().attach('measured-host-state', {
    contentType: 'application/json',
    body: JSON.stringify({ receipt: installed.receipt, source: document.source, compiled }),
  });
  expect(compiled).toMatchObject({
    diagnostics: [],
    plan: { instances: [{ alias: 'Left' }, { alias: 'Right' }] },
  });
});

test('invalid SugarScript returns a located diagnostic and leaves the live graph intact', async ({
  loaded: page,
  request,
}) => {
  await loadWorkflow(page);
  const source = 'set Missing.sampler.steps = 24\n';
  const response = await request.post('/api/sugarcubes/v2/sugarscript/compile', {
    data: { source },
  });
  expect(response.status()).toBe(422);
  const diagnostic: unknown = await response.json();
  expect(diagnostic).toMatchObject({
    plan: null,
    diagnostics: [{ code: 'sugarscript.compile.invalid_semantics', span: { start: { line: 1 } } }],
  });
  const unchanged = await page.evaluate(async (source) => {
    const { app } = await import('/scripts/app.js');
    const host = app as typeof app & { graphToPrompt(): Promise<{ output: unknown }> };
    const before = (await host.graphToPrompt()).output;
    try {
      await window.SugarCubes.importSugarScript(source);
    } catch {
      return { before, after: (await host.graphToPrompt()).output };
    }
    throw new Error('Malformed script was accepted');
  }, source);
  await test.info().attach('measured-host-state', {
    contentType: 'application/json',
    body: JSON.stringify({ diagnostic, status: response.status(), ...unchanged }),
  });
  expect(unchanged.before).toHaveProperty('1');
  expect(unchanged.after).toEqual(unchanged.before);
});

test('applying a Flavor updates the native widget, redraws both graph layers and survives reopening', async ({
  loaded: page,
}) => {
  await loadWorkflow(page);
  const measured = await page.evaluate(async () => {
    const { app } = await import('/scripts/app.js');
    const url = '/extensions/SugarCubes/comfyui/ui/flavors/FlavorGraphProjection.js';
    const {
      FlavorGraphProjection,
    }: typeof import('../../../frontend/comfyui/ui/flavors/FlavorGraphProjection.js') =
      await import(url);
    const host = app as unknown as {
      graph: ComfyGraph & {
        getNodeById(id: number): ComfyNode;
        serialize(): unknown;
      };
      canvas: ComfyCanvas;
      loadGraphData(value: unknown): Promise<void>;
    };
    const graph = host.graph;
    const width = () =>
      host.graph.getNodeById(1).widgets?.find((widget) => widget.name === 'width')?.value;
    const before = width();
    const canvas = host.canvas;
    const originalCanvasRedraw = canvas.setDirty;
    if (!originalCanvasRedraw) throw new Error('The installed canvas has no setDirty hook');
    const ownCanvasRedraw = Object.getOwnPropertyDescriptor(canvas, 'setDirty');
    const canvasRedraws: unknown[][] = [];
    const previous = graph.setDirtyCanvas;
    if (!previous) throw new Error('The installed graph has no setDirtyCanvas hook');
    const descriptor = Object.getOwnPropertyDescriptor(graph, 'setDirtyCanvas');
    const redraws: unknown[] = [];
    graph.setDirtyCanvas = function (foreground, background) {
      redraws.push([this === graph, foreground, background, width()]);
      return previous.call(this, foreground, background);
    };
    try {
      canvas.setDirty = function (foreground, background) {
        canvasRedraws.push([this === canvas, foreground, background, width()]);
        return originalCanvasRedraw.call(this, foreground, background);
      };
      new FlavorGraphProjection({ getApp: () => host }).applyValues(
        graph,
        {
          nodes: [1],
          surface: {
            default_flavor_id: 'original',
            controls: [
              {
                control_id: 'color.width',
                symbol: 'color',
                class_type: 'EmptyImage',
                input_name: 'width',
              },
            ],
          },
        },
        {
          id: 'wide',
          name: 'Wide',
          scope: 'authored',
          stale: false,
          values: { 'color.width': 80 },
        },
      );
    } finally {
      if (ownCanvasRedraw) Object.defineProperty(canvas, 'setDirty', ownCanvasRedraw);
      else delete canvas.setDirty;
      if (descriptor) Object.defineProperty(graph, 'setDirtyCanvas', descriptor);
      else delete graph.setDirtyCanvas;
    }
    const after = width();
    await host.loadGraphData(graph.serialize());
    return { before, after, reopened: width(), redraws, canvasRedraws };
  });
  await test.info().attach('measured-host-state', {
    body: JSON.stringify(measured),
    contentType: 'application/json',
  });
  expect(measured).toMatchObject({ before: 32, after: 80, reopened: 80 });
  expect(measured.redraws).toContainEqual([true, true, true, 80]);
  expect(measured.canvasRedraws).toContainEqual([true, true, true, 80]);
});

test('Flavor edits persist a native property without a widget across workflow reload', async ({
  loaded: page,
}) => {
  await loadWorkflow(page);
  const observed = await page.evaluate(async () => {
    const { app } = await import('/scripts/app.js');
    const url = '/extensions/SugarCubes/comfyui/ui/flavors/FlavorGraphProjection.js';
    const {
      FlavorGraphProjection,
    }: typeof import('../../../frontend/comfyui/ui/flavors/FlavorGraphProjection.js') =
      await import(url);
    const host = app as unknown as {
      graph: ComfyGraph & { getNodeById(id: number): ComfyNode; serialize(): unknown };
      loadGraphData(value: unknown): Promise<void>;
    };
    const name = 'compatibility_property';
    const getNode = () => host.graph.getNodeById(1);
    const node = getNode();
    if (!node.properties) throw new Error('Missing native EmptyImage properties');
    node.properties.sugarcubes_symbol = 'color';
    const projection = new FlavorGraphProjection(null);
    const metadata = {
      nodes: [1],
      surface: {
        default_flavor_id: 'original',
        controls: [
          {
            control_id: 'color.property',
            symbol: 'color',
            class_type: 'EmptyImage',
            input_name: name,
          },
        ],
      },
    };
    const hasOwn = () => Object.prototype.hasOwnProperty.call(getNode().properties, name);
    const before = hasOwn();
    const widget = node.widgets?.some((field) => field.name === name);
    projection.applyValues(host.graph, metadata, {
      id: 'property',
      name: 'Property',
      scope: 'authored',
      stale: false,
      values: { 'color.property': false },
    });
    const after = hasOwn();
    const saved = projection.collectValues(host.graph, metadata);
    await host.loadGraphData(host.graph.serialize());
    return {
      before,
      widget,
      after,
      saved,
      reopened: hasOwn(),
      value: getNode().properties?.[name],
    };
  });
  await test.info().attach('measured-host-state', {
    body: JSON.stringify(observed),
    contentType: 'application/json',
  });
  expect(observed).toEqual({
    before: false,
    widget: false,
    after: true,
    saved: { 'color.property': false },
    reopened: true,
    value: false,
  });
});
