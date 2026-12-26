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
import { waitForWorkflowRestore } from '../support/NativeWorkflow.js';
import { observeInstalledBehavior } from '../support/InstalledObservation.js';
interface Native {
  id: number;
  type: string;
  title: string;
  pos: number[];
  widgets: { name: string; value: unknown }[];
  connect(i: number, to: Native, slot: number): unknown;
}
interface Graph {
  detachCanvas(c: Canvas): void;
  clear(): void;
  add(n: Native): void;
  serialize(): unknown;
  _nodes: Native[];
  extra: Record<string, unknown>;
}
interface Canvas {
  canvas: HTMLCanvasElement;
  graph: Graph;
  selectedItems: Set<Native>;
  selectItems(ns: Native[]): void;
  emitBeforeChange(): void;
  emitAfterChange(): void;
  setGraph(graph: Graph | null): void;
}
interface Host {
  graph: Graph;
  canvas: Canvas;
  loadGraphData(data: unknown): Promise<void>;
}
test('saving two unidentified native Cube instances persists independent identities in their reopened stack and catalog', async ({
  loaded: page,
}, info) => {
  await waitForWorkflowRestore(page);
  const aliases = ['North', 'South'];
  const ids = aliases.map((name) => 'local/personal/Any/' + name + '.cube');
  const seen = await page.evaluate(async (aliases) => {
    const ids = aliases.map((name) => 'local/personal/Any/' + name + '.cube');
    const { app } = await import('/scripts/app.js'),
      h = app as unknown as Host;
    const uri = '/extensions/SugarCubes/comfyui/ui/index.js';
    const { getSugarCubesUI }: typeof import('../../../frontend/comfyui/ui/index.js') =
      await import(uri);
    const ui = getSugarCubesUI();
    await ui.libraryCatalog.refresh();
    if (ui.libraryCatalog.getCubes().some((cube) => ids.includes(cube.cube_id))) {
      throw new Error('The isolated catalog already contains a save fixture.');
    }
    h.graph.clear();
    for (const [i, alias] of aliases.entries()) {
      const nodes = ['SugarCubes.CubeInput', 'ImageInvert', 'SugarCubes.CubeOutput'].map(
        (type, j) => {
          const n = window.LiteGraph!.createNode(type) as unknown as Native;
          n.pos = [j * 260, 100 + i * 275];
          h.graph.add(n);
          for (const w of n.widgets ?? [])
            if (w.name === 'instance_id') w.value = 'compat-' + alias;
            else if (w.name === 'instance_alias' || w.name === 'default_alias') w.value = alias;
          return n;
        },
      );
      nodes[0]!.connect(0, nodes[1]!, 0);
      nodes[1]!.connect(0, nodes[2]!, 0);
    }
    const read = () =>
      aliases.map((alias) =>
        h.graph._nodes
          .filter((n) => n.widgets?.some((w) => w.name === 'default_alias' && w.value === alias))
          .map((n) => [n.type, n.widgets.find((w) => w.name === 'cube_id')?.value]),
      );
    const uriIdentity = '/extensions/SugarCubes/comfyui/ui/save/CubeSaveIdentityAssigner.js';
    const {
      CubeSaveIdentityAssigner,
    }: typeof import('../../../frontend/comfyui/ui/save/CubeSaveIdentityAssigner.js') =
      await import(uriIdentity);
    const historicalMarkers = aliases.map((alias, i) => {
      const marker = window.LiteGraph!.createNode('SugarCubes.CubeInput')!;
      const native = marker as unknown as Native;
      native.id = 91 + i;
      native.widgets.find((w) => w.name === 'default_alias')!.value = alias;
      return marker;
    });
    const assigner = new CubeSaveIdentityAssigner({
      adapter: ui.adapter,
      libraryCatalog: ui.libraryCatalog,
    });
    await assigner.ensureCubeIds({ nodes: historicalMarkers });
    const publicCollection = historicalMarkers.map(
      (n) => (n as unknown as Native).widgets.find((w) => w.name === 'cube_id')?.value,
    );
    const before = read();
    window.dispatchEvent(new CustomEvent('compatibility-native-cube-save', { detail: h.graph }));
    const response = await ui.cubeSave.save();
    const assigned = read();
    const serialized = h.graph.serialize();
    await h.loadGraphData(serialized);
    await ui.libraryCatalog.refresh();
    const catalog = ui.libraryCatalog.getCubes().map((c) => c.cube_id);
    return {
      before,
      assigned,
      publicCollection,
      reopened: aliases.map((alias, i) => {
        const markerIds = read()[i]?.map((row) => row[1]) ?? [];
        const cubes = h.graph._nodes.flatMap((n) => {
          const id = (
            n as Native & {
              properties?: {
                sugarcubes_cube?: {
                  cube_id?: string;
                  instance_alias?: string;
                  default_alias?: string;
                  instance_id?: string;
                };
              };
            }
          ).properties?.sugarcubes_cube;
          return id &&
            (id.instance_alias === alias ||
              id.default_alias === alias ||
              id.instance_id === 'compat-' + alias)
            ? [id.cube_id]
            : [];
        });
        return [...new Set([...markerIds, ...cubes])];
      }),
      reopenedNodes: h.graph._nodes.map((n) => ({
        id: n.id,
        type: n.type,
        title: n.title,
        properties: Reflect.get(n, 'properties'),
      })),
      response,
      catalog: ids.map((id) => catalog.includes(id)),
    };
  }, aliases);
  const retirement = await page.evaluate(async (cubeId) => {
    const { app } = await import('/scripts/app.js');
    const uri = '/extensions/SugarCubes/comfyui/ui/index.js';
    const { getSugarCubesUI }: typeof import('../../../frontend/comfyui/ui/index.js') =
      await import(uri);
    const ui = getSugarCubesUI();
    const host = app as unknown as Host & { graphToPrompt(): Promise<unknown> };
    const originalGraph = host.graph;
    const document = JSON.parse(JSON.stringify(originalGraph.serialize())) as unknown;
    const compile = host.graphToPrompt;
    const submit = ui.api.saveImplementation;
    const ownPrompt = Object.hasOwn(host, 'graphToPrompt');
    const ownSubmit = Object.hasOwn(ui.api, 'saveImplementation');
    let release!: () => void, arrive!: () => void;
    const held = new Promise<void>((resolve) => {
      release = resolve;
    });
    const entered = new Promise<void>((resolve) => {
      arrive = resolve;
    });
    let compiled = 0,
      submitted = 0,
      receiver = false;
    const delayed = async function (this: typeof host) {
      if (compiled) return compile.call(this);
      compiled++;
      receiver = this === host;
      const output = await compile.call(this);
      arrive();
      await held;
      return output;
    };
    const blocked = async () => {
      submitted++;
      throw new Error('A retired save reached submission');
    };
    try {
      host.graphToPrompt = delayed;
      ui.api.saveImplementation = blocked;
      const pending = ui.cubeSave.save({ cubeIds: [cubeId] });
      const arrived = await Promise.race([entered.then(() => true), pending.then(() => false)]);
      if (!arrived)
        throw new Error(
          'Save exited before generating the prompt: ' + JSON.stringify(await pending),
        );
      await host.loadGraphData(document);
      const changed = host.graph !== originalGraph;
      release();
      const outcome = await pending;
      return { changed, compiled, submitted, receiver, outcome };
    } finally {
      release();
      if (host.graphToPrompt === delayed) {
        if (ownPrompt) host.graphToPrompt = compile;
        else Reflect.deleteProperty(host, 'graphToPrompt');
      }
      if (ui.api.saveImplementation === blocked) {
        if (ownSubmit) ui.api.saveImplementation = submit;
        else Reflect.deleteProperty(ui.api, 'saveImplementation');
      }
    }
  }, ids[0]!);
  const expected = ids.map((id) =>
    ['SugarCubes.CubeInput', 'SugarCubes.CubeOutput'].map((kind) => [kind, id]),
  );
  const got = {
    before: seen.before,
    assigned: seen.assigned,
    reopened: seen.reopened,
    publicCollection: seen.publicCollection,
    status: seen.response.status,
    catalog: seen.catalog,
  };
  await observeInstalledBehavior(info, { ...seen, retirement }, got);
  expect(retirement).toMatchObject({
    compiled: 1,
    submitted: 0,
    receiver: true,
    outcome: { status: 'cancelled', savedCubeIds: [] },
  });
  expect(got).toEqual({
    before: expected.map((row) => row.map(([kind]) => [kind, ''])),
    assigned: expected,
    reopened: expected.map((row) => [row[0]![1]]),
    publicCollection: expected.map((row) => row[0]![1]),
    status: 'saved',
    catalog: [true, true],
  });
  for (const cube_id of ids) {
    await expect(await page.request.delete('/api/sugarcubes', { params: { cube_id } })).toBeOK();
  }
});
test(
  'saving output preferences uses the newly active native canvas and only its chosen source',
  { tag: '@browser' },
  async ({ loaded: page }, info) => {
    await waitForWorkflowRestore(page);
    const lease = await page.evaluateHandle(async () => {
      const { app } = await import('/scripts/app.js'),
        h = app as unknown as Host,
        graph = h.graph,
        old = h.canvas;
      graph.clear();
      const nodes = ['Archive output', 'Working output'].map((title, i) => {
        const n = window.LiteGraph!.createNode('SaveImage') as unknown as Native;
        n.title = title;
        n.pos = [60 + 340 * i, 120];
        graph.add(n);
        return n;
      });
      old.selectItems([nodes[0]!]);
      const el = document.createElement('canvas');
      el.width = 720;
      el.height = 500;
      document.body.append(el);
      const NativeCanvas = old.constructor as new (
        el: HTMLCanvasElement,
        g: Graph,
        o: Record<string, boolean>,
      ) => Canvas;
      const current = new NativeCanvas(el, graph, { skip_render: true, skip_events: true });
      current.selectItems([nodes[1]!]);
      // Two canvases on one graph each hold a selection on an older host and share one on a newer
      // host; what each holds before saving is what saving must leave.
      const initial = [old, current].map((c) => [...c.selectedItems].map((n) => n.id));
      h.canvas = current;
      const events: string[] = [];
      let tracking = false;
      for (const [label, c] of [
        ['old', old],
        ['current', current],
      ] as const) {
        for (const method of ['emitBeforeChange', 'emitAfterChange'] as const) {
          const orig = c[method];
          if (typeof orig === 'function')
            c[method] = function () {
              if (tracking) events.push(label + '.' + method);
              return orig.call(this);
            };
        }
      }
      const uri = '/extensions/SugarCubes/comfyui/ui/settings/workspace/SettingsCatalog.js';
      const {
        settingsCatalogFor,
      }: typeof import('../../../frontend/comfyui/ui/settings/workspace/SettingsCatalog.js') =
        await import(uri);
      const row = settingsCatalogFor(app).row('generation.output.sources'),
        control = row?.controls?.find((c) => c.kind === 'button');
      return {
        h,
        graph,
        old,
        current,
        el,
        nodes,
        events,
        initial,
        open() {
          if (control?.kind !== 'button')
            throw Error('Missing registered Workflow outputs command');
          window.dispatchEvent(
            new CustomEvent('compatibility-source-save-canvas', { detail: { h, old } }),
          );
          void control.button.run();
        },
        track() {
          tracking = true;
        },
        stop() {
          tracking = false;
        },
      };
    });
    await page.locator('.lg-node').first().waitFor();
    await lease.evaluate((l) => l.open());
    const dialog = page.locator('.sugarcubes-source-saving-dialog');
    await dialog.waitFor();
    const row = dialog
      .locator('fieldset')
      .filter({ has: page.getByText('Working output', { exact: true }) });
    const available = await row.count();
    let labels: string[] = [];
    if (available) {
      await row.locator('input[type=text]').fill('Approved output');
      await lease.evaluate((l) => l.track());
      await dialog.getByRole('button', { name: 'Save output settings' }).click();
    } else {
      labels = await dialog.locator('legend').allTextContents();
      await dialog.getByRole('button', { name: 'Cancel' }).click();
    }
    const seen = await lease.evaluate(async (l) => {
      l.stop();
      const picks = [l.old, l.current].map((c) => [...c.selectedItems].map((n) => n.id));
      l.h.canvas = l.old;
      l.graph.detachCanvas(l.current);
      l.el.remove();
      const saved = l.graph.serialize();
      await l.h.loadGraphData(saved);
      const uri =
        '/extensions/SugarCubes/comfyui/ui/output_saving/ComfyWorkflowSavingPreferences.js';
      const {
        readWorkflowSourceSavingPreferences,
      }: typeof import('../../../frontend/comfyui/ui/output_saving/ComfyWorkflowSavingPreferences.js') =
        await import(uri);
      return {
        ids: l.nodes.map((n) => n.id),
        picks,
        initial: l.initial,
        events: l.events,
        saved: [...readWorkflowSourceSavingPreferences(saved)],
        reopened: [...readWorkflowSourceSavingPreferences(l.h.graph)],
      };
    });
    const chosen = String(seen.ids[1]),
      pref = [[chosen, { enabled: true, label: 'Approved output' }]];
    const got = {
      available,
      picks: seen.picks,
      events: seen.events,
      saved: seen.saved,
      reopened: seen.reopened,
    };
    await observeInstalledBehavior(info, { ...seen, labels }, got);
    expect(got).toEqual({
      available: 1,
      picks: seen.initial,
      events: ['current.emitBeforeChange', 'current.emitAfterChange'],
      saved: pref,
      reopened: pref,
    });
    expect(seen.picks[1], 'The newly active canvas keeps its own chosen source').toEqual([
      seen.ids[1],
    ]);
  },
);
