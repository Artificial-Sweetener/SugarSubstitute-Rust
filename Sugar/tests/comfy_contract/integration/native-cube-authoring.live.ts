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

/** Drive the installed native selection command, graph registry and clipboard with real graph data. */
import { observeInstalledBehavior } from '../support/InstalledObservation.js';
import type { Page } from '@playwright/test';
import { expect, test } from '../support/LiveComfy.js';
import {
  importIntoBlank,
  loadWorkflow,
  selectOnlyWorkflowNode,
  setting,
  waitForWorkflowRestore,
} from '../support/NativeWorkflow.js';

interface NativeNode {
  id: string | number;
  type: string;
  title: string;
  properties: Record<string, unknown>;
  graph: NativeGraph;
  subgraph?: NativeGraph;
}
interface NativeGraph {
  id: string;
  _nodes: NativeNode[];
  subgraphs: Map<string, NativeGraph>;
  add(node: NativeNode): void;
  convertToSubgraph(nodes: Set<NativeNode>): { node: NativeNode; subgraph: NativeGraph };
}
interface Clipboard {
  nodes: Record<string, unknown>[];
  subgraphs: { id: string; nodes: Record<string, unknown>[] }[];
}
interface NativeHost {
  graph: NativeGraph;
  canvas: {
    graph: NativeGraph;
    selectedItems: Set<NativeNode>;
    selectItems(nodes: NativeNode[]): void;
    _serializeItems(items: NativeNode[]): Clipboard;
    _deserializeItems(data: Clipboard, options: { position: number[] }): unknown;
  };
  extensions: {
    name: string;
    getCanvasMenuItems?(canvas: object): { content: string; callback(): unknown }[];
  }[];
}
type AuthorAction = 'selection' | 'empty' | 'subgraph';
async function authorSelected(page: Page, mode: AuthorAction = 'selection') {
  await waitForWorkflowRestore(page);
  await setting(page, 'Comfy.VueNodes.Enabled', true);
  await loadWorkflow(page);
  await selectOnlyWorkflowNode(page, true);
  const toolbar = page.getByTestId('selection-toolbox');
  await expect(
    toolbar,
    'The native toolbox was mounted for the selected ordinary swatch',
  ).toBeVisible();
  return page.evaluate(async (mode) => {
    const { app } = await import('/scripts/app.js');
    const host = app as unknown as NativeHost;
    const root = host.graph,
      canvas = host.canvas,
      source = root._nodes[0];
    if (!source) throw new Error('Missing the ordinary swatch in the installed graph');
    if (mode === 'subgraph') {
      const converted = root.convertToSubgraph(new Set([source]));
      canvas.selectItems([converted.node]);
    }
    const before = [...canvas.selectedItems].map((n) => n.title);
    const menu = host.extensions.find((e) => e.name === 'SugarCubes.UI')?.getCanvasMenuItems;
    if (!menu) throw new Error('The native canvas menu did not register the Cube authoring hook');
    const actions = () => menu(canvas);
    const command = {
      selection: 'Create SugarCube from Selection',
      empty: 'Create Empty SugarCube',
      subgraph: 'Convert Selected Subgraph to SugarCube',
    }[mode];
    const action = actions().find((a) => a.content === command);
    if (!action)
      throw new Error('The installed selection did not enable its Cube authoring command');
    await action.callback();
    const drafts = root._nodes.filter((n) => n.properties?.sugarcubes_kind === 'cube_draft');
    const cube = drafts[0],
      definition = cube?.subgraph;
    return {
      before,
      selected: [...canvas.selectedItems].map((n) => n.title),
      actions: actions().map((a) => a.content),
      draftCount: drafts.length,
      rootNodes: root._nodes.map((n) => n.title),
      sourceAtRoot: root._nodes.includes(source),
      rootRetained: host.graph === root && canvas.graph === root,
      cubeAtRoot: cube?.graph === root,
      registered: !!definition && root.subgraphs.get(definition.id) === definition,
      sameType: cube?.type === definition?.id,
      children: definition?._nodes.map((n) => [n.type, n.title]),
      childrenOwned: definition?._nodes.every((n) => n.graph === definition),
    };
  }, mode);
}
for (const subject of ['definition', 'selection'] as const) {
  test(
    subject + ' after native Cube authoring from a selected image reflects the installed graph',
    async ({ loaded: page }, info) => {
      const observed = await authorSelected(page);
      await info.attach('measured-host-state', {
        contentType: 'application/json',
        body: JSON.stringify(
          observed.draftCount
            ? observed
            : {
                ...observed,
                unreachedBehaviors: [subject === 'definition' ? 'S77' : 'S97'],
                stage:
                  'The registered Create SugarCube from Selection command returned without a draft for the selected native image',
              },
        ),
      });
      if (subject === 'definition') {
        expect(
          observed,
          'S77: the original root owns one Cube whose exact native definition is registered by type, and the definition owns the converted image',
        ).toMatchObject({
          before: ['Compatibility swatch'],
          rootRetained: true,
          draftCount: 1,
          sourceAtRoot: false,
          cubeAtRoot: true,
          registered: true,
          sameType: true,
          childrenOwned: true,
          children: [['EmptyImage', 'Compatibility swatch']],
        });
      } else {
        expect(
          observed,
          'S97: conversion clears the original selection and withdraws its selection-dependent authoring action',
        ).toMatchObject({
          before: ['Compatibility swatch'],
          draftCount: 1,
          selected: [],
          actions: ['Create Empty SugarCube'],
        });
        await expect(
          page.getByTestId('selection-toolbox'),
          'S97: the native toolbar stops displaying actions for the converted selection',
        ).toBeHidden();
      }
    },
  );
}

test('empty Cube authoring registers its exact native definition and preserves the existing graph', async ({
  loaded: page,
}, info) => {
  const actual = await authorSelected(page, 'empty');
  await info.attach('measured-host-state', {
    contentType: 'application/json',
    body: JSON.stringify(actual),
  });
  expect(
    actual,
    'S77: the displayed root retains the original swatch and owns one empty draft whose type resolves to its exact native definition',
  ).toMatchObject({
    before: ['Compatibility swatch'],
    draftCount: 1,
    sourceAtRoot: true,
    rootRetained: true,
    cubeAtRoot: true,
    registered: true,
    sameType: true,
    children: [],
  });
});

test('converting a selected native subgraph withdraws its selection-dependent actions', async ({
  loaded: page,
}, info) => {
  const actual = await authorSelected(page, 'subgraph');
  await info.attach('measured-host-state', {
    contentType: 'application/json',
    body: JSON.stringify(
      actual.draftCount
        ? actual
        : {
            ...actual,
            unreachedBehaviors: ['S97'],
            stage: 'The native subgraph conversion command did not produce a draft',
          },
    ),
  });
  expect(
    actual,
    'S97: conversion clears the previous native selection and commands after registering its draft',
  ).toMatchObject({
    draftCount: 1,
    rootRetained: true,
    registered: true,
    selected: [],
    actions: ['Create Empty SugarCube'],
  });
  await expect(
    page.getByTestId('selection-toolbox'),
    'S97: the converted native subgraph no longer has a selection toolbar',
  ).toBeHidden();
});

test('the native clone path rejects a Cube buried in an ordinary copied definition and permits the ordinary clone', async ({
  loaded: page,
}, info) => {
  await waitForWorkflowRestore(page);
  await importIntoBlank(page, 'use "Artificial-Sweetener/Base-Cubes/Compatibility.cube" as Swatch');
  const observed = await page.evaluate(async () => {
    const { app } = await import('/scripts/app.js');
    const host = app as unknown as NativeHost;
    const root = host.graph,
      canvas = host.canvas,
      cube = root._nodes.find((n) => n.title === 'Swatch')!;
    const factory = Reflect.get(window, 'LiteGraph') as unknown as {
      createNode(name: string): NativeNode;
    };
    const source = factory.createNode('EmptyImage');
    source.title = 'Clone witness';
    root.add(source);
    const ordinary = root.convertToSubgraph(new Set([source])).node;
    const clean = canvas._serializeItems([ordinary]),
      nested = canvas._serializeItems([cube]);
    const buried = structuredClone(clean),
      container = buried.subgraphs.find((d) => d.id === ordinary.type);
    if (!container || !nested.nodes.length || !nested.subgraphs.length)
      throw new Error('The native clone serializer must provide both installed definitions');
    container.nodes.push({ ...nested.nodes[0], id: 8901 });
    buried.subgraphs.push(...nested.subgraphs);
    const snapshot = () => ({
      root: root._nodes.map((n) => [n.id, n.type, n.title]),
      definitions: [...root.subgraphs].map(([id, d]) => [
        id,
        d._nodes.map((n) => [n.id, n.type, n.title]),
      ]),
    });
    const before = snapshot();
    let rejection: string | null = null;
    try {
      canvas._deserializeItems(buried, { position: [450, 450] });
    } catch (error) {
      rejection = String(error);
    }
    const afterRejected = snapshot();
    canvas._deserializeItems(clean, { position: [670, 450] });
    const added = root._nodes.filter((n) => n !== ordinary && n !== cube);
    return {
      before,
      afterRejected,
      rejection,
      added: added.map((n) => ({
        ownsDefinition: !!n.subgraph && root.subgraphs.get(n.type) === n.subgraph,
        children: n.subgraph?._nodes.map((n) => n.title),
      })),
      after: snapshot(),
    };
  });
  await observeInstalledBehavior(info, observed, {
    untouched: JSON.stringify(observed.afterRejected) === JSON.stringify(observed.before),
    added: observed.added,
  });
  expect(
    observed.afterRejected,
    'guard-native-clone: a buried Cube cannot alter any root node or registered native definition',
  ).toEqual(observed.before);
  expect(
    observed.added,
    'guard-native-clone: the otherwise identical ordinary clone is registered and contains the original image',
  ).toEqual([{ ownsDefinition: true, children: ['Clone witness'] }]);
});
