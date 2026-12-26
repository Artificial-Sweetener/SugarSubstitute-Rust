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

import { refreshCheckpointCatalog } from '../support/CheckpointCatalog.js';
import type { APIRequestContext, Page, TestInfo } from '@playwright/test';
import { test, expect } from '../support/LiveComfy.js';
import {
  command,
  importIntoBlank,
  setting,
  waitForWorkflowRestore,
} from '../support/NativeWorkflow.js';
import { observeInstalledBehavior } from '../support/InstalledObservation.js';

interface Loader {
  _state?: { id: string | number };
  id: string | number;
  type: string;
  pos: number[];
  widgets: { value: unknown; name: string }[];
}
interface Definition {
  id: string;
  _nodes: Loader[];
  _nodes_by_id: Record<string, Loader>;
  getNodeById(id: string | number): Loader | undefined;
  add(node: Loader): void;
}
interface Host {
  graph: { _nodes: { id: string | number; subgraph: Definition }[]; serialize(): unknown };
  canvas: {
    emitBeforeChange?(): void;
    emitAfterChange?(): void;
    openSubgraph(g: Definition, owner: object): void;
    centerOnNode(n: Loader): void;
  };
  loadGraphData(data: unknown): Promise<void>;
  graphToPrompt(): Promise<{
    output: Record<string, { class_type: string; inputs: Record<string, unknown> }>;
  }>;
}

/** Run the same single-target edit on host-assigned IDs and on a controlled graph-local index. */
async function qualifyAddress(
  page: Page,
  request: APIRequestContext,
  info: TestInfo,
  controlled: boolean,
) {
  await waitForWorkflowRestore(page);
  await setting(page, 'Comfy.VueNodes.Enabled', true);
  await importIntoBlank(
    page,
    'use "Artificial-Sweetener/Base-Cubes/Compatibility.cube" as North\nuse "Artificial-Sweetener/Base-Cubes/Invert.cube" as South',
  );
  const scene = await page.evaluateHandle(async (controlled) => {
    const { app } = await import('/scripts/app.js');
    const h = app as unknown as Host;
    const roots = () => h.graph._nodes;
    const loaders = () =>
      roots().map(({ subgraph }) => {
        const node = subgraph._nodes.find((n) => n.type === 'CheckpointLoaderSimple');
        if (!node) throw new Error('No loader in native subgraph');
        return node;
      });
    const inspect = () =>
      loaders().map((loader, i) => {
        const root = roots()[i]!;
        return {
          root: String(root.id),
          definition: root.subgraph.id,
          id: loader.id,
          indexed: root.subgraph.getNodeById(loader.id) === loader,
          value: loader.widgets[0]!.value,
        };
      });
    // Registration reserves IDs across the workflow. Give the second definition the
    // first loader's local ID, keeping its widget store and the host's serializer intact.
    // Restore its allocation before teardown so the host can unregister its own records.
    let restore = () => {};
    const localize = () => {
      const allocated = inspect();
      if (controlled) {
        const node = loaders()[1]!;
        const local = loaders()[0]!.id;
        const graph = roots()[1]!.subgraph;
        const original = node.id;
        if (original !== local) {
          if (graph.getNodeById(local) || graph.getNodeById(original) !== node)
            throw new Error('Unexpected local occupant');
          const rekey = (id: string | number) => {
            if (!Reflect.deleteProperty(graph._nodes_by_id, node.id))
              throw new Error('Cannot release fixture key');
            // Store-backed hosts read both the render identity and saved ID from NodeState.
            if (node._state && node._state.id === node.id) node._state.id = id;
            else node.id = id;
            if (node.id !== id) throw new Error('Host declined the controlled local ID');
            graph._nodes_by_id[id] = node;
          };
          rekey(local);
          restore = () => rekey(original);
        }
      }
      return { allocated, current: inspect() };
    };
    h.canvas.emitBeforeChange?.();
    try {
      for (const { subgraph } of roots()) {
        const node = window.LiteGraph!.createNode('CheckpointLoaderSimple') as unknown as Loader;
        node.id = 241;
        node.pos = [410, 220];
        subgraph.add(node);
      }
    } finally {
      h.canvas.emitAfterChange?.();
    }
    const values = () => inspect().map((x) => x.value);
    const prompt = async () => {
      const { output } = await h.graphToPrompt();
      const entries = Object.entries(output).filter(
        ([, v]) => v.class_type === 'CheckpointLoaderSimple',
      );
      return {
        keys: entries.map(([key]) => key),
        values: inspect().map((n) => output[n.root + ':' + n.id]?.inputs.ckpt_name),
      };
    };
    return { h, roots, loaders, inspect, values, localize, prompt, restore: () => restore() };
  }, controlled);
  const initial = await scene.evaluate((s) => s.localize());
  const current = initial.current;
  const ids = current.map((x) => String(x.id));
  const graphs = current.map((x) => x.definition);
  expect(current).toHaveLength(2);
  expect(new Set(graphs).size).toBe(2);
  expect(current.every((x) => x.indexed)).toBe(true);
  expect(ids[0]).toBe('241');
  expect(ids[1] === '241').toBe(controlled);
  const before = current.map((x) => x.value);
  const choice = ['compatibility-sd3.safetensors', 'diffusers-only.safetensors'].find(
    (x) => !before.includes(x),
  );
  if (!choice) throw new Error('No distinct target file');
  const expected = [choice, before[1]];
  await scene.evaluate((s) => {
    const owner = s.roots()[0]!;
    s.h.canvas.openSubgraph(owner.subgraph, owner);
    s.h.canvas.centerOnNode(s.loaders()[0]!);
  });
  const card = page.locator('.lg-node[data-node-id="241"]:visible');
  await card.locator('[role=combobox][aria-label=ckpt_name]:visible').first().click();
  const option = page
    .getByRole('option')
    .filter({ hasText: choice.replace('.safetensors', '') })
    .first();
  await expect(option).toBeInViewport();
  await option.click();
  await command(page, 'Comfy.Graph.ExitSubgraph');
  const selected = await scene.evaluate((s) => s.values());
  await refreshCheckpointCatalog(request);
  const refreshed = await scene.evaluate((s) => s.values());
  const prompt = await scene.evaluate((s) => s.prompt());
  const reload = await scene.evaluate(async (s) => {
    const saved = JSON.parse(JSON.stringify(s.h.graph.serialize())) as {
      definitions: {
        subgraphs: {
          id: string;
          nodes: { id: number | string; type: string; widgets_values: unknown[] }[];
        }[];
      };
    };
    const serialized = s.inspect().map(({ definition }) => {
      const graph = saved.definitions.subgraphs.find((g) => g.id === definition);
      const loader = graph?.nodes.find((node) => node.type === 'CheckpointLoaderSimple');
      return [String(loader?.id), loader?.widgets_values[0]];
    });
    const ids = s.inspect().map((x) => x.id);
    s.restore();
    await s.h.loadGraphData(saved);
    return { ids, serialized, ...s.localize() };
  });
  const reloaded = reload.current.map((x) => x.value);
  const reloadedPrompt = await scene.evaluate((s) => s.prompt());
  const ambiguity = await scene.evaluate(async (s) => {
    // Project both real widget receivers at one address without corrupting either native graph.
    const url = '/extensions/SugarCubes/comfyui/ui/model_library/ModelPickerSessions.js';
    const { ModelPickerSessions } = await import(url);
    const [a, b] = s.loaders();
    let writes = 0;
    const nodes = [a!, b!].map((node) => ({
      id: 241,
      widgets: node.widgets.map(
        (widget) =>
          new Proxy(widget, {
            get: (target, key) => Reflect.get(target, key, target),
            set: (target, key, value) => {
              if (key === 'value') writes++;
              return Reflect.set(target, key, value, target);
            },
          }),
      ),
    }));
    const subgraphs = nodes.map((node, i) => ({
      id: i === 0 ? 'target' : 'second',
      _nodes: [node],
    }));
    const app = { graph: { _nodes: subgraphs.map((subgraph) => ({ subgraph })) } };
    const root = document.createElement('div');
    document.body.append(root);
    const sessions = new ModelPickerSessions(document, () => null, app);
    const before = s.values();
    let rejected = false;
    try {
      const session = sessions.get(root, {
        anchor: root,
        nodeLocator: 'target:241',
        inputName: 'ckpt_name',
        kind: 'checkpoints',
      });
      if (session.current() !== before[0])
        throw new Error('Unique address could not read the native selection');
      subgraphs[1]!.id = 'target';
      try {
        session.select(before[1]);
      } catch (error) {
        if (!(error instanceof Error && error.message.includes('unavailable'))) throw error;
        rejected = true;
      }
    } finally {
      sessions.clear();
      root.remove();
    }
    return {
      ambiguousBefore: before,
      ambiguousAfter: s.values(),
      ambiguousRejected: rejected,
      ambiguousWrites: writes,
    };
  });
  await scene.evaluate((s) => s.restore());
  const state = {
    condition: controlled ? 'retained-controlled' : 'reassigned-live',
    addresses: {
      requested: [241, 241],
      actual: current.map((x) => x.id),
      graphs,
      source: controlled ? 'controlled' : 'live',
    },
    initial,
    before,
    expected,
    selected,
    refreshed,
    prompt: prompt.values,
    promptKeys: prompt.keys,
    reload,
    reloaded,
    reloadedPrompt: reloadedPrompt.values,
    reloadedKeys: reloadedPrompt.keys,
    ...ambiguity,
  };
  const result = {
    addresses: reload.current.map((x) => [x.root, x.definition, String(x.id), x.indexed]),
    selected,
    refreshed,
    reloaded,
    prompt: prompt.values,
    reloadedPrompt: reloadedPrompt.values,
    ...ambiguity,
  };
  // Hosts allocate fresh definition UUIDs and may reassign a duplicate local ID
  // to a UUID or a number. Preserve exact IDs in state and assert them below.
  await observeInstalledBehavior(info, state, {
    ...result,
    addresses: reload.current.map((x, index) => [
      x.root,
      graphs.indexOf(x.definition),
      String(x.id) === '241' ? 'requested' : 'reassigned',
      String(x.id) === ids[index],
      x.indexed,
    ]),
  });
  expect(
    result,
    'Only the target changes. Native graph lookup, reload and both prompts agree. Ambiguous selection performs no writes.',
  ).toEqual({
    addresses: current.map((x) => [x.root, x.definition, String(x.id), true]),
    selected: expected,
    refreshed: expected,
    reloaded: expected,
    prompt: expected,
    reloadedPrompt: expected,
    ambiguousBefore: expected,
    ambiguousAfter: expected,
    ambiguousRejected: true,
    ambiguousWrites: 0,
  });
  expect(reload.ids.map(String)).toEqual(ids);
  expect(reload.serialized).toEqual(ids.map((id, i) => [id, expected[i]]));
  expect(prompt.keys).toHaveLength(2);
  expect(reloadedPrompt.keys).toHaveLength(2);
}

test(
  'controlled graph-local checkpoint IDs retain independent fields through a native reload',
  { tag: '@browser' },
  async ({ loaded: page, request }, info) => {
    await qualifyAddress(page, request, info, true);
  },
);
test(
  'host-reassigned checkpoint IDs retain the non-target through a native reload',
  { tag: '@browser' },
  async ({ loaded: page, request }, info) => {
    await qualifyAddress(page, request, info, false);
  },
);
