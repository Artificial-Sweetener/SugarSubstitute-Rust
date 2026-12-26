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
/** Save a real graph while Plugin Mode mounts and removes its virtual Overrides card. */
import { test, expect } from '../support/LiveComfy.js';
import {
  importIntoBlank,
  loadWorkflow,
  setting,
  waitForWorkflowRestore,
} from '../support/NativeWorkflow.js';
import type { ComfyNode } from '../../../frontend/comfyui/ui/types/graph.js';
import { observeInstalledBehavior } from '../support/InstalledObservation.js';

/** The installed Comfy workflow exporter used by the saved-definition scenarios. */
interface WorkflowExporter<T> {
  graphToPrompt(): Promise<{ workflow: T }>;
}

test('reopening a run workflow shows the resolved prompt and keeps the editable source text', async ({
  loaded: page,
}, info) => {
  await loadWorkflow(page);
  const measured = await page.evaluate(async () => {
    const { app } = await import('/scripts/app.js');
    interface SavedNode {
      id: number | string;
      type: string;
      widgets_values?: unknown[];
      widgets_values_named?: Record<string, unknown>;
    }
    interface Saved {
      nodes: SavedNode[];
    }
    const host = app as unknown as {
      graph: { add(node: ComfyNode): void; getNodeById(id: number | string): ComfyNode };
      graphToPrompt(): Promise<{ workflow: Saved }>;
      loadGraphData(data: Saved): Promise<void>;
      ui: {
        settings: {
          getSettingValue(key: string): unknown;
          setSettingValue(key: string, value: boolean): Promise<void>;
        };
      };
    };
    const path = '/extensions/SugarCubes/comfyui/ui/execution/application/WorkflowPromptTexts.js';
    const {
      workflowWithPromptTexts,
    }: typeof import('../../../frontend/comfyui/ui/execution/application/WorkflowPromptTexts.js') =
      await import(path);
    const clip = window.LiteGraph?.createNode('CLIPTextEncode') as ComfyNode | undefined;
    const widget = clip?.widgets?.find(({ name }) => name === 'text');
    if (!clip || !widget) throw new Error('CLIPTextEncode must expose its native text widget.');
    host.graph.add(clip);
    const id = clip.id;
    if (id === undefined) throw new Error('Comfy must assign the inserted prompt a graph ID.');
    widget.value = 'editable scene';
    const { workflow } = await host.graphToPrompt();
    const rewritten = workflowWithPromptTexts(
      workflow,
      new Map([['editable scene', 'run scene']]),
    ) as Saved;
    const read = (saved: Saved) => {
      const node = saved.nodes.find((item) => item.type === 'CLIPTextEncode');
      if (!node)
        throw new Error('The saved workflow must include the inserted CLIPTextEncode node.');
      return {
        positional: node.widgets_values,
        named: node.widgets_values_named?.text,
      };
    };
    const source = read(workflow);
    const run = read(rewritten);
    const reopen = async () => {
      await host.loadGraphData(structuredClone(rewritten));
      return host.graph.getNodeById(id).widgets?.find(({ name }) => name === 'text')?.value;
    };
    const reopened = await reopen();
    const key = 'Comfy.Workflow.NamedValuesRestore';
    const settings = host.ui.settings;
    const previous = settings.getSettingValue(key);
    let namedRestore: { enabled: unknown; reopened: unknown } | undefined;
    if (typeof previous === 'boolean') {
      try {
        await settings.setSettingValue(key, true);
        await new Promise<void>((resolve) => requestAnimationFrame(() => resolve()));
        namedRestore = { enabled: settings.getSettingValue(key), reopened: await reopen() };
      } finally {
        await settings.setSettingValue(key, previous);
      }
    }
    return { source, run, reopened, namedRestore };
  });
  await info.attach('measured-host-state', {
    body: JSON.stringify(measured),
    contentType: 'application/json',
  });
  expect(measured.source.positional).toContain('editable scene');
  expect(measured.run.positional).toContain('run scene');
  expect(measured.reopened, 'The saved run must reopen with the prompt used for that run').toBe(
    'run scene',
  );
  if (measured.source.named !== undefined || measured.namedRestore !== undefined)
    expect(
      measured.namedRestore,
      'Restoring widgets by name must reopen the resolved run prompt',
    ).toEqual({
      enabled: true,
      reopened: 'run scene',
    });
});

test('Plugin Mode saves Overrides placement without adding its presentation node to the workflow', async ({
  loaded: page,
}) => {
  await waitForWorkflowRestore(page);
  await setting(page, 'SugarCubes.Appearance.PluginMode', false);
  await loadWorkflow(page);
  const prior = await page.evaluateHandle(async () => {
    const { app } = await import('/scripts/app.js');
    return Reflect.get(app.graph, 'onSerialize') as unknown;
  });
  const card = page.locator('.sc-overrides-toolbar[data-sc-overrides-graph]');
  try {
    await setting(page, 'SugarCubes.Appearance.PluginMode', true);
    await expect(card).toBeAttached();
    const measured = await page.evaluate(async () => {
      const { app } = await import('/scripts/app.js');
      const graph = app.graph as unknown as {
        readonly nodes: ComfyNode[];
        extra: Record<string, unknown>;
        serialize(): { nodes: ComfyNode[]; extra: Record<string, unknown> };
      };
      const node = graph.nodes.find((node) => node.type === 'SugarCubes/GlobalOverrides');
      if (!node?.pos) throw new Error('The native graph lacks the mounted Global Overrides card.');
      if (typeof node.collapse !== 'function') throw new Error('Missing virtual card guard');
      node.collapse();
      const expanded = node.collapsible === false && !node.flags?.collapsed;
      const modulePath =
        '/extensions/SugarCubes/comfyui/ui/surface/masonry/WorkflowMasonryProjection.js';
      const {
        projectWorkflowMasonry,
      }: typeof import('../../../frontend/comfyui/ui/surface/masonry/WorkflowMasonryProjection.js') =
        await import(modulePath);
      const sections = projectWorkflowMasonry({ _nodes: [node] }, []).length;
      node.pos[0] = 320;
      node.pos[1] = 480;
      graph.extra = { ...graph.extra, compatibilityFixture: 'keep' };
      const saved = graph.serialize();
      return {
        expanded,
        sections,
        nodes: saved.nodes.map(({ id, type }) => ({ id, type })),
        placement: saved.extra.sugarcubes_override_card,
        retained: saved.extra.compatibilityFixture,
      };
    });
    await observeInstalledBehavior(test.info(), measured, measured);
    expect(measured.expanded).toBe(true);
    expect.soft(measured.sections).toBe(0);
    expect.soft(measured.nodes).toEqual([{ id: 1, type: 'EmptyImage' }]);
    expect.soft(measured.placement).toEqual({ x: 320, y: 480, width: 400 });
    expect.soft(measured.retained).toBe('keep');
    await setting(page, 'SugarCubes.Appearance.PluginMode', false);
    await expect(card).toHaveCount(0);
    const restored = await page.evaluate(async (prior) => {
      const { app } = await import('/scripts/app.js');
      return Reflect.get(app.graph, 'onSerialize') === prior;
    }, prior);
    expect(restored, 'Removing the virtual card restores the preceding host serializer').toBe(true);
  } finally {
    await prior.dispose();
    await setting(page, 'SugarCubes.Appearance.PluginMode', false);
  }
});

test('a renamed Cube output keeps its exact wire lookup, gutter label and saved boundary name', async ({
  loaded: page,
}, info) => {
  await waitForWorkflowRestore(page);
  await importIntoBlank(page, 'use "Artificial-Sweetener/Base-Cubes/Invert.cube" as Inverter');
  const observed = await page.evaluate(async () => {
    const { app } = await import('/scripts/app.js');
    const base = '/extensions/SugarCubes/comfyui/ui/';
    const { getGraphNodes }: typeof import('../../../frontend/comfyui/ui/graph/GraphQuery.js') =
      await import(base + 'graph/GraphQuery.js');
    const {
      isCubeNode,
    }: typeof import('../../../frontend/comfyui/ui/cube/node/ComfyCubeNodeFactory.js') =
      await import(base + 'cube/node/ComfyCubeNodeFactory.js');
    const {
      synchronizeCubeOutputSurfaceNames,
    }: typeof import('../../../frontend/comfyui/ui/cube/CubeOutputSurfaceSynchronizer.js') =
      await import(base + 'cube/CubeOutputSurfaceSynchronizer.js');
    const {
      resolveOutputSlotIndex,
    }: typeof import('../../../frontend/comfyui/ui/import/ImportNodeWriter.js') = await import(
      base + 'import/ImportNodeWriter.js'
    );
    const {
      layoutCubeOutputPorts,
    }: typeof import('../../../frontend/comfyui/ui/surface/CubePortGutterLayout.js') = await import(
      base + 'surface/CubePortGutterLayout.js'
    );
    interface Saved {
      definitions: { subgraphs: { id: string; outputs: { name: string; type: string }[] }[] };
    }
    const host = app as unknown as {
      graph: { serialize(): Saved };
      loadGraphData(data: Saved): Promise<void>;
    };
    function readCube() {
      const cube = getGraphNodes(app.graph).find(isCubeNode);
      if (!cube || !cube.outputs[0] || !cube.subgraph.outputs[0])
        throw new Error('The Invert Cube must expose its output on both native objects.');
      return { cube, socket: cube.outputs[0], definition: cube.subgraph.outputs[0] };
    }
    const { cube, socket, definition } = readCube();
    definition.name = 'output.17';
    const changed = synchronizeCubeOutputSurfaceNames(cube);
    const stable = synchronizeCubeOutputSurfaceNames(cube);
    const namedIndex = resolveOutputSlotIndex(cube, '17');
    const numericIndex = resolveOutputSlotIndex(cube, 17);
    const unresolvedNumber = resolveOutputSlotIndex(cube, '18');
    const [gutter] = layoutCubeOutputPorts(
      [socket],
      { x: 0, y: 0, width: 300, height: 200 },
      null,
      32,
    );
    const saved = structuredClone(host.graph.serialize());
    const serialized = saved.definitions.subgraphs.find((entry) => entry.id === cube.subgraph.id)
      ?.outputs[0];
    const before = {
      socket: socket.name,
      definition: definition.name,
      gutter: gutter?.name,
      type: gutter?.type,
      retained: gutter?.slot === socket,
    };
    await host.loadGraphData(saved);
    const reopened = readCube();
    return {
      changed,
      stable,
      namedIndex,
      numericIndex,
      unresolvedNumber,
      before,
      saved: serialized?.name,
      savedType: serialized?.type,
      reopenedSocket: reopened.socket.name,
      reopenedDefinition: reopened.definition.name,
      reopenedIndex: resolveOutputSlotIndex(reopened.cube, '17'),
    };
  });
  await info.attach('measured-host-state', {
    body: JSON.stringify(observed),
    contentType: 'application/json',
  });
  expect(observed).toEqual({
    changed: true,
    stable: false,
    namedIndex: 0,
    numericIndex: 17,
    unresolvedNumber: 18,
    before: { socket: '17', definition: '17', gutter: '17', type: 'IMAGE', retained: true },
    saved: '17',
    savedType: 'IMAGE',
    reopenedSocket: '17',
    reopenedDefinition: '17',
    reopenedIndex: 0,
  });
});

test('saving merges live Cube definitions over stale entries and preserves declared siblings', async ({
  loaded: page,
}, info) => {
  await importIntoBlank(page, 'use "Artificial-Sweetener/Base-Cubes/Compatibility.cube" as Swatch');
  const observed = await page.evaluate(async () => {
    const { app } = await import('/scripts/app.js');
    interface Saved {
      id: string;
      name: string;
    }
    interface Envelope {
      subgraphs: Saved[];
      fixture?: string[];
    }
    const module = '/extensions/SugarCubes/comfyui/ui/graph/WorkflowPayloadBuilder.js';
    const {
      enrichWorkflowPayload,
    }: {
      enrichWorkflowPayload: (workflow: unknown, graph: unknown) => { definitions: Envelope };
    } = await import(module);
    const exporter = app as unknown as WorkflowExporter<{ definitions: Envelope }>;
    const { workflow } = await exporter.graphToPrompt();
    const real = workflow.definitions.subgraphs[0];
    if (!real) throw new Error('The native workflow has no saved Cube definition.');
    const authored = structuredClone(workflow);
    const originalId = real.id;
    const declaredId = '157d0c04-1847-496a-8dd0-3bea76d64244';
    authored.definitions = {
      ...authored.definitions,
      fixture: ['companion metadata'],
      subgraphs: [
        { ...real, id: declaredId, name: 'Declared only' },
        { ...real, name: 'Stale' },
      ],
    };
    const before = JSON.stringify(authored);
    const merged = enrichWorkflowPayload(authored, app.graph);
    const restored = merged.definitions.subgraphs;
    return {
      savedName: real.name,
      definitions: restored.map((d) => ({
        identity: d.id === declaredId ? 'declared' : d.id === originalId ? 'live' : 'unexpected',
        name: d.name,
      })),
      sibling: merged.definitions.fixture,
      siblingDetached: merged.definitions.fixture !== authored.definitions.fixture,
      inputUnchanged: JSON.stringify(authored) === before,
    };
  });
  await info.attach('measured-host-state', {
    body: JSON.stringify(observed),
    contentType: 'application/json',
  });
  expect(observed.savedName).toEqual(expect.any(String));
  expect(observed.definitions).toEqual([
    { identity: 'declared', name: 'Declared only' },
    { identity: 'live', name: observed.savedName },
  ]);
  expect(observed.sibling).toEqual(['companion metadata']);
  expect(observed.inputUnchanged).toBe(true);
  expect(observed.siblingDetached).toBe(true);
});

test('removing a Cube from a saved workflow preserves unrelated definitions and locates a malformed envelope', async ({
  loaded: page,
  request,
}, info) => {
  const imported = (await importIntoBlank(
    page,
    'use "Artificial-Sweetener/Base-Cubes/Compatibility.cube" as Swatch',
  )) as { instanceIds: string[] };
  const workflow = (await page.evaluate(async () => {
    const { app } = await import('/scripts/app.js');
    return (await (app as unknown as WorkflowExporter<unknown>).graphToPrompt()).workflow;
  })) as {
    definitions: { subgraphs: Record<string, unknown>[]; companion?: string };
    nodes: unknown[];
  };
  workflow.definitions.companion = 'keep';
  const retained = { id: 'dd5e53c3-5d47-4d73-83c6-6a3187784254', name: 'Unrelated', nodes: [] };
  workflow.definitions.subgraphs.push(retained);
  const remove = (value: unknown) =>
    request.post('/api/sugarcubes/v2/workflows/cubes/remove', {
      data: { schema_version: 1, workflow: value, instance_id: imported.instanceIds[0] },
    });
  const response = await remove(workflow);
  const body = (await response.json()) as {
    workflow?: typeof workflow;
    instances?: unknown[];
    error?: { message?: string };
  };
  const rejected = await remove({ ...workflow, definitions: [] });
  const rejection = (await rejected.json()) as {
    error?: { code?: string; phase?: string; path?: string };
  };
  const measured = {
    status: response.status(),
    error: body.error?.message,
    instances: body.instances?.length,
    companion: body.workflow?.definitions.companion,
    definitions: body.workflow?.definitions.subgraphs,
    rejected: { status: rejected.status(), ...rejection.error },
  };
  await info.attach('measured-host-state', {
    body: JSON.stringify(measured),
    contentType: 'application/json',
  });
  expect(measured).toMatchObject({
    status: 200,
    instances: 0,
    companion: 'keep',
    definitions: [retained],
    rejected: {
      status: 422,
      code: 'workflow.invalid_definitions',
      phase: 'workflow',
      path: '$.definitions',
    },
  });
  expect(measured.definitions).toHaveLength(1);
});

test('reopening an exported Cube restores its input and output connections from saved boundary links', async ({
  loaded: page,
}, info) => {
  await importIntoBlank(page, 'use "Artificial-Sweetener/Base-Cubes/Compatibility.cube" as Swatch');
  const result = await page.evaluate(async () => {
    interface Port {
      name: string;
      linkIds?: number[];
    }
    interface Link {
      id: number;
      origin_id: number | string;
      origin_slot: number;
      target_id: number | string;
      target_slot: number;
      type: string;
    }
    interface Saved<LinkForm = Link> {
      definitions: { subgraphs: { inputs: Port[]; outputs: Port[]; links: LinkForm[] }[] };
    }
    const { app } = await import('/scripts/app.js');
    const host = app as unknown as {
      graph: { serialize(): Saved };
      loadGraphData(data: Saved): Promise<void>;
    };
    const path = '/extensions/SugarCubes/comfyui/ui/cube/CubeSerializedBoundaryRepair.js';
    const {
      repairCubeBoundaryLinks,
    }: typeof import('../../../frontend/comfyui/ui/cube/CubeSerializedBoundaryRepair.js') =
      await import(path);
    function definition<LinkForm>(workflow: Saved<LinkForm>) {
      const defs = workflow.definitions.subgraphs;
      if (defs.length !== 1 || !defs[0])
        throw new Error('Saving Swatch must retain exactly one Cube definition.');
      return defs[0];
    }
    function ports(workflow: Saved<unknown>) {
      const { inputs, outputs } = definition(workflow);
      const view = ({ name, linkIds }: Port) => ({ name, ids: linkIds ?? [] });
      return { inputs: inputs.map(view), outputs: outputs.map(view) };
    }
    const saved = structuredClone(host.graph.serialize());
    const original = ports(saved);
    const def = definition(saved);
    for (const port of [...def.inputs, ...def.outputs]) delete port.linkIds;
    const legacy: Saved<Link | unknown[]> = structuredClone(saved);
    definition(legacy).links = def.links.map(
      ({ id, origin_id, origin_slot, target_id, target_slot, type }) => [
        id,
        origin_id,
        origin_slot,
        target_id,
        target_slot,
        type,
      ],
    );
    const repaired = repairCubeBoundaryLinks(legacy);
    const tuplePorts = ports(legacy);
    await host.loadGraphData(saved);
    return { original, repaired, tuplePorts, reopened: ports(host.graph.serialize()) };
  });
  await info.attach('measured-host-state', {
    body: JSON.stringify(result),
    contentType: 'application/json',
  });
  expect(result.original.inputs).toEqual([{ name: 'input.width', ids: [expect.any(Number)] }]);
  expect(result.original.outputs).toEqual([{ name: 'image', ids: [expect.any(Number)] }]);
  expect(result.repaired).toBe(2);
  expect(result.tuplePorts).toEqual(result.original);
  expect(result.reopened).toEqual(result.original);
});

test('workflow composition preserves exact seed digits and imported links after a native save and reopen', async ({
  loaded: page,
}, info) => {
  await waitForWorkflowRestore(page);
  const imported = (await importIntoBlank(
    page,
    ['First', 'Second']
      .map((alias) => 'use "Artificial-Sweetener/Base-Cubes/PromptStudio.cube" as ' + alias)
      .join('\n'),
  )) as { instanceIds: [string, string] };
  const [first, second] = imported.instanceIds;
  const result = await page.evaluate(async ([first, second]) => {
    const { app } = await import('/scripts/app.js');
    type Workflow = Record<string, unknown> & { extra: Record<string, unknown> };
    const host = app as unknown as {
      graph: { extra: Record<string, unknown>; serialize(): Workflow };
      loadGraphData(data: Workflow): Promise<void>;
    };
    const path = '/extensions/SugarCubes/comfyui/ui/workflow/';
    const {
      recordExactIntegers,
      readExactDigits,
    }: typeof import('../../../frontend/comfyui/ui/workflow/ExactIntegerRelations.js') =
      await import(path + 'ExactIntegerRelations.js');
    const {
      carryScriptComposition,
    }: typeof import('../../../frontend/comfyui/ui/workflow/ImportedScriptState.js') = await import(
      path + 'ImportedScriptState.js'
    );
    const {
      readImportedNodeLinks,
    }: typeof import('../../../frontend/comfyui/ui/workflow/ImportedNodeLinks.js') = await import(
      path + 'ImportedNodeLinks.js'
    );
    const target = { instanceId: 'A', nodeSymbol: 'Noise', inputName: 'seed' };
    const digits = '18446744073709551615';
    const fieldLink = {
      kind: 'field_link',
      source: { instance_id: first, node_symbol: 'text' },
      targets: [{ instance_id: second, node_symbol: 'text' }],
    };
    const prior = { value_relations: [fieldLink], foreign: 'preserved' };
    const legacy = { ...host.graph.extra };
    Reflect.deleteProperty(legacy, 'sugarcubes_relations');
    const original = { ...legacy, sugarcubes_composition: prior, fixture: 'retained' };
    host.graph.extra = original;
    const attached = host.graph.extra;
    recordExactIntegers(host.graph, [{ ...target, digits }]);
    const seeded = host.graph.extra;
    const imported = { field_annotations: { model: 'hash' } };
    carryScriptComposition(host.graph, { extra: { sugarcubes_composition: imported } });
    imported.field_annotations.model = 'changed at source';
    const observed = {
      replacedOnRecord: seeded !== attached,
      replacedOnImport: host.graph.extra !== seeded,
      originalCount: prior.value_relations.length,
      missing: readImportedNodeLinks({}),
      malformed: readImportedNodeLinks({ extra: { sugarcubes_composition: false } }),
      empty: readImportedNodeLinks({ extra: { sugarcubes_composition: {} } }),
    };
    function measuredFields(graph: { extra: Record<string, unknown> }) {
      return {
        digits: readExactDigits(graph, target, Number(digits)),
        links: readImportedNodeLinks({ extra: graph.extra }),
        sibling: graph.extra.fixture,
      };
    }
    const live = measuredFields(host.graph);
    const saved = structuredClone(host.graph.serialize());
    const serialized = measuredFields(saved);
    await host.loadGraphData(saved);
    const loaded = measuredFields(host.graph);
    const reopened = host.graph.serialize();
    return {
      phases: { live, serialized, loaded, resaved: measuredFields(reopened) },
      ...observed,
      digits: readExactDigits(host.graph, target, Number(digits)),
      links: readImportedNodeLinks(reopened),
      composition: reopened.extra.sugarcubes_composition,
      fixture: reopened.extra.fixture,
    };
  }, imported.instanceIds);
  await info.attach('measured-host-state', {
    body: JSON.stringify(result),
    contentType: 'application/json',
  });
  for (const [phase, fields] of Object.entries(result.phases)) {
    expect.soft(fields, 'Workflow composition during ' + phase).toEqual({
      digits: '18446744073709551615',
      sibling: 'retained',
      links: [
        {
          target: JSON.stringify(['cube', second, 'text']),
          source: JSON.stringify(['cube', first, 'text']),
        },
      ],
    });
  }
  expect(result).toMatchObject({
    replacedOnRecord: true,
    replacedOnImport: true,
    originalCount: 1,
    missing: null,
    malformed: null,
    empty: [],
    digits: '18446744073709551615',
    fixture: 'retained',
    links: [
      {
        target: JSON.stringify(['cube', second, 'text']),
        source: JSON.stringify(['cube', first, 'text']),
      },
    ],
    composition: {
      schema_version: 1,
      foreign: 'preserved',
      field_annotations: { model: 'hash' },
      value_relations: [
        {
          kind: 'exact_integer',
          digits: '18446744073709551615',
          targets: [{ instance_id: 'A', node_symbol: 'Noise', input_name: 'seed' }],
        },
      ],
    },
  });
});

test(
  'a nested workflow with duplicate local IDs, a reroute, a malformed link and a stale widget keeps its links, slots, prompt and history through reload, renderer switch and a round trip',
  { tag: '@browser' },
  async ({ loaded: page }, info) => {
    await waitForWorkflowRestore(page);
    await setting(page, 'Comfy.VueNodes.Enabled', true);
    await importIntoBlank(
      page,
      'use "Artificial-Sweetener/Base-Cubes/Compatibility.cube" as North\nuse "Artificial-Sweetener/Base-Cubes/Invert.cube" as South',
    );
    const scene = await page.evaluateHandle(async () => {
      interface Widget {
        name: string;
        value: unknown;
        callback?: (...args: unknown[]) => unknown;
      }
      interface Node {
        id: string | number;
        type: string;
        pos: number[];
        widgets?: Widget[];
        outputs?: { type?: string }[];
        inputs?: { type?: string }[];
        subgraph?: Graph;
        graph?: Graph;
        rootGraph?: Graph;
        properties: Record<string, unknown>;
        onWidgetChanged?: (...args: unknown[]) => unknown;
        connect(slot: number, target: Node, targetSlot: number): unknown;
      }
      interface Graph {
        _nodes: Node[];
        beforeChange(): void;
        afterChange(): void;
        add(node: Node): void;
        serialize(): Saved;
      }
      interface Saved {
        links?: unknown[];
        nodes?: { id: unknown; widgets_values?: unknown }[];
        definitions?: { subgraphs?: { nodes?: { type?: string; widgets_values?: unknown }[] }[] };
        extra?: Record<string, unknown>;
      }
      interface Tracker {
        checkState(): void;
        undo(): Promise<unknown>;
        undoQueue: unknown[];
        changeCount?: number;
        isLoadingGraph?: boolean;
        _restoringState?: boolean;
        preview?: unknown;
      }
      const { app } = await import('/scripts/app.js');
      const h = app as unknown as {
        graph: Graph;
        canvas: {
          emitBeforeChange?(): void;
          emitAfterChange?(): void;
          selectItems(items: Node[]): void;
          selectedItems?: Set<Node>;
        };
        loadGraphData(data: unknown): Promise<void>;
        graphToPrompt(): Promise<{ output: Record<string, unknown> }>;
        extensionManager: { workflow: { activeWorkflow: { changeTracker: Tracker } } };
      };
      const base = '/extensions/SugarCubes/comfyui/ui/graph/';
      const editHost: typeof import('../../../frontend/comfyui/ui/graph/ComfyWidgetTransaction.js') =
        await import(base + 'ComfyWidgetTransaction.js');
      const widgetHost: typeof import('../../../frontend/comfyui/ui/graph/ComfyWidgetChange.js') =
        await import(base + 'ComfyWidgetChange.js');
      const tracker = () => h.extensionManager.workflow.activeWorkflow.changeTracker;
      // Each Cube's own graph gets a loader asking for the same local ID.
      h.canvas.emitBeforeChange?.();
      for (const root of h.graph._nodes) {
        const loader = window.LiteGraph!.createNode('CheckpointLoaderSimple') as unknown as Node;
        loader.id = 241;
        loader.properties.fixtureMetadata = { owner: String(root.id), future: { unchanged: true } };
        loader.pos = [410, 220];
        root.subgraph!.add(loader);
      }
      // The first Cube's first output reaches the second through a reroute when their types meet.
      const [north, south] = h.graph._nodes;
      const reroute = window.LiteGraph!.createNode('Reroute') as unknown as Node | null;
      let rerouted = false;
      if (reroute && north && south) {
        reroute.pos = [300, 600];
        h.graph.add(reroute);
        const type = north.outputs?.[0]?.type;
        const slot = south.inputs?.findIndex((input) => input.type === type) ?? -1;
        if (type && slot >= 0) {
          north.connect(0, reroute, 0);
          reroute.connect(0, south, slot);
          rerouted = true;
        }
      }
      if (!rerouted || !north || !south || !reroute) throw Error('Missing routed IMAGE connection');
      const addresses = [String(north.id), String(south.id)];
      const rerouteId = String(reroute.id);
      h.canvas.emitAfterChange?.();
      tracker().checkState();
      /** Links by their endpoints, and each Cube graph's loaders, as the data a prompt is built from. */
      const topology = () => {
        const saved = h.graph.serialize();

        return {
          links: saved.links ?? [],
          roots: addresses.map((id) => {
            const outer = h.graph._nodes.find((n) => String(n.id) === id)!;
            const inner = outer.subgraph!._nodes.filter((n) => n.type === 'CheckpointLoaderSimple');
            if (inner.length !== 1) throw Error('Expected one loader per Cube');
            const loader = inner[0]!;
            const widget = loader.widgets!.find((w) => w.name === 'ckpt_name')!;
            return {
              id,
              local: String(loader.id),
              value: widget.value,
              metadata: loader.properties.fixtureMetadata,
            };
          }),
        };
      };
      const prompt = async () => (await h.graphToPrompt()).output;
      /** Saved data without the view state, which follows the canvas, not the graph. */
      const saved = () => {
        const data = JSON.parse(JSON.stringify(h.graph.serialize())) as Saved;
        delete data.extra?.ds;
        return JSON.stringify(data);
      };
      return {
        h,
        tracker,
        topology,
        prompt,
        saved,
        rerouted,
        addresses,
        rerouteId,
        ids: () =>
          h.graph._nodes
            .filter((node) => node.subgraph)
            .map(
              (node) =>
                node.subgraph!._nodes.find((inner) => inner.type === 'CheckpointLoaderSimple')?.id,
            ),
        /** Reload the saved form with a link to nodes that do not exist and a widget value too many. */
        reloadDamaged: async () => {
          const data = JSON.parse(JSON.stringify(h.graph.serialize())) as Saved;
          // Open this saved document in graph view so both renderers own a visible canvas.
          data.extra ??= {};
          data.extra.sugarcubes_view = 'graph';
          const malformed = [987654, 424242, 0, 424243, 0, 'IMAGE'];
          data.links = [...(data.links ?? []), malformed];
          const inner = data.definitions?.subgraphs?.[0]?.nodes?.find(
            (node) => node.type === 'CheckpointLoaderSimple',
          );
          if (!inner || !Array.isArray(inner.widgets_values))
            throw Error('Missing saved loader field list');
          inner.widgets_values = [...(inner.widgets_values as unknown[]), 'stale-extra'];
          const input = JSON.stringify(data);
          await h.loadGraphData(data);
          const after = h.graph.serialize();
          return {
            injected: JSON.parse(input) as Saved,
            malformedKept: (after.links ?? []).some(
              (link) => Array.isArray(link) && link[0] === 987654,
            ),
            staleKept: JSON.stringify(after).includes('stale-extra'),
          };
        },
        edit: (fail: boolean) => {
          const north = h.graph._nodes.find((n) => String(n.id) === addresses[0])!;
          h.canvas.selectItems([north]);
          const loader = north.subgraph!._nodes.find((n) => n.type === 'CheckpointLoaderSimple')!;
          const widget = loader.widgets!.find((w) => w.name === 'ckpt_name')!;
          const original = widget.callback;
          const descriptor = Object.getOwnPropertyDescriptor(widget, 'callback');
          const capture = () => ({
            depth: tracker().undoQueue.length,
            scope: tracker().changeCount,
            loading: tracker().isLoadingGraph,
            restoring: tracker()._restoringState,
            preview: !!tracker().preview,
          });
          const start = capture();
          const depth = start.depth;
          const value = fail ? 'p5-interrupted.safetensors' : 'p5-edited.safetensors';
          const owner = loader.rootGraph ?? loader.graph!;
          const before = owner.beforeChange,
            after = owner.afterChange;
          const starts = Object.getOwnPropertyDescriptor(owner, 'beforeChange');
          const ends = Object.getOwnPropertyDescriptor(owner, 'afterChange');
          const reset = (receiver: object, key: string, prior?: PropertyDescriptor) => {
            if (prior) Object.defineProperty(receiver, key, prior);
            else Reflect.deleteProperty(receiver, key);
          };
          const notify = loader.onWidgetChanged;
          const prior = Object.getOwnPropertyDescriptor(loader, 'onWidgetChanged');
          const previous = widget.value;
          let calls = 0,
            notifications = 0,
            begins = 0,
            finishes = 0,
            receiver = true,
            reason = '';
          try {
            owner.beforeChange = function () {
              receiver = receiver && this === owner;
              begins++;
              return before.call(this);
            };
            owner.afterChange = function () {
              receiver = receiver && this === owner;
              finishes++;
              return after.call(this);
            };
            loader.onWidgetChanged = function (...args: unknown[]) {
              notifications++;
              receiver =
                receiver &&
                this === loader &&
                args[0] === 'ckpt_name' &&
                args[1] === value &&
                args[2] === previous &&
                args[3] === widget;
              return notify?.apply(this, args);
            };
            widget.callback = function (...args: unknown[]) {
              receiver = receiver && this === widget && args[0] === value && args[1] === loader;
              calls++;
              const result = original?.apply(this, args);
              if (fail) throw Error('Injected loader callback');
              return result;
            };
            const node = loader as unknown as ComfyNode;
            const field = widget as unknown as NonNullable<ComfyNode['widgets']>[number];
            const commit = editHost.captureComfyWidgetTransaction(node);
            commit(() =>
              widgetHost.commitComfyWidgetEdit(node, field, value, widget.value, 'canvas'),
            );
          } catch (e) {
            reason = String(e);
          } finally {
            reset(widget, 'callback', descriptor);
            reset(loader, 'onWidgetChanged', prior);
            reset(owner, 'beforeChange', starts);
            reset(owner, 'afterChange', ends);
          }
          tracker().checkState();
          return {
            steps: tracker().undoQueue.length - depth,
            start,
            end: capture(),
            begins,
            finishes,
            receiver,
            calls,
            notifications,
            reason,
            value,
            root: owner === h.graph,
          };
        },
        selected: () => [...(h.canvas.selectedItems ?? [])].map((item) => String(item.id)),
        roundTrip: async () => {
          await h.loadGraphData(JSON.parse(JSON.stringify(h.graph.serialize())));
        },
      };
    });
    const read = () =>
      scene.evaluate(async (s) => ({ topology: s.topology(), prompt: await s.prompt() }));
    const control = await read();
    const ids = await scene.evaluate((s) => s.ids());
    const damaged = await scene.evaluate((s) => s.reloadDamaged());
    const reloaded = await read();
    const { addresses, rerouteId } = await scene.evaluate((s) => ({
      addresses: s.addresses,
      rerouteId: s.rerouteId,
    }));
    const renderer = (enabled: boolean) => setting(page, 'Comfy.VueNodes.Enabled', enabled);
    const faces = page.locator('.lg-node[data-node-id="' + addresses[0] + '"]');
    const edits = [];
    for (const vue of [false, true]) {
      await waitForWorkflowRestore(page);
      const masonry = page.getByRole('region', { name: 'Workflow masonry' });
      await expect(masonry).toBeHidden();
      await renderer(vue);
      await expect(page.locator('#graph-canvas')).toBeVisible();
      if (vue) await expect(faces.locator('.sugarcubes-cube-face')).toBeVisible();
      else await expect(faces).toHaveCount(0);
      const switched = await read();
      const edit = await scene.evaluate((s, fail) => s.edit(fail), !vue);
      const selected = await scene.evaluate((s) => s.selected());
      const edited = await read();
      if (edit.steps === 1)
        await scene.evaluate(async (s) => {
          await s.tracker().undo();
        });
      const undone = await read();
      edits.push({ vue, switched, edit, selected, edited, undone });
    }
    const before = await scene.evaluate((s) => s.saved());
    await scene.evaluate((s) => s.roundTrip());
    const after = await scene.evaluate((s) => s.saved());
    // Where the saved forms differ, by JSON path, so a changed form is named rather than hidden.
    const differences = (left: unknown, right: unknown, path = '$'): string[] => {
      if (JSON.stringify(left) === JSON.stringify(right)) return [];
      if (
        typeof left !== 'object' ||
        typeof right !== 'object' ||
        left === null ||
        right === null ||
        Array.isArray(left) !== Array.isArray(right)
      )
        return [
          `${path}: ${JSON.stringify(left)?.slice(0, 80)} -> ${JSON.stringify(right)?.slice(0, 80)}`,
        ];
      const keys = new Set([...Object.keys(left), ...Object.keys(right)]);
      return [...keys].flatMap((key) =>
        differences(
          (left as Record<string, unknown>)[key],
          (right as Record<string, unknown>)[key],
          `${path}.${key}`,
        ),
      );
    };
    const changedForms = differences(JSON.parse(before), JSON.parse(after));
    const roundTrip = await read();
    const outcome = {
      rerouted: await scene.evaluate((s) => s.rerouted),
      formed: control.topology.links.length,
      selection: edits.map((e) => e.selected[0] === addresses[0]),
      history: edits.map((e) => e.edit.steps),
      staleKept: damaged.staleKept,
      malformedKept: damaged.malformedKept,
    };
    await observeInstalledBehavior(
      info,
      { ids, addresses, rerouteId, damaged, control, reloaded, edits, roundTrip, changedForms },
      outcome,
    );
    expect(ids).toHaveLength(2);
    expect(outcome.rerouted).toBe(true);
    expect(control.topology.links).toHaveLength(2);
    const [north, south] = addresses;
    expect(control.topology.links.map((l) => (l as unknown[]).slice(1).map(String))).toEqual(
      expect.arrayContaining([
        [north, '0', rerouteId, '0', 'IMAGE'],
        [rerouteId, '0', south, '0', 'IMAGE'],
      ]),
    );
    const bad = [987654, 424242, 0, 424243, 0, 'IMAGE'];
    expect(damaged.injected.links).toContainEqual(bad);
    expect(JSON.stringify(damaged.injected)).toContain('stale-extra');
    expect(damaged.staleKept).toBe(false);
    const expected = {
      ...control,
      topology: {
        ...control.topology,
        links: damaged.malformedKept ? [...control.topology.links, bad] : control.topology.links,
      },
    };
    expect(reloaded).toEqual(expected);
    for (const entry of control.topology.roots) {
      expect(entry.metadata).toEqual({ owner: entry.id, future: { unchanged: true } });
      expect(typeof entry.value).toBe('string');
      expect(control.prompt[entry.id + ':' + entry.local]).toMatchObject({
        class_type: 'CheckpointLoaderSimple',
        inputs: { ckpt_name: entry.value },
      });
    }
    for (const { vue, switched, edit, selected, edited, undone } of edits) {
      expect(switched).toEqual(expected);
      expect(edit).toMatchObject({
        steps: 1,
        calls: 1,
        notifications: vue ? 1 : 0,
        receiver: true,
        begins: 1,
        finishes: 1,
        reason: vue ? '' : 'Error: Injected loader callback',
      });
      expect(selected).toEqual([north]);
      const target = structuredClone(expected);
      const addressed = target.topology.roots[0]!;
      expect(addressed.value).not.toBe(edit.value);
      addressed.value = edit.value;
      const loader = target.prompt[addressed.id + ':' + addressed.local] as {
        inputs: { ckpt_name: string };
      };
      loader.inputs.ckpt_name = edit.value;
      expect(edited).toEqual(target);
      expect(undone).toEqual(expected);
    }
    expect(roundTrip).toEqual(expected);
    expect(changedForms.filter((path) => !path.startsWith('$.id: '))).toEqual([]);
  },
);
