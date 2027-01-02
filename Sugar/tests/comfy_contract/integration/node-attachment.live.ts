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
/** Exercise SugarCubes membership against live root and nested Comfy nodes. */
import { test, expect } from '../support/LiveComfy.js';
import { observeInstalledBehavior } from '../support/InstalledObservation.js';
import { importIntoBlank, setting, waitForWorkflowRestore } from '../support/NativeWorkflow.js';
import { isRecord } from '../../../frontend/comfyui/ui/types/common.js';

test('reopening a Cube transfers its catalog identity to the replacement node and preserves its nested graph scope', async ({
  loaded: page,
}, info) => {
  await waitForWorkflowRestore(page);
  await importIntoBlank(page, 'use "Artificial-Sweetener/Base-Cubes/Compatibility.cube" as Swatch');
  const result = await page.evaluate(async () => {
    const { app } = await import('/scripts/app.js');
    const root = '/extensions/SugarCubes/comfyui/ui/';
    const {
      CubeNodeCatalog,
      readInstanceId,
    }: typeof import('../../../frontend/comfyui/ui/cube/node/CubeNodeCatalog.js') = await import(
      root + 'cube/node/CubeNodeCatalog.js'
    );
    const {
      isCubeNode,
    }: typeof import('../../../frontend/comfyui/ui/cube/node/ComfyCubeNodeFactory.js') =
      await import(root + 'cube/node/ComfyCubeNodeFactory.js');
    const { getGraphNodes }: typeof import('../../../frontend/comfyui/ui/graph/GraphQuery.js') =
      await import(root + 'graph/GraphQuery.js');
    const host = app as typeof app & {
      graphToPrompt(): Promise<{ workflow: unknown }>;
      loadGraphData(data: unknown): Promise<void>;
    };
    const findCube = () => {
      const found = getGraphNodes(host.graph).find(isCubeNode);
      if (!found) throw new Error('Imported Cube missing from the root graph');
      return found;
    };
    const original = findCube();
    const id = readInstanceId(original);
    const catalog = new CubeNodeCatalog();
    let notifications = 0;
    catalog.subscribe(() => {
      notifications++;
    });
    catalog.add(original);
    catalog.add(original);
    let duplicateError = '';
    try {
      catalog.add(
        new Proxy(original, {
          get(target, key) {
            return Reflect.get(target, key, target);
          },
        }),
      );
    } catch (error) {
      duplicateError = String(error).replace(id, '<instance>');
    }
    const before = catalog.get(id) === original && original.graph === host.graph;
    const workflow = (await host.graphToPrompt()).workflow;
    await host.loadGraphData(workflow);
    const replacement = findCube();
    catalog.add(replacement);
    const nested = getGraphNodes(replacement.subgraph);
    return {
      before,
      duplicateError,
      notifications,
      replaced: original !== replacement && catalog.get(id) === replacement,
      sameInstance: readInstanceId(replacement) === id,
      rootOwnsReplacement: replacement.graph === host.graph,
      oldRootReleased: !getGraphNodes(host.graph).includes(original),
      nestedNodesPresent: nested.length > 0,
      nestedAttached: nested.every(
        (node) => node.graph === replacement.subgraph && node.graph !== host.graph,
      ),
    };
  });
  await info.attach('measured-host-state', {
    body: JSON.stringify(result),
    contentType: 'application/json',
  });
  expect(result).toEqual({
    before: true,
    duplicateError: "Error: Cube node '<instance>' already exists.",
    notifications: 2,
    replaced: true,
    sameInstance: true,
    rootOwnsReplacement: true,
    oldRootReleased: true,
    nestedNodesPresent: true,
    nestedAttached: true,
  });
});

test('leaf and proximity endpoints retain their socket name, display label and ordinal fallbacks', async ({
  loaded: page,
}, info) => {
  await waitForWorkflowRestore(page);
  await importIntoBlank(page, 'use "Artificial-Sweetener/Base-Cubes/Invert.cube" as Inverter');
  const observations = await page.evaluate(async () => {
    const { app } = await import('/scripts/app.js');
    const base = '/extensions/SugarCubes/comfyui/ui/';
    const { getGraphNodes }: typeof import('../../../frontend/comfyui/ui/graph/GraphQuery.js') =
      await import(base + 'graph/GraphQuery.js');
    const {
      isCubeNode,
    }: typeof import('../../../frontend/comfyui/ui/cube/node/ComfyCubeNodeFactory.js') =
      await import(base + 'cube/node/ComfyCubeNodeFactory.js');
    const {
      NativeSubgraphBoundaryResolver,
    }: typeof import('../../../frontend/comfyui/ui/cube/graph/NativeSubgraphBoundaryResolver.js') =
      await import(base + 'cube/graph/NativeSubgraphBoundaryResolver.js');
    const {
      NativeCubeProximityEndpointSource,
    }: typeof import('../../../frontend/comfyui/ui/cube/connection/NativeCubeProximityEndpointSource.js') =
      await import(base + 'cube/connection/NativeCubeProximityEndpointSource.js');
    const cube = getGraphNodes(app.graph).find(isCubeNode);
    if (!cube) throw new Error('The imported Invert Cube is missing');
    const leaf = getGraphNodes(cube.subgraph).find((node) => node.type === 'ImageInvert');
    const input = leaf?.inputs?.[0];
    const output = cube.outputs?.[0];
    if (!leaf || !input || !output)
      throw new Error('Invert requires its ImageInvert input and a Cube output');
    const boundary = new NativeSubgraphBoundaryResolver(console);
    const proximity = new NativeCubeProximityEndpointSource(console, boundary);
    const rows = [];
    for (const [name, label] of [
      ['  image.Main  ', '  preview.Alternate  '],
      [' ', '  preview.Alternate  '],
      ['', ' '],
    ]) {
      Object.assign(input, { name, label });
      Object.assign(output, { name, label });
      const targets = boundary.resolveInputTargets(leaf, 0);
      const port = proximity
        .discover(app.graph)
        .outputs.find((item) => item.node === cube && item.slot === 0);
      rows.push({
        leaf: targets.map((target) => target.inputName),
        endpoint: port?.slotName,
        alias: port?.alias,
      });
    }
    return rows;
  });
  await info.attach('measured-host-state', {
    body: JSON.stringify(observations),
    contentType: 'application/json',
  });
  expect(observations).toEqual([
    { leaf: ['image.Main'], endpoint: 'image.Main', alias: 'main' },
    { leaf: ['preview.Alternate'], endpoint: 'preview.Alternate', alias: 'alternate' },
    { leaf: ['input.0'], endpoint: 'output.0', alias: '0' },
  ]);
});

test('Cube wiring preserves native socket types through boundary, proximity and link projection', async ({
  loaded: page,
  request,
}, info) => {
  await waitForWorkflowRestore(page);
  await importIntoBlank(page, 'use "Artificial-Sweetener/Base-Cubes/Invert.cube" as Inverter');
  const response = await request.get('/api/object_info/ImageInvert');
  await expect(response).toBeOK();
  const definitions: unknown = await response.json();
  const invert = isRecord(definitions) ? definitions.ImageInvert : undefined;
  const inputs = isRecord(invert) ? invert.input : undefined;
  const required = isRecord(inputs) ? inputs.required : undefined;
  const declaredInput = isRecord(required) ? required.image : undefined;
  if (!Array.isArray(declaredInput)) throw new Error('ImageInvert must declare its image input');
  const matchType = declaredInput[0] === 'COMFY_MATCHTYPE_V3';
  const expectedBoundary = matchType ? 'IMAGE,MASK' : 'IMAGE';
  const observed = await page.evaluate(async () => {
    const { app } = await import('/scripts/app.js');
    const base = '/extensions/SugarCubes/comfyui/ui/';
    const {
      getGraphNodes,
      collectGraphLinks,
    }: typeof import('../../../frontend/comfyui/ui/graph/GraphQuery.js') = await import(
      base + 'graph/GraphQuery.js'
    );
    const {
      isCubeNode,
    }: typeof import('../../../frontend/comfyui/ui/cube/node/ComfyCubeNodeFactory.js') =
      await import(base + 'cube/node/ComfyCubeNodeFactory.js');
    const {
      resolveCubeInputBoundaryType,
    }: typeof import('../../../frontend/comfyui/ui/cube/CubeBoundaryTypeResolver.js') =
      await import(base + 'cube/CubeBoundaryTypeResolver.js');
    const {
      NativeSubgraphBoundaryResolver,
    }: typeof import('../../../frontend/comfyui/ui/cube/graph/NativeSubgraphBoundaryResolver.js') =
      await import(base + 'cube/graph/NativeSubgraphBoundaryResolver.js');
    const {
      NativeCubeProximityEndpointSource,
    }: typeof import('../../../frontend/comfyui/ui/cube/connection/NativeCubeProximityEndpointSource.js') =
      await import(base + 'cube/connection/NativeCubeProximityEndpointSource.js');
    const {
      cubeFaceResourcePassThrough,
    }: typeof import('../../../frontend/comfyui/ui/surface/CubeFaceNodeSemantics.js') =
      await import(base + 'surface/CubeFaceNodeSemantics.js');
    const cube = getGraphNodes(app.graph).find(isCubeNode);
    const leaf = cube && getGraphNodes(cube.subgraph).find((node) => node.type === 'ImageInvert');
    const input = leaf?.inputs?.[0];
    const output = cube?.outputs?.[0];
    if (!cube || !input || !output)
      throw new Error('Invert must expose its ImageInvert input and Cube output');
    const source = new NativeCubeProximityEndpointSource(
      console,
      new NativeSubgraphBoundaryResolver(console),
    );
    const readEndpoint = () =>
      source.discover(app.graph).outputs.find((item) => item.node === cube && item.slot === 0)
        ?.type;
    const choices = ['left', 'right'];
    const originalEndpoint = readEndpoint();
    const descriptor = Object.getOwnPropertyDescriptor(output, 'type');
    let keptChoices;
    try {
      Object.defineProperty(output, 'type', { configurable: true, get: () => choices });
      keptChoices = readEndpoint() === choices;
    } finally {
      if (descriptor) Object.defineProperty(output, 'type', descriptor);
      else delete output.type;
    }
    let resourceReads = 0;
    const signals = cubeFaceResourcePassThrough({
      inputs: [
        {
          get type() {
            return ++resourceReads === 1 ? 'first' : ' model ';
          },
        },
        input,
      ],
      outputs: [{ type: 'MODEL' }, { type: 'IMAGE' }],
    });
    let linkReads = 0;
    const links = collectGraphLinks({
      nodes: [
        {
          id: 1,
          outputs: [
            {
              links: [7],
              get type() {
                return ['', 'declared', choices][linkReads++];
              },
            },
            { links: [8] },
          ],
        },
        {
          id: 2,
          inputs: [
            { link: 7, type: 'MASK' },
            { link: 8, type: 'IMAGE' },
          ],
        },
      ],
    });
    return {
      boundary: resolveCubeInputBoundaryType([input]),
      originalEndpoint,
      keptChoices,
      restoredEndpoint: readEndpoint(),
      trimmed: resolveCubeInputBoundaryType([{ type: ' image ' }, { type: 'image' }]),
      mixed: resolveCubeInputBoundaryType([{ type: 'IMAGE' }, { type: 'image' }]),
      choices: resolveCubeInputBoundaryType([{ type: choices }]),
      missing: resolveCubeInputBoundaryType([{}]),
      signals: [...signals],
      resourceReads,
      linkReads,
      retainedOutput: links.find((wire) => wire.id === 7)?.type === choices,
      targetFallback: links.find((wire) => wire.id === 8)?.type,
    };
  });
  const { boundary, ...projections } = observed;
  await observeInstalledBehavior(
    info,
    { ...observed, declaredInput },
    { ...projections, preservedInput: boundary === expectedBoundary },
  );
  if (matchType) {
    expect(declaredInput[1]).toMatchObject({ template: { allowed_types: expectedBoundary } });
  } else {
    expect(declaredInput[0]).toBe('IMAGE');
  }
  expect(observed).toEqual({
    boundary: expectedBoundary,
    originalEndpoint: 'IMAGE',
    keptChoices: true,
    restoredEndpoint: 'IMAGE',
    trimmed: 'image',
    mixed: '*',
    choices: '*',
    missing: '*',
    signals: ['MODEL'],
    resourceReads: 2,
    linkReads: 3,
    retainedOutput: true,
    targetFallback: 'IMAGE',
  });
});

test('Flavor and host lookups keep the workflow root while the native canvas edits a nested Cube', async ({
  loaded: page,
}, info) => {
  await waitForWorkflowRestore(page);
  await importIntoBlank(page, 'use "Artificial-Sweetener/Base-Cubes/Compatibility.cube" as Swatch');
  const scopes = await page.evaluate(async () => {
    const { app } = await import('/scripts/app.js');
    const base = '/extensions/SugarCubes/comfyui/ui/';
    const { ComfyAdapter }: typeof import('../../../frontend/comfyui/ui/core/ComfyAdapter.js') =
      await import(base + 'core/ComfyAdapter.js');
    const {
      FlavorGraphProjection,
    }: typeof import('../../../frontend/comfyui/ui/flavors/FlavorGraphProjection.js') =
      await import(base + 'flavors/FlavorGraphProjection.js');
    const { getGraphNodes }: typeof import('../../../frontend/comfyui/ui/graph/GraphQuery.js') =
      await import(base + 'graph/GraphQuery.js');
    const {
      isCubeNode,
    }: typeof import('../../../frontend/comfyui/ui/cube/node/ComfyCubeNodeFactory.js') =
      await import(base + 'cube/node/ComfyCubeNodeFactory.js');
    const root = app.graph;
    const cube = getGraphNodes(root).find(isCubeNode);
    if (!cube || !root) throw new Error('The workflow must contain the imported Swatch Cube.');
    const host =
      app as unknown as import('../../../frontend/comfyui/ui/types/graph.js').ComfyApplication;
    const canvas = host.canvas as {
      graph: object;
      openSubgraph(graph: object, node: object): void | Promise<void>;
      setGraph(graph: object): void | Promise<void>;
    };
    const adapter = new ComfyAdapter({ app: host });
    const flavors = new FlavorGraphProjection(adapter);
    const {
      activeComfyGraph,
    }: typeof import('../../../frontend/comfyui/ui/graph/ComfyActiveGraph.js') = await import(
      base + 'graph/ComfyActiveGraph.js'
    );
    const {
      optionalComfyGraphSnapshot,
    }: typeof import('../../../frontend/comfyui/ui/graph/ComfyGraphSerialization.js') =
      await import(base + 'graph/ComfyGraphSerialization.js');
    const read = () => {
      const saved = optionalComfyGraphSnapshot(adapter.getGraph()) as {
        nodes: Array<{ id: unknown }>;
      };
      return {
        displayedOwner: activeComfyGraph(host) === canvas.graph,
        savedRoot: saved.nodes.some((node) => String(node.id) === String(cube.id)),
        displaysRoot: canvas.graph === root,
        displaysCube: canvas.graph === cube.subgraph,
        adapterRoot: adapter.getGraph() === root,
        flavorRoot: flavors.getGraph() === root,
      };
    };
    const before = read();
    let inside;
    try {
      await canvas.openSubgraph(cube.subgraph, cube);
      inside = read();
    } finally {
      await canvas.setGraph(root);
    }
    return { before, inside, after: read() };
  });
  await info.attach('measured-host-state', {
    body: JSON.stringify(scopes),
    contentType: 'application/json',
  });
  const root = {
    displayedOwner: true,
    savedRoot: true,
    displaysRoot: true,
    displaysCube: false,
    adapterRoot: true,
    flavorRoot: true,
  };
  expect(scopes).toEqual({
    before: root,
    inside: { ...root, displaysRoot: false, displaysCube: true },
    after: root,
  });
});

test(
  'LiteGraph forwards drops to the hit Cube card and releases only its own callbacks',
  { tag: '@browser' },
  async ({ loaded: page }, info) => {
    await waitForWorkflowRestore(page);
    await setting(page, 'Comfy.VueNodes.Enabled', false);
    await importIntoBlank(page, 'use "Artificial-Sweetener/Base-Cubes/Invert.cube" as Inverter');
    // Comfy's canvas finds the node under a drop with the box it computes when it draws a frame.
    await expect
      .poll(() =>
        page.evaluate(async () => {
          const { app } = await import('/scripts/app.js');
          const host = app as unknown as {
            graph: { _nodes: { subgraph?: unknown; pos: number[] }[] };
            canvas: { graph: { getNodeOnPos(x: number, y: number): unknown } };
          };
          const cube = host.graph._nodes.find((node) => node.subgraph);
          return (
            !!cube && host.canvas.graph.getNodeOnPos(cube.pos[0]! + 20, cube.pos[1]! + 20) === cube
          );
        }),
      )
      .toBe(true);
    const measured = await page.evaluate(async () => {
      const { app } = await import('/scripts/app.js');
      const base = '/extensions/SugarCubes/comfyui/ui/';
      const { getGraphNodes }: typeof import('../../../frontend/comfyui/ui/graph/GraphQuery.js') =
        await import(base + 'graph/GraphQuery.js');
      const {
        isCubeNode,
      }: typeof import('../../../frontend/comfyui/ui/cube/node/ComfyCubeNodeFactory.js') =
        await import(base + 'cube/node/ComfyCubeNodeFactory.js');
      const {
        ComfyLiteGraphCubeDropTargetBridge,
      }: typeof import('../../../frontend/comfyui/ui/surface/ComfyLiteGraphCubeDropTargetBridge.js') =
        await import(base + 'surface/ComfyLiteGraphCubeDropTargetBridge.js');
      const cube = getGraphNodes(app.graph).find(isCubeNode);
      const card = cube && getGraphNodes(cube.subgraph).find((node) => node.type === 'ImageInvert');
      if (!cube || !card)
        throw new Error('The Invert Cube and its internal ImageInvert card are required');
      const restore: (() => void)[] = [];
      for (const node of [cube, card]) {
        for (const key of ['onDragOver', 'onDragDrop'] as const) {
          const descriptor = Object.getOwnPropertyDescriptor(node, key);
          restore.push(() => {
            if (descriptor) Object.defineProperty(node, key, descriptor);
            else Reflect.deleteProperty(node, key);
          });
        }
      }
      const bridge = new ComfyLiteGraphCubeDropTargetBridge();
      try {
        const inside = Object.assign(new DragEvent('drop'), { canvasX: 125, canvasY: 125 });
        const outside = Object.assign(new DragEvent('drop'), { canvasX: 20, canvasY: 20 });
        const received: string[] = [];
        const accepted = Promise.resolve(true);
        const native: { recipient: string; type: string; coordinates: boolean }[] = [];
        const capture = (recipient: string, event: DragEvent): void => {
          if (event === inside || event === outside) return;
          native.push({
            recipient,
            type: event.type,
            coordinates:
              Number.isFinite(Reflect.get(event, 'canvasX')) &&
              Number.isFinite(Reflect.get(event, 'canvasY')),
          });
        };
        card.onDragOver = function (event) {
          capture('card', event);
          if (this === card && event === inside) received.push('card over');
          return true;
        };
        card.onDragDrop = function (event) {
          capture('card', event);
          if (this === card && event === inside) received.push('card drop');
          return accepted;
        };
        const rootOver = (cube.onDragOver = function (event) {
          capture('root', event);
          if (this === cube && event === outside) received.push('root over');
          return false;
        });
        cube.onDragDrop = function (event) {
          capture('root', event);
          if (this === cube && event === outside) received.push('root drop');
          return false;
        };
        const item = {
          node: cube,
          cards: [{ node: card, rect: { x: 100, y: 100, width: 100, height: 100 } }],
        };
        bridge.sync([item]);
        const installed = cube.onDragDrop;
        bridge.sync([item]);
        const stable = cube.onDragDrop === installed;
        const accepts = cube.onDragOver(inside);
        const result = cube.onDragDrop(inside);
        const outsideOver = cube.onDragOver(outside);
        const outsideDrop = await cube.onDragDrop(outside);
        const host = app as unknown as {
          canvasEl: HTMLCanvasElement;
          canvas: { ds: { convertOffsetToCanvas(point: number[]): number[] } };
        };
        const x = Number(cube.pos?.[0]);
        const y = Number(cube.pos?.[1]);
        bridge.sync([
          { node: cube, cards: [{ node: card, rect: { x, y, width: 40, height: 40 } }] },
        ]);
        const [left, top] = host.canvas.ds.convertOffsetToCanvas([x + 20, y + 20]);
        const bounds = host.canvasEl.getBoundingClientRect();
        const init = {
          clientX: bounds.left + Number(left),
          clientY: bounds.top + Number(top),
          bubbles: true,
          cancelable: true,
          dataTransfer: new DataTransfer(),
        };
        host.canvasEl.dispatchEvent(new DragEvent('dragover', init));
        host.canvasEl.dispatchEvent(new DragEvent('drop', init));
        const replacement = () => true;
        cube.onDragDrop = replacement;
        bridge.dispose();
        return {
          received,
          native,
          stable,
          accepts,
          samePromise: result === accepted,
          accepted: await result,
          outsideOver,
          outsideDrop,
          restored: cube.onDragOver === rootOver,
          replacementKept: cube.onDragDrop === replacement,
        };
      } finally {
        bridge.dispose();
        for (const reset of restore) reset();
      }
    });
    await info.attach('measured-host-state', {
      body: JSON.stringify(measured),
      contentType: 'application/json',
    });
    expect(measured).toEqual({
      native: [
        { recipient: 'card', type: 'dragover', coordinates: true },
        { recipient: 'card', type: 'drop', coordinates: true },
      ],
      received: ['card over', 'card drop', 'root over', 'root drop'],
      stable: true,
      accepts: true,
      samePromise: true,
      accepted: true,
      outsideOver: false,
      outsideDrop: false,
      restored: true,
      replacementKept: true,
    });
  },
);
