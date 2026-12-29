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
/** Exercise native component acquisition and the desktop's web-facing presentation contract. */
import { createHash } from 'node:crypto';
import {
  command,
  importIntoBlank,
  loadWorkflow,
  setting,
  waitForWorkflowRestore,
} from '../support/NativeWorkflow.js';
import { readFile, writeFile } from 'node:fs/promises';
import { OPERATION_HANG_GUARD_MS } from '../../frontend_core/support/HangGuard.js';
import { test, expect, expectAppearance } from '../support/LiveComfy.js';
import { expectSugarLoaded } from '../support/BrowserStartup.js';
import { observeInstalledBehavior } from '../support/InstalledObservation.js';
import { traceRendererDiscovery } from '../support/RendererDiscovery.js';
import type { ComfyNativeNodeAssets } from '../../../frontend/comfyui/ui/surface/ComfyNativeNodeAssets.js';

test('installed Vue functions mount, update and remove a working control', async ({
  loaded: page,
}) => {
  const outcome = await page.evaluate(async () => {
    const path = '/extensions/SugarCubes/comfyui/ui/surface/ComfyRuntimeModuleLoader.js';
    const {
      loadComfyVueRenderRuntime,
    }: typeof import('../../../frontend/comfyui/ui/surface/ComfyRuntimeModuleLoader.js') =
      await import(path);
    const runtime = await loadComfyVueRenderRuntime(document);
    const target = document.createElement('div');
    let clicks = 0;
    const render = (label: string) =>
      runtime.render(
        runtime.h('button', {
          'aria-label': label,
          onClick: () => clicks++,
        }),
        target,
      );
    let state;
    try {
      render('Before');
      const button = target.querySelector('button');
      const before = button?.getAttribute('aria-label');
      button?.click();
      render('After');
      const updated = target.querySelector('button');
      updated?.click();
      const after = updated?.getAttribute('aria-label');
      state = { before, after, sameElement: button === updated, clicks };
    } finally {
      runtime.render(null, target);
    }
    return { ...state, remainingElements: target.childElementCount };
  });
  await observeInstalledBehavior(test.info(), outcome, outcome);
  expect(outcome).toEqual({
    before: 'Before',
    after: 'After',
    sameElement: true,
    clicks: 2,
    remainingElements: 0,
  });
});

test('projected cards can acquire the real native component and its matching Vue runtime', async ({
  loaded: page,
}) => {
  const capabilities = await page.evaluate(async () => {
    const adapter = '/extensions/SugarCubes/comfyui/ui/surface/ComfyNativeNodeAssets.js';
    const {
      comfyNativeNodeAssets,
    }: { comfyNativeNodeAssets(document: Document): ComfyNativeNodeAssets } = await import(adapter);
    const assets = comfyNativeNodeAssets(document);
    assets.retain();
    const componentFlight = assets.component();
    const runtimeFlight = assets.runtime();
    const shared = Array.from({ length: 50 }, () => comfyNativeNodeAssets(document)).every(
      (other) =>
        other === assets &&
        other.component() === componentFlight &&
        other.runtime() === runtimeFlight,
    );
    const [component, runtime] = await Promise.allSettled([componentFlight, runtimeFlight]);
    assets.release();
    const describeFailure = (reason: unknown): string =>
      (reason instanceof Error ? reason.name + ': ' + reason.message : String(reason)).replaceAll(
        location.origin,
        '',
      );
    const entry = [
      ...document.querySelectorAll<HTMLScriptElement>('script[type="module"][src]'),
    ].map((script) => new URL(script.src).pathname);
    const fetchedModules = [
      ...new Set(
        performance
          .getEntriesByType('resource')
          .filter((resource) => (resource as PerformanceResourceTiming).initiatorType === 'fetch')
          .map((resource) => new URL(resource.name, location.href))
          .filter((url) => url.origin === location.origin && url.pathname.endsWith('.js'))
          .map((url) => url.pathname),
      ),
    ];
    return {
      component:
        component.status === 'fulfilled'
          ? (component.value.__name ?? component.value.name)
          : describeFailure(component.reason),
      runtime:
        runtime.status === 'fulfilled'
          ? {
              render: typeof runtime.value.render,
              extract: typeof runtime.value.extractVueNodeData,
              layout: typeof runtime.value.requestSlotLayoutSync,
            }
          : describeFailure(runtime.reason),
      diagnostics: { entry, fetchedModules, shared },
    };
  });
  expect(capabilities.diagnostics.shared).toBe(true);
  let diagnostics: unknown = capabilities;
  if (
    capabilities.component !== 'LGraphNode' ||
    typeof capabilities.runtime !== 'object' ||
    Object.values(capabilities.runtime).some((kind) => kind !== 'function')
  ) {
    const evidence = test.info().outputPath('native-module-discovery.json');
    const replay = await traceRendererDiscovery(page).catch((error: unknown) => ({
      outcome: 'Diagnostic replay unavailable: ' + String(error),
      modules: [],
      locations: {},
      componentExports: {},
    }));
    await writeFile(evidence, JSON.stringify({ ...capabilities.diagnostics, replay }, null, 2));
    await test
      .info()
      .attach('native-module-discovery', { path: evidence, contentType: 'application/json' });
    diagnostics = {
      ...capabilities,
      discoveryOutcome: replay.outcome,
      inspectedModules: replay.modules.length,
      nativeSourceLocations: replay.locations,
    };
  }
  await observeInstalledBehavior(test.info(), diagnostics, {
    component: capabilities.component,
    runtime: capabilities.runtime,
  });
  expect
    .soft(capabilities.component, 'Projected card component from the installed GraphView')
    .toBe('LGraphNode');
  expect(capabilities.runtime, 'Installed Vue renderer, node extraction and layout').toEqual({
    render: 'function',
    extract: 'function',
    layout: 'function',
  });
});

test(
  'native cards still arrive when ComfyUI answers slowly and one of their files is dropped',
  { tag: '@browser' },
  async ({ loaded: page }) => {
    const address = page.url();
    // Reads this page still has under way end with it, before any of the next page's is counted.
    await page.goto('about:blank');
    const asked: string[] = [];
    let dropped = '';
    // The page's own module loading is left alone: only the reads SugarCubes makes are fetches.
    await page.route('**/assets/*.js', async (route) => {
      if (route.request().resourceType() !== 'fetch') return route.continue();
      const file = new URL(route.request().url()).pathname;
      asked.push(file);
      if (asked.length === 2) {
        dropped = file;
        return route.abort('connectionreset');
      }
      await new Promise((resolve) => setTimeout(resolve, 900));
      return route.continue().catch(() => undefined);
    });
    await page.goto(address, { waitUntil: 'domcontentloaded' });
    await expectSugarLoaded(page);
    const delivered = await page.evaluate(async () => {
      const path = '/extensions/SugarCubes/comfyui/ui/surface/ComfyNativeNodeAssets.js';
      const {
        comfyNativeNodeAssets,
      }: typeof import('../../../frontend/comfyui/ui/surface/ComfyNativeNodeAssets.js') =
        await import(path);
      const assets = comfyNativeNodeAssets(document);
      assets.retain();
      const [component, runtime] = await Promise.allSettled([assets.component(), assets.runtime()]);
      assets.release();
      return {
        component:
          component.status === 'fulfilled' ? component.value.__name : String(component.reason),
        runtime: runtime.status === 'fulfilled' ? 'delivered' : String(runtime.reason),
      };
    });
    await page.unroute('**/assets/*.js');
    const outcome = {
      ...delivered,
      askedTwice: [...new Set(asked.filter((file, at) => asked.indexOf(file) !== at))].map(
        (file) => (file === dropped ? 'the dropped file' : file),
      ),
    };
    await observeInstalledBehavior(test.info(), { asked, dropped, delivered }, outcome);
    expect(outcome).toEqual({
      component: 'LGraphNode',
      runtime: 'delivered',
      askedTwice: ['the dropped file'],
    });
  },
);

for (const [view, places] of [
  ['on Cubes', '.lg-node[data-node-id="ID"] .sugarcubes-cube-face .lg-node'],
  ['on the wall', '[data-masonry-card^="cube:ID:"] .lg-node'],
] as const)
  test(`cards ${view} stay mounted when ComfyUI loses its connection and returns`, async ({
    loaded: page,
  }) => {
    await waitForWorkflowRestore(page);
    await setting(page, 'Comfy.VueNodes.Enabled', true);
    const cube = 'use "Artificial-Sweetener/Base-Cubes/Compatibility.cube" as ';
    await importIntoBlank(page, ['West', 'East', 'Spare'].map((name) => cube + name).join('\n'));
    await expect(page.locator('.sugarcubes-cube-face__node-card .lg-node')).not.toHaveCount(0);
    if (view === 'on the wall') {
      await command(page, 'SugarCubes.ToggleMasonry');
      await expect(page.locator('.sugarcubes-workflow-masonry .lg-node')).not.toHaveCount(0);
    }
    const shown = await page.evaluateHandle(async (places) => {
      const { app } = await import('/scripts/app.js');
      const graph = app.graph as
        | import('../../../frontend/comfyui/ui/types/graph.js').ComfyGraph
        | undefined;
      const cubes = [...(graph?.nodes ?? [])].filter((node) => node.subgraph);
      const spare = cubes.pop();
      if (!graph?.remove || !spare) throw new Error('The imported Cubes are unavailable.');
      const cards = cubes.flatMap((node) => [
        ...document.querySelectorAll<HTMLElement>(places.replace('ID', String(node.id))),
      ]);
      return {
        mounted: () => cards.filter((card) => card.isConnected).length,
        removeSpare: () => graph.remove?.(spare),
      };
    }, places);
    const before = await shown.evaluate((cards) => cards.mounted());
    await page.evaluate(async () => {
      const { api } = await import('/scripts/api.js');
      const client = api as unknown as EventTarget & { socket: WebSocket };
      const returned = new Promise((resolve) =>
        client.addEventListener('reconnected', resolve, { once: true }),
      );
      client.socket.close();
      await returned;
    });
    // An ordinary edit makes every owner of cards reconcile what it shows.
    await shown.evaluate((cards) => cards.removeSpare());
    await page.evaluate(
      () => new Promise((resolve) => requestAnimationFrame(() => requestAnimationFrame(resolve))),
    );
    const after = await shown.evaluate((cards) => cards.mounted());
    const outcome = { shown: before > 0, lost: before - after };
    await observeInstalledBehavior(test.info(), { view, before, after }, outcome);
    expect(outcome).toEqual({ shown: true, lost: 0 });
  });

test('the installed widget registry supplies numeric, select, text and toggle controls in load order', async ({
  loaded: page,
}) => {
  const actual = await page.evaluate(async () => {
    const path = '/extensions/SugarCubes/comfyui/ui/surface/ComfyNativeWidgetRuntime.js';
    const {
      loadComfyNativeWidgetRuntime,
    }: typeof import('../../../frontend/comfyui/ui/surface/ComfyNativeWidgetRuntime.js') =
      await import(path);
    const [runtime, peer] = await Promise.all([
      loadComfyNativeWidgetRuntime(document),
      loadComfyNativeWidgetRuntime(document),
    ]);
    return {
      shared: peer === runtime,
      vue: [typeof runtime.h, typeof runtime.render],
      controls: [...runtime.components].map(([key, component]) => ({
        key,
        matches: component.__name === key || component.name === key,
      })),
    };
  });
  await observeInstalledBehavior(test.info(), actual, actual);
  expect(actual).toEqual({
    shared: true,
    vue: ['function', 'function'],
    controls: ['WidgetInputNumber', 'WidgetSelect', 'WidgetInputText', 'WidgetToggleSwitch'].map(
      (key) => ({ key, matches: true }),
    ),
  });
});

test(
  'desktop frame reserves caption geometry and follows light and dark material colors',
  { tag: '@browser' },
  async ({ loaded: page }) => {
    const themes = [];
    for (const darkTheme of [true, false]) {
      await page.evaluate(
        (darkTheme) =>
          window.SugarCubes.configureDesktopFrame({
            schemaVersion: 1,
            captionWidth: 138,
            titlebarHeight: 34,
            darkTheme,
          }),
        darkTheme,
      );
      await expect
        .poll(() => page.evaluate(() => window.SugarCubes.readDesktopFrame()))
        .toMatchObject({
          darkTheme,
          mounted: true,
          captionWidth: 138,
          titlebarHeight: 34,
        });
      await expect(page.locator('[data-sc-desktop-frame-host]')).toHaveCSS(
        '--sc-native-caption-width',
        '138px',
      );
      await expect(page.locator('html')).toHaveCSS(
        '--sc-desktop-body-wash',
        darkTheme ? 'rgba(32, 32, 32, 0.5882)' : 'rgba(251, 251, 251, 0.7373)',
      );
      themes.push(
        await page.evaluate(() => ({
          frame: window.SugarCubes.readDesktopFrame(),
          wash: getComputedStyle(document.documentElement)
            .getPropertyValue('--sc-desktop-body-wash')
            .trim(),
          caption: getComputedStyle(document.querySelector('[data-sc-desktop-frame-host]')!)
            .getPropertyValue('--sc-native-caption-width')
            .trim(),
        })),
      );
    }
    await test.info().attach('measured-host-state', {
      contentType: 'application/json',
      body: JSON.stringify({ themes }),
    });
  },
);

test('the model picker commits a catalog checkpoint on the mounted native card and rejects an unknown filename', async ({
  loaded: page,
}) => {
  await setting(page, 'Comfy.VueNodes.Enabled', true);
  await loadWorkflow(page);
  const id = await page.evaluate(async () => {
    const { app } = await import('/scripts/app.js');
    const node = window.LiteGraph?.createNode('CheckpointLoaderSimple');
    const graph = app.graph as
      | import('../../../frontend/comfyui/ui/types/graph.js').ComfyGraph
      | undefined;
    if (!node || !graph?.add)
      throw new Error('The native checkpoint loader or current graph is unavailable.');
    node.pos = [100, 100];
    graph.add(node);
    return String(node.id);
  });
  const card = page.locator('.lg-node[data-node-id="' + id + '"]');
  await expect(card).toBeVisible();
  const observed = await card.evaluate(async (element, id) => {
    if (!(element instanceof HTMLElement)) throw new Error('The native card has no HTML element.');
    const root = '/extensions/SugarCubes/comfyui/ui/model_library/';
    const {
      readComfyModelFields,
    }: typeof import('../../../frontend/comfyui/ui/model_library/ComfyModelFieldAdapter.js') =
      await import(root + 'ComfyModelFieldAdapter.js');
    const {
      decodeModelCatalog,
    }: typeof import('../../../frontend/comfyui/ui/model_library/ModelCatalog.js') = await import(
      root + 'ModelCatalog.js'
    );
    const response = await fetch('/api/sugarcubes/v1/models?kind=checkpoints');
    if (!response.ok) throw new Error('The checkpoint catalog returned ' + response.status);
    const catalog = decodeModelCatalog(await response.json());
    const bindings = readComfyModelFields(element, catalog).filter(
      (field) => field.inputName === 'ckpt_name',
    );
    if (bindings.length !== 1 || !bindings[0])
      throw new Error('Expected one native ckpt_name binding, received ' + bindings.length);
    const field = bindings[0];
    const { app } = await import('/scripts/app.js');
    const graph = app.graph as {
      getNodeById(id: number): { widgets?: { name: string; value: unknown }[] };
      serialize(): { nodes: { id: number; widgets_values?: unknown[] }[] };
    };
    const read = () =>
      graph.getNodeById(Number(id)).widgets?.find((widget) => widget.name === 'ckpt_name')?.value;
    const names = [
      'compatibility-catalog-only.safetensors',
      'compatibility-sd3.safetensors',
    ] as const;
    const initial = read();
    const [unknownModel, sd3] = names;
    const target = initial === sd3 ? unknownModel : sd3;
    const labels = names.map((name) => field.optionLabel?.(name));
    const listed = names.map((name) => field.options.includes(name));
    const afterRender = () =>
      new Promise<void>((resolve) => requestAnimationFrame(() => resolve()));
    const notifications: string[] = [];
    const stop = field.subscribe(() => notifications.push(field.readValue()));
    try {
      field.writeValue(target);
      await afterRender();
    } finally {
      stop();
    }
    const committed = read() === target;
    const notifiedSelection = notifications.includes(target);
    const countAtDisposal = notifications.length;
    const other = target === sd3 ? unknownModel : sd3;
    field.writeValue(other);
    await afterRender();
    const editedAfterDisposal = read() === other;
    field.writeValue(target);
    await afterRender();
    field.writeValue('not-in-the-checkpoint-catalog.safetensors');
    await afterRender();
    return {
      listed,
      labels,
      committed,
      notifiedSelection,
      editedAfterDisposal,
      quietAfterDisposal: notifications.length === countAtDisposal,
      retained: read() === target,
      saved: graph
        .serialize()
        .nodes.find((node) => String(node.id) === id)
        ?.widgets_values?.includes(target),
    };
  }, id);
  await test.info().attach('measured-host-state', {
    body: JSON.stringify(observed),
    contentType: 'application/json',
  });
  expect(observed).toEqual({
    listed: [true, true],
    labels: ['compatibility-catalog-only.safetensors', 'compatibility-sd3.safetensors'],
    committed: true,
    notifiedSelection: true,
    editedAfterDisposal: true,
    quietAfterDisposal: true,
    retained: true,
    saved: true,
  });
  const modelPicker = card.locator('.sc-model-mount');
  const preference = 'SugarCubes.Models.EnhancedPicker';
  const savedName = () =>
    card.evaluate(async (_element, id) => {
      const { app } = await import('/scripts/app.js');
      const graph = app.graph as {
        serialize(): { nodes: { id: number; widgets_values?: unknown[] }[] };
      };
      return graph.serialize().nodes.find((node) => String(node.id) === id)?.widgets_values?.[0];
    }, id);
  const selected = await savedName();
  await expect(modelPicker, 'The enabled picker enhances the checkpoint field once').toHaveCount(1);
  try {
    await setting(page, preference, false);
    await expect(modelPicker, 'Disabling the picker releases its native field').toHaveCount(0);
    expect(await savedName(), 'Releasing the picker preserves the saved checkpoint').toEqual(
      selected,
    );
  } finally {
    await setting(page, preference, true);
  }
  await expect(modelPicker, 'Re-enabling the picker reacquires the same field once').toHaveCount(1);
  expect(await savedName(), 'Reacquiring the picker preserves the saved checkpoint').toEqual(
    selected,
  );
});

test(
  'Cube picker opens the real catalog and cancels without editing the graph',
  { tag: '@browser' },
  async ({ loaded: page }) => {
    const graph = () =>
      page.evaluate(async () => {
        const { app } = await import('/scripts/app.js');
        const host = app as typeof app & {
          graphToPrompt(): Promise<{
            output: unknown;
            workflow: {
              nodes: { id: unknown; type: unknown; widgets_values?: unknown; pos: unknown }[];
              links: unknown;
            };
          }>;
        };
        const { output, workflow } = await host.graphToPrompt();
        return {
          output,
          nodes: workflow.nodes.map(({ id, type, widgets_values, pos }) => ({
            id,
            type,
            widgets_values,
            pos,
          })),
          links: workflow.links,
        };
      });
    const previous = await graph();
    await page.evaluate(() => {
      void window.SugarCubes.openLibrary();
    });
    const dialog = page.locator('.sc-cube-stack-cart-dialog');
    await expect(dialog).toBeVisible();
    await expect(dialog.getByRole('button', { name: 'Apply' })).toBeDisabled();
    await expect(dialog.getByRole('button', { name: 'Refresh' })).toBeVisible();
    const search = dialog.getByRole('searchbox', { name: 'Search cubes' });
    await search.click();
    await expect(search).toBeFocused();
    await expectAppearance(dialog, 'cube-stack-picker');
    await dialog.getByRole('button', { name: 'Cancel' }).click();
    await expect(dialog).toBeHidden();
    expect(await graph()).toEqual(previous);
    const opened = command(page, 'SugarCubes.CubeStackCart');
    await expect(dialog, 'The registered Cube stack command opens the same catalog').toBeVisible();
    await dialog.getByRole('button', { name: 'Cancel' }).click();
    await opened;
    await expect(dialog).toBeHidden();
    expect(await graph(), 'Closing the command-opened cart leaves the graph intact').toEqual(
      previous,
    );
  },
);

test('the native picker creates a detached Invert Cube and still delegates ordinary node creation', async ({
  loaded: page,
}) => {
  await waitForWorkflowRestore(page);
  const cubeId = 'Artificial-Sweetener/Base-Cubes/Invert.cube';
  const type = 'SugarCubes.Cube.' + createHash('sha256').update(cubeId).digest('hex');
  const state = await page.evaluate(async (pickerType) => {
    const { app } = await import('/scripts/app.js');
    interface GraphNode {
      type: string;
      title: string;
      pos: ArrayLike<number>;
      properties: { sugarcubes_kind?: string; sugarcubes_cube?: { cube_id?: string } };
      inputs: { type: string }[];
      outputs: { type: string }[];
      isSubgraphNode?(): boolean;
      subgraph?: { id: string };
    }
    const factory = window.LiteGraph as unknown as {
      createNode(type: string, title?: string, options?: { pos: number[] }): GraphNode;
    };
    const host = app as unknown as { graph: { serialize(): { nodes: { id: unknown }[] } } };
    const ids = () => host.graph.serialize().nodes.map((node) => node.id);
    const before = ids();
    const ordinary = factory.createNode('EmptyImage', 'Ordinary image');
    const cube = factory.createNode(pickerType, 'Picker Invert', { pos: [360, 260] });
    return {
      ordinary: {
        type: ordinary.type,
        title: ordinary.title,
        marked: !!ordinary.properties.sugarcubes_kind,
      },
      detached: JSON.stringify(ids()) === JSON.stringify(before),
      title: cube.title,
      position: Array.from(cube.pos),
      cubeId: cube.properties.sugarcubes_cube?.cube_id,
      kind: cube.properties.sugarcubes_kind,
      nativeSubgraph:
        cube.isSubgraphNode?.() === true && !!cube.subgraph && cube.type === cube.subgraph.id,
      inputs: cube.inputs.map((slot) => slot.type),
      outputs: cube.outputs.map((slot) => slot.type),
    };
  }, type);
  await test.info().attach('measured-host-state', {
    contentType: 'application/json',
    body: JSON.stringify(state),
  });
  expect(state).toEqual({
    ordinary: { type: 'EmptyImage', title: 'Ordinary image', marked: false },
    detached: true,
    title: 'Picker Invert',
    position: [360, 260],
    cubeId,
    kind: 'cube',
    nativeSubgraph: true,
    inputs: ['IMAGE'],
    outputs: ['IMAGE'],
  });
});

test('refreshing the picker unregisters a removed Cube type and restores it without disturbing ordinary nodes', async ({
  loaded: page,
}) => {
  await waitForWorkflowRestore(page);
  const cubeId = 'Artificial-Sweetener/Base-Cubes/Invert.cube';
  const pickerType = 'SugarCubes.Cube.' + createHash('sha256').update(cubeId).digest('hex');
  const registry = () =>
    page.evaluate((type) => {
      const host = window.LiteGraph as unknown as {
        registered_node_types: Record<string, unknown>;
      };
      return {
        cube: typeof host.registered_node_types[type] === 'function',
        ordinary: typeof host.registered_node_types.EmptyImage === 'function',
      };
    }, pickerType);
  await expect.poll(registry).toEqual({ cube: true, ordinary: true });
  await page.evaluate(() => {
    void window.SugarCubes.openLibrary();
  });
  const dialog = page.locator('.sc-cube-stack-cart-dialog');
  const refresh = dialog.getByRole('button', { name: 'Refresh' });
  await expect(refresh).toBeVisible();
  const endpoint = '**/sugarcubes/picker_catalog*';
  let supplied = 0;
  let removed = false;
  await page.route(endpoint, async (route) => {
    const response = await route.fetch();
    const catalog = (await response.json()) as {
      catalogRevision: string;
      entries: { cubeId: string }[];
    };
    const entries = catalog.entries.filter((entry) => entry.cubeId !== cubeId);
    removed = entries.length === catalog.entries.length - 1;
    supplied++;
    await route.fulfill({
      response,
      json: { ...catalog, catalogRevision: catalog.catalogRevision + '-without-invert', entries },
    });
  });
  const captures = [];
  try {
    captures.push({ phase: 'registered', registry: await registry() });
    await refresh.click();
    await expect
      .poll(registry, {
        message: 'Removing Invert from the picker must unregister its native node constructor',
      })
      .toEqual({ cube: false, ordinary: true });
    captures.push({ phase: 'removed', registry: await registry() });
    await page.unroute(endpoint);
    await refresh.click();
    await expect
      .poll(registry, {
        message: 'Refreshing the original catalog must re-register Invert and retain EmptyImage',
      })
      .toEqual({ cube: true, ordinary: true });
    captures.push({ phase: 'restored', registry: await registry() });
    expect(removed).toBe(true);
    expect(supplied).toBeGreaterThan(0);
  } finally {
    await page.unroute(endpoint);
    await test.info().attach('measured-host-state', {
      contentType: 'application/json',
      body: JSON.stringify({ captures, supplied, removed, current: await registry() }),
    });
  }
});

test(
  'installed frontend modules expose every runtime binding imported by SugarCubes',
  { tag: '@browser' },
  async ({ page }) => {
    const inventory: Record<string, string[]> = JSON.parse(
      await readFile(new URL('../support/host-dependencies.json', import.meta.url), 'utf8'),
    );
    const prefix = 'host module export ';
    const bindings = [
      ...new Set(
        Object.values(inventory)
          .flat()
          .filter((entry) => entry.startsWith(prefix))
          .map((entry) => entry.slice(prefix.length)),
      ),
    ].sort();
    expect(bindings).toEqual(
      expect.arrayContaining(['/scripts/app.js#app', '/scripts/api.js#api', '/scripts/ui.js#$el']),
    );
    // Comfy can serve the document before its module shims have been initialized.
    await Promise.all([
      page.waitForRequest(
        (request) => {
          const path = new URL(request.url()).pathname;
          return path.startsWith('/extensions/SugarCubes/') && path.endsWith('.js');
        },
        // The request follows a whole page load, which a busy host finishes late.
        { timeout: OPERATION_HANG_GUARD_MS },
      ),
      page.goto('/', { waitUntil: 'domcontentloaded', timeout: OPERATION_HANG_GUARD_MS }),
    ]);
    const measured = await page.evaluate(async (bindings) => {
      const result: Record<string, string> = {};
      for (const binding of bindings) {
        const index = binding.lastIndexOf('#');
        const modulePath = binding.slice(0, index);
        const name = binding.slice(index + 1);
        try {
          const exports: Record<string, unknown> = await import(modulePath);
          result[binding] =
            name === '*'
              ? typeof exports
              : Object.hasOwn(exports, name)
                ? typeof exports[name]
                : 'missing export';
        } catch (error) {
          const message =
            error instanceof Error ? error.name + ': ' + error.message : String(error);
          result[binding] = message.replaceAll(location.origin, '');
        }
      }
      return result;
    }, bindings);
    await test.info().attach('measured-host-state', {
      contentType: 'application/json',
      body: JSON.stringify(measured),
    });
    expect.soft(measured).toMatchObject({
      '/scripts/api.js#api': 'object',
      '/scripts/app.js#app': 'object',
      '/scripts/ui.js#$el': 'function',
    });
    expect(JSON.stringify(measured, null, 2)).toMatchSnapshot('native-module-exports.json');
  },
);
