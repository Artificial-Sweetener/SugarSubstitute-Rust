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
import { importIntoBlank, setting, command } from '../support/NativeWorkflow.js';
import {
  loadMedia,
  media,
  refreshInputChoices,
  uploadMedia,
} from '../support/InstalledInputMedia.js';
import { observeInstalledBehavior } from '../support/InstalledObservation.js';
import type { APIRequestContext, Page } from '@playwright/test';
import type { ComfyNode } from '../../../frontend/comfyui/ui/types/graph.js';

interface Saved {
  nodes: Record<string, unknown>[];
  definitions?: { subgraphs: Saved[] };
  id?: string;
  extra?: Record<string, unknown>;
}
interface Loader extends ComfyNode {
  id: string | number;
  type: string;
  title: string;
  widgets: { name: string; value: unknown; callback?(v: unknown): void }[];
  subgraph?: Graph;
  connect(slot: number, n: Loader, input: number): unknown;
}
interface Graph {
  id: string;
  _nodes: Loader[];
  add(n: Loader): void;
  afterChange(): void;
  serialize(): Saved;
}
interface Host {
  graph: Graph;
  graphToPrompt(): Promise<{
    workflow: Saved;
    output: Record<string, { class_type: string; inputs: Record<string, unknown> }>;
  }>;
  loadGraphData(data: unknown): Promise<void>;
  extensionManager: { workflow: { activeWorkflow: { filename: string } } };
}
async function photos(page: Page, request: APIRequestContext, nested: boolean) {
  const capture = await page.evaluateHandle(async () => {
    const base = '/extensions/SugarCubes/comfyui/ui/input_canvas/infrastructure/';
    const {
      ComfyInputAssociations,
    }: typeof import('../../../frontend/comfyui/ui/input_canvas/infrastructure/ComfyInputAssociations.js') =
      await import(base + 'ComfyInputAssociations.js');
    const {
      ComfyInputBindings,
    }: typeof import('../../../frontend/comfyui/ui/input_canvas/infrastructure/ComfyInputBindings.js') =
      await import(base + 'ComfyInputBindings.js');
    const {
      ComfyInputLoaders,
    }: typeof import('../../../frontend/comfyui/ui/input_canvas/infrastructure/ComfyInputLoaders.js') =
      await import(base + 'ComfyInputLoaders.js');
    const {
      ComfyProjectWorkflows,
    }: typeof import('../../../frontend/comfyui/ui/projects/infrastructure/ComfyProjects.js') =
      await import(
        '/extensions/SugarCubes/comfyui/ui/projects/infrastructure/' + 'ComfyProjects.js'
      );
    const {
      readInputBinding,
    }: typeof import('../../../frontend/comfyui/ui/input_canvas/infrastructure/InputBindingMetadata.js') =
      await import(base + 'InputBindingMetadata.js');
    const {
      inputWorkflowProjection,
    }: typeof import('../../../frontend/comfyui/ui/input_canvas/infrastructure/InputWorkflowProjection.js') =
      await import(base + 'InputWorkflowProjection.js');
    const {
      decodeComfyWorkflowSources,
    }: typeof import('../../../frontend/comfyui/ui/execution/infrastructure/ComfyWorkflowSourceDecoder.js') =
      await import(
        '/extensions/SugarCubes/comfyui/ui/execution/infrastructure/' +
          'ComfyWorkflowSourceDecoder.js'
      );
    let associations: InstanceType<typeof ComfyInputAssociations> | undefined,
      bindings: InstanceType<typeof ComfyInputBindings> | undefined,
      loaders: InstanceType<typeof ComfyInputLoaders> | undefined;
    const ap = ComfyInputAssociations.prototype,
      bp = ComfyInputBindings.prototype,
      lp = ComfyInputLoaders.prototype,
      pp = ComfyProjectWorkflows.prototype;
    const start = ap.start,
      get = bp.get,
      all = lp.all,
      serialize = pp.serialize;
    const project: Saved[] = [];
    ap.start = function () {
      associations = this;
      return start.call(this);
    };
    bp.get = function (...a) {
      bindings = this;
      return get.apply(this, a);
    };
    lp.all = function (...a) {
      loaders = this;
      return all.apply(this, a);
    };
    pp.serialize = async function (check) {
      const result = await serialize.call(this, check);
      project.push(result as Saved);
      return result;
    };
    const prepUrl = base + 'ComfyInputPreparation.js';
    const {
      ComfyInputPreparation,
    }: typeof import('../../../frontend/comfyui/ui/input_canvas/infrastructure/ComfyInputPreparation.js') =
      await import(prepUrl);
    const prep = ComfyInputPreparation.prototype,
      prepare = prep.prepare;
    let activePreparation: InstanceType<typeof ComfyInputPreparation> | undefined;
    prep.prepare = async function (payload) {
      activePreparation = this;
      return prepare.call(this, payload);
    };
    const { app } = await import('/scripts/app.js');
    const h = app as unknown as Host;
    const nodes = () =>
      h.graph._nodes.flatMap((n) =>
        n.subgraph
          ? n.subgraph._nodes
              .filter((c) => c.type === 'LoadImage')
              .map((child) => ({ outer: n, child, path: String(n.id) + ':' + String(child.id) }))
          : n.type === 'LoadImage'
            ? [{ outer: n, child: n, path: String(n.id) }]
            : [],
      );
    const binding = (n: Loader) =>
      bindings!.get(n, loaders!.all('LoadImage').find((l) => l.field === 'image')!);
    const describe = async () => {
      const payload = await h.graphToPrompt();
      const result = await inputWorkflowProjection(payload, loaders!, async (props, l) =>
        readInputBinding(props, l.kind, l.field),
      );
      const sourcePaths = decodeComfyWorkflowSources(payload.workflow).map((s) => s.executionPath);
      return {
        nodes: nodes().map((v) => ({
          outer: v.outer.title,
          path: v.path,
          field: v.child.widgets.find((w) => w.name === 'image')?.value,
          compiled: payload.output[v.path]?.inputs.image,
          decoded: sourcePaths.includes(v.path),
          state: binding(v.child).state.files,
        })),
        targets: result.targets.map((t) => ({ path: t.nodePath, files: t.binding.files })),
        sourcePaths,
      };
    };
    return {
      h,
      project,
      nodes,
      binding,
      describe,
      prepare: async (payload: unknown) => activePreparation!.prepare(payload),
      owners: () => ({ associations, bindings, loaders }),
      release: () => {
        ap.start = start;
        bp.get = get;
        lp.all = all;
        pp.serialize = serialize;
        prep.prepare = prepare;
      },
    };
  });
  await loadMedia(page, request);
  if (nested) {
    const ref = 'use "Artificial-Sweetener/Base-Cubes/InputSwatch.cube" as ';
    await importIntoBlank(page, ref + 'West\n' + ref + 'East');
  }
  await capture.evaluate(
    async (s, files) => {
      const ns = s.nodes();
      for (const [i, v] of ns.entries()) {
        const output = window.LiteGraph!.createNode('PreviewImage') as unknown as Loader;
        s.h.graph.add(output);
        v.outer.connect(0, output, 0);
        if (!v.outer.subgraph) v.outer.title = i === 0 ? 'West plate' : 'East plate';
      }
      await s.h.loadGraphData(JSON.parse(JSON.stringify(s.h.graph.serialize())));
      for (const [i, v] of s.nodes().entries()) {
        s.binding(v.child).changeSource({ kind: 'file', file: files[i]! });
      }
      s.h.graph.afterChange();
    },
    [media[0][0], media[1][0]],
  );
  return capture;
}
test('saving the active project captures its bound native input asset and reopening the saved script restores the file', async ({
  loaded: page,
  request,
}, info) => {
  const s = await photos(page, request, true);
  await setting(page, 'Comfy.PromptFilename', false);
  const before = await s.evaluate((s) => s.describe());
  const name = await s.evaluate((s) => s.h.extensionManager.workflow.activeWorkflow.filename);
  await command(page, 'SugarCubes.SaveSugarScript');
  const path = '/api/userdata/' + encodeURIComponent('projects/' + name + '/' + name + '.sugar');
  let script = '';
  await expect
    .poll(async () => {
      const r = await request.get(path);
      if (r.ok()) script = await r.text();
      return !!script;
    })
    .toBe(true)
    .catch(() => {});
  const prepared = await s.evaluate((s) =>
    s.project.map(
      (g) =>
        g.definitions?.subgraphs.flatMap((graph) =>
          graph.nodes
            .filter((n) => n.type === 'LoadImage')
            .map((n) => ({ values: n.widgets_values, fields: n.sugarcubes_widget_values })),
        ) ?? [],
    ),
  );
  let reopened: string[] = [],
    error = '';
  if (script)
    try {
      await importIntoBlank(page, script);
      reopened = await s.evaluate((s) =>
        s.nodes().map((n) => String(n.child.widgets.find((w) => w.name === 'image')?.value)),
      );
    } catch (e) {
      error = String(e);
    }
  const outcome = {
    compiled: before.nodes.map((n) => n.compiled),
    captured: prepared.length > 0,
    script: script.includes('compat-native-blue.png'),
    reopened,
  };
  await observeInstalledBehavior(
    info,
    { before, prepared, path, name, script, reopened, error },
    outcome,
  );
  expect(
    outcome,
    'The project serializer captures the active prompt and the saved project reopens with the West red and East blue native inputs in order',
  ).toEqual({
    compiled: [media[0][0], media[1][0]],
    captured: true,
    script: true,
    reopened: [media[0][0], media[1][0]],
  });
});
test('two nested native input instances keep their authored order qualified source paths and separate files across save and reopen', async ({
  loaded: page,
  request,
}, info) => {
  // Nested loaders accept only files the page already lists for the native image field.
  await uploadMedia(request);
  await refreshInputChoices(page);
  const s = await photos(page, request, true);
  const before = await s.evaluate((s) => s.describe());
  await s.evaluate(async (s) => {
    await s.h.loadGraphData(JSON.parse(JSON.stringify(s.h.graph.serialize())));
  });
  const after = await s.evaluate((s) => s.describe());
  const read = (v: typeof before) => ({
    aliases: v.nodes.map((x) => x.outer),
    files: v.nodes.map((x) => x.compiled),
    bindings: v.targets.map((x) => x.files),
    ordered: v.targets.map((x) => x.path).join('|') === v.nodes.map((x) => x.path).join('|'),
    independent:
      new Set(v.nodes.map((x) => x.path)).size === 2 &&
      v.nodes.every((n) => n.path.includes(':') && n.decoded),
  });
  const outcome = {
    before: read(before),
    after: read(after),
    same: before.nodes.map((x) => x.path).join('|') === after.nodes.map((x) => x.path).join('|'),
  };
  const expected = {
    aliases: ['West', 'East'],
    files: [media[0][0], media[1][0]],
    bindings: [[media[0][0]], [media[1][0]]],
    ordered: true,
    independent: true,
  };
  await observeInstalledBehavior(info, { before, after }, outcome);
  expect(
    outcome,
    'Both serialized subgraph instances retain their qualified decoder and input binding paths, authored West/East order and different files',
  ).toEqual({ before: expected, after: expected, same: true });
});
test('workflow input surface rows follow native loader titles and fallback without changing the selected asset paths', async ({
  loaded: page,
  request,
}, info) => {
  const s = await photos(page, request, false);
  const state = await s.evaluate(async (s) => {
    const url =
      '/extensions/SugarCubes/comfyui/ui/input_canvas/infrastructure/ComfyWorkflowSurfaceGraph.js';
    const {
      ComfyWorkflowSurfaceGraph,
    }: typeof import('../../../frontend/comfyui/ui/input_canvas/infrastructure/ComfyWorkflowSurfaceGraph.js') =
      await import(url);
    const { associations, bindings, loaders } = s.owners();
    const errors: string[] = [];
    const surface = new ComfyWorkflowSurfaceGraph(
      associations!,
      bindings!,
      loaders!,
      { workflow: () => null },
      (e) => errors.push(String(e)),
    );
    const planUrl = '/extensions/SugarCubes/comfyui/ui/input_canvas/domain/WorkflowSurfacePlan.js';
    const {
      planWorkflowSurfaces,
    }: typeof import('../../../frontend/comfyui/ui/input_canvas/domain/WorkflowSurfacePlan.js') =
      await import(planUrl);
    const read = () =>
      planWorkflowSurfaces(surface.facts(), '#1177cc', { synthetic: 'Mask' }).surfaces.map((e) => ({
        path: e.key,
        label: e.label,
        file: e.base.kind === 'file' ? e.base.file.filename : null,
      }));
    window.dispatchEvent(
      new CustomEvent('compatibility-native-input-titles', {
        detail: s.nodes().map((p) => p.child),
      }),
    );
    const before = read();
    s.nodes()[0]!.child.title = '';
    const after = read();
    return { before, after, errors };
  });
  const outcome = {
    labels: [state.before, state.after].map((rows) => rows.map((r) => r.label)),
    files: state.after.map((r) => r.file),
    paths:
      state.before.length === 2 &&
      new Set(state.before.map((r) => r.path)).size === 2 &&
      state.before.every((r, i) => r.path === state.after[i]?.path),
  };
  await observeInstalledBehavior(info, state, outcome);
  expect(
    outcome,
    'Clearing West plate uses its native LoadImage type label, East plate keeps its title and both surface entries keep their original file and path',
  ).toEqual({
    labels: [
      ['West plate', 'East plate'],
      ['LoadImage', 'East plate'],
    ],
    files: [media[0][0], media[1][0]],
    paths: true,
  });
});

test('connecting an authored input file retires direct ownership and preserves the effective native source when reopened', async ({
  loaded: page,
  request,
}, info) => {
  const scene = await photos(page, request, false);
  await setting(page, 'Comfy.PromptFilename', false);
  await command(page, 'SugarCubes.SaveSugarScript');
  const state = await scene.evaluate(
    async (s, files) => {
      const before = await s.describe(),
        loader = s.nodes()[0]!.child,
        id = String(loader.id);
      const linkUrl =
        '/extensions/SugarCubes/comfyui/ui/input_canvas/infrastructure/ComfyInputBinding.js';
      const {
        isComfyInputSourceLinked,
      }: typeof import('../../../frontend/comfyui/ui/input_canvas/infrastructure/ComfyInputBinding.js') =
        await import(linkUrl);
      const upstream = window.LiteGraph!.createNode('PrimitiveNode') as unknown as Loader;
      upstream.title = 'Connected photo';
      s.h.graph.add(upstream);
      const slot = loader.inputs!.findIndex((i) => i.name === 'image');
      if (slot >= 0) upstream.connect(0, loader, slot);
      const widget = upstream.widgets?.[0];
      if (widget) {
        widget.value = files[1];
        widget.callback?.(files[1]);
      }
      const read = async () => {
        const n = s.h.graph._nodes.find((n) => String(n.id) === id)!;
        const raw = await s.h.graphToPrompt();
        const compiled = raw.output[id]?.inputs.image;
        let effective: unknown = null,
          error = '';
        try {
          const prepared = await s.prepare(raw);
          effective = (prepared.payload as typeof raw).output[id]?.inputs.image;
        } catch (e) {
          error = String(e);
        }
        const receiver = n.inputs?.find((i) => i.name === 'image');
        return {
          linked: isComfyInputSourceLinked(n, 'image'),
          wire: receiver?.link,
          compiled,
          effective,
          error,
          upstream: s.h.graph._nodes.find((x) => x.title === 'Connected photo')?.widgets?.[0]
            ?.value,
          sibling: raw.output[String(s.nodes()[1]!.child.id)]?.inputs.image,
        };
      };
      const connected = await read();
      await s.h.loadGraphData(JSON.parse(JSON.stringify(s.h.graph.serialize())));
      const reopened = await read();
      return { slot, before, connected, reopened };
    },
    [media[0][0], media[1][0]],
  );
  const summary = (r: typeof state.connected) => ({
    linked: r.linked,
    hasWire: r.wire != null,
    source: r.upstream,
    compiled: r.compiled,
    effective: r.effective,
    sibling: r.sibling,
  });
  const outcome = {
    initial: state.before.nodes[0]?.compiled,
    connected: summary(state.connected),
    reopened: summary(state.reopened),
  };
  const expected = {
    linked: true,
    hasWire: true,
    source: media[1][0],
    compiled: media[1][0],
    effective: media[1][0],
    sibling: media[1][0],
  };
  await observeInstalledBehavior(info, state, outcome);
  expect(
    outcome,
    'Connecting the blue file source retires the original red selection. Native compilation and actual SugarCubes input preparation use blue both immediately and after reopen',
  ).toEqual({ initial: media[0][0], connected: expected, reopened: expected });
});
