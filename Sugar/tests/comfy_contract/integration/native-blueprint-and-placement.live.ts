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

import { expect, test } from '../support/LiveComfy.js';
import {
  importIntoBlank,
  waitForWorkflowRestore,
  LINKED_IMAGES_WORKFLOW,
} from '../support/NativeWorkflow.js';
import { observeInstalledBehavior } from '../support/InstalledObservation.js';
import { expectBrowserError } from '../support/BrowserErrorGate.js';

interface Widget {
  name: string;
  widgetId?: string;
  value: unknown;
  callback?(value: unknown, canvas: unknown, node: NativeNode): unknown;
}
interface NativeNode {
  id: string | number;
  type: string;
  title: string;
  properties: Record<string, unknown>;
  widgets: Widget[];
  subgraph: Graph;
  clone(): NativeNode;
  serialize(): { widgets_values?: unknown[] };
}
interface Graph {
  id: string;
  _nodes: NativeNode[];
  add(node: NativeNode): void;
  serialize(): unknown;
}
interface Host {
  graph: Graph;
  canvas: { graph: Graph; openSubgraph(graph: Graph, fromNode: object): void };
  loadGraphData(data: unknown): Promise<void>;
  graphToPrompt(): Promise<{ output: Record<string, { inputs: { width?: number } }> }>;
}

test('installed Blueprint persistence rejects a marked Cube and round trips an ordinary native user file', async ({
  loaded: page,
}, info) => {
  const raw = await page.evaluate(async () => {
    const mod = '/scripts/api.js';
    const { api } = (await import(mod)) as {
      api: {
        storeUserData(name: string, data: unknown): Promise<unknown>;
        getUserData(name: string): Promise<Response>;
        deleteUserData(name: string): Promise<unknown>;
      };
    };
    const prefix = 'subgraphs/SugarCompatibility-' + crypto.randomUUID();
    const names = { marked: prefix + '-marked.json', ordinary: prefix + '-ordinary.json' };
    const ordinary = { nodes: [{ id: 17, type: 'ImageInvert' }], links: [] };
    let rejection: string | null = null;
    try {
      try {
        await api.storeUserData(names.marked, {
          nodes: [{ properties: { sugarcubes_kind: 'cube' } }],
        });
      } catch (error) {
        rejection = String(error);
      }
      await api.storeUserData(names.ordinary, ordinary);
      const marked = await api.getUserData(names.marked),
        saved = await api.getUserData(names.ordinary);
      return {
        rejection,
        markedStatus: marked.status,
        ordinaryStatus: saved.status,
        ordinary: await saved.json(),
      };
    } finally {
      for (const name of Object.values(names)) {
        if ((await api.getUserData(name)).ok) await api.deleteUserData(name);
      }
    }
  });
  await observeInstalledBehavior(info, raw, raw);
  expect(
    raw,
    'S98: the actual user-data route stores only the ordinary Blueprint and the Cube write explains where versioned Cubes belong',
  ).toEqual({
    rejection: expect.stringContaining('versioned .cube documents'),
    markedStatus: 404,
    ordinaryStatus: 200,
    ordinary: { nodes: [{ id: 17, type: 'ImageInvert' }], links: [] },
  });
});

test(
  'loading a historical registered Blueprint preserves its ordinary node and reports the Sugar marker once',
  { tag: '@browser' },
  async ({ loaded: page }, info) => {
    // The legacy Blueprint names a definition it does not embed; SugarCubes reports that once.
    expectBrowserError(
      info,
      "is missing embedded definition 'SubgraphBlueprint.SugarCompatibilityLegacy'",
    );
    await waitForWorkflowRestore(page);
    const warnings: string[] = [];
    page.on('console', (m) => {
      if (m.type() === 'warning' && m.text().includes('legacy Sugar-marked'))
        warnings.push(m.text());
    });
    const actual = await page.evaluate(async (workflow) => {
      const { app } = await import('/scripts/app.js');
      const host = app as unknown as Host;
      const lite = Reflect.get(window, 'LiteGraph') as unknown as {
        registered_node_types: Record<string, new () => NativeNode>;
        registerNodeType(name: string, ctor: new () => NativeNode): void;
      };
      const Native = lite.registered_node_types.EmptyImage!;
      class Historical extends Native {
        static comfyClass = 'SubgraphBlueprint.SugarCompatibilityLegacy';
      }
      lite.registerNodeType('SubgraphBlueprint.SugarCompatibilityLegacy', Historical);
      const legacy = {
        ...workflow.nodes[0],
        type: 'SubgraphBlueprint.SugarCompatibilityLegacy',
        title: 'Historic Swatch',
        properties: { sugarcubes_kind: 'cube', sugarcubes_cube: { instance_id: 'old-blueprint' } },
      };
      await host.loadGraphData({ ...workflow, nodes: [legacy, workflow.nodes[1]] });
      const mod = '/extensions/SugarCubes/comfyui/ui/cube/node/ComfyCubeNodeFactory.js';
      const policy = (await import(mod)) as {
        isSugarMarkedBlueprintNode(node: NativeNode): boolean;
        isCubeNode(node: NativeNode): boolean;
      };
      return host.graph._nodes.map((n) => ({
        id: String(n.id),
        legacy: policy.isSugarMarkedBlueprintNode(n),
        owned: policy.isCubeNode(n),
        marker: n.properties.sugarcubes_kind ?? null,
      }));
    }, LINKED_IMAGES_WORKFLOW);
    const hint = page.getByText('Legacy SugarCube Blueprint detected', { exact: true });
    const visible = await hint.isVisible();
    await observeInstalledBehavior(
      info,
      { actual, warnings, visible },
      { actual, warningCount: warnings.length, visible },
    );
    expect(
      { actual, warningCount: warnings.length, visible },
      'S99: the installed graph preserves the ordinary and historical nodes and issues one migration notice without adopting either as a Cube',
    ).toEqual({
      actual: [
        { id: '1', legacy: true, owned: false, marker: 'cube' },
        { id: '2', legacy: false, owned: false, marker: null },
      ],
      warningCount: 1,
      visible: true,
    });
  },
);

test('two placements of one Cube keep their own native promoted widget IDs and executable edits', async ({
  loaded: page,
}, info) => {
  await waitForWorkflowRestore(page);
  const source =
    'use "Artificial-Sweetener/Base-Cubes/Compatibility.cube" as First\nuse "Artificial-Sweetener/Base-Cubes/Compatibility.cube" as Second';
  await importIntoBlank(page, source);
  const raw = await page.evaluate(async () => {
    const { app } = await import('/scripts/app.js');
    const host = app as unknown as Host;
    const nodes = host.graph._nodes;
    const widget = (n: NativeNode) => n.widgets.find((w) => w.name === 'input.width')!;
    const original = nodes.map((n) => widget(n).value);
    const steps = [];
    for (const [i, n] of nodes.entries()) {
      const w = widget(n),
        value = [64, 112][i];
      w.value = value;
      w.callback?.(value, host.canvas, n);
      const prompt = await host.graphToPrompt();
      steps.push(
        nodes.map((root) =>
          Object.entries(prompt.output)
            .filter(
              ([id, item]) =>
                id.startsWith(String(root.id) + ':') && typeof item.inputs.width === 'number',
            )
            .map(([, item]) => item.inputs.width),
        ),
      );
    }
    return {
      ids: nodes.map((n) => n.id),
      widgets: nodes.map((n) => widget(n).widgetId ?? null),
      original,
      steps,
      saved: nodes.map((n) => n.serialize().widgets_values),
    };
  });
  const actual = {
    unique: new Set(raw.widgets).size === 2,
    owned: raw.widgets.map(
      (w, i) => w?.endsWith(':' + String(raw.ids[i]) + ':input.width') ?? false,
    ),
    steps: raw.steps,
    saved: raw.saved,
  };
  await observeInstalledBehavior(info, raw, actual);
  expect(
    actual,
    'S100: edits are independently assigned to these native instance IDs in the submitted prompt and serialized widget values',
  ).toEqual({
    unique: true,
    owned: [true, true],
    steps: [
      [[64], [raw.original[1]]],
      [[64], [112]],
    ],
    saved: [[64], [112]],
  });
});

test('the same native Cube placement is accepted at the root and rejected inside a nested editor', async ({
  loaded: page,
}, info) => {
  await waitForWorkflowRestore(page);
  await importIntoBlank(page, 'use "Artificial-Sweetener/Base-Cubes/Compatibility.cube" as Root');
  const raw = await page.evaluate(async () => {
    const { app } = await import('/scripts/app.js');
    const host = app as unknown as Host,
      root = host.graph;
    const source = root._nodes[0]!,
      instance = source.clone();
    instance.id = -1;
    instance.title = 'Placement witness';
    root.add(instance);
    const child = source.subgraph,
      childBefore = child._nodes.map((n) => n.id);
    host.canvas.openSubgraph(child, source);
    const refused = instance.clone();
    refused.id = -1;
    let reason: string | null = null;
    try {
      child.add(refused);
    } catch (error) {
      reason = String(error);
    }
    return {
      rootCount: root._nodes.length,
      rootOwns: root._nodes.includes(instance),
      displayed: host.canvas.graph === child,
      childBefore,
      childAfter: child._nodes.map((n) => n.id),
      childContains: child._nodes.includes(refused),
      reason,
    };
  });
  const result = {
    rootCount: raw.rootCount,
    rootOwns: raw.rootOwns,
    displayed: raw.displayed,
    preserved: JSON.stringify(raw.childBefore) === JSON.stringify(raw.childAfter),
    childContains: raw.childContains,
    reason: raw.reason,
  };
  await observeInstalledBehavior(info, raw, result);
  expect(
    result,
    'S101: the same Cube can be placed in the root while a nested placement preserves membership and directs the user back to the top-level workflow',
  ).toEqual({
    rootCount: 2,
    rootOwns: true,
    displayed: true,
    preserved: true,
    childContains: false,
    reason: expect.stringContaining('top-level workflow'),
  });
});
