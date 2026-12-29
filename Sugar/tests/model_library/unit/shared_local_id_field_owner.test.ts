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
/**
 * Prove a model field addresses only its own graph when two distinct subgraphs keep the same
 * local node ID, which no sampled ComfyUI host has yet produced live.
 */
import { expect, jest, test } from '@jest/globals';
import { comfyModelFieldOwner } from '../../../frontend/comfyui/ui/model_library/ComfyModelFieldOwner.js';
import type { ModelPickerBinding } from '../../../frontend/comfyui/ui/model_library/ModelPickerBinding.js';

const SHARED_LOCAL_ID = 241;
const CATALOG = ['north.safetensors', 'south.safetensors', 'refreshed.safetensors'];

interface SavedLoader {
  readonly id: number;
  readonly value: string;
}

interface SavedCube {
  readonly id: number;
  readonly graphId: string;
  readonly loader: SavedLoader;
}

interface LiveWidget {
  name: string;
  value: string;
  options: { values: string[] };
  callback: jest.Mock;
}

interface LiveLoader {
  id: number;
  type: string;
  widgets: LiveWidget[];
}

interface LiveGraph {
  id: string;
  _nodes: LiveLoader[];
  beforeChange: jest.Mock;
  afterChange: jest.Mock;
}

interface LiveCube {
  id: number;
  subgraph: LiveGraph;
}

interface LiveApp {
  graph: { id: string; _nodes: LiveCube[] };
}

const SAVED: readonly SavedCube[] = [
  {
    id: 1,
    graphId: 'north-definition',
    loader: { id: SHARED_LOCAL_ID, value: 'north.safetensors' },
  },
  {
    id: 2,
    graphId: 'south-definition',
    loader: { id: SHARED_LOCAL_ID, value: 'south.safetensors' },
  },
];

/** Build fresh graph objects from saved data, as ComfyUI does when it loads a workflow. */
function load(saved: readonly SavedCube[], catalog: readonly string[] = CATALOG): LiveApp {
  return {
    graph: {
      id: 'root',
      _nodes: saved.map((cube) => ({
        id: cube.id,
        subgraph: {
          id: cube.graphId,
          beforeChange: jest.fn(),
          afterChange: jest.fn(),
          _nodes: [
            {
              id: cube.loader.id,
              type: 'CheckpointLoaderSimple',
              widgets: [
                {
                  name: 'ckpt_name',
                  value: cube.loader.value,
                  options: { values: [...catalog] },
                  callback: jest.fn(),
                },
              ],
            },
          ],
        },
      })),
    },
  };
}

/** Serialize the loaded graphs back into saved data. */
function save(app: LiveApp): SavedCube[] {
  return app.graph._nodes.map((cube) => {
    const loader = cube.subgraph._nodes[0]!;
    return {
      id: cube.id,
      graphId: cube.subgraph.id,
      loader: { id: loader.id, value: loader.widgets[0]!.value },
    };
  });
}

/** Read the value each loader contributes to a prompt, keyed by its execution address. */
function promptValues(app: LiveApp): Record<string, string> {
  return Object.fromEntries(
    app.graph._nodes.map((cube) => {
      const loader = cube.subgraph._nodes[0]!;
      return [`${cube.id}:${loader.id}`, loader.widgets[0]!.value];
    }),
  );
}

function binding(nodeLocator: string): ModelPickerBinding {
  return {
    label: 'ckpt_name',
    kind: 'checkpoints',
    anchor: document.createElement('div'),
    inputName: 'ckpt_name',
    nodeLocator,
    options: [],
    readValue: () => '',
    writeValue: () => undefined,
    disabled: () => false,
    subscribe: () => () => undefined,
  };
}

function widgetOf(app: LiveApp, index: number): LiveWidget {
  return app.graph._nodes[index]!.subgraph._nodes[0]!.widgets[0]!;
}

test('the fixture keeps one local ID in two distinct subgraphs before any edit', () => {
  const app = load(SAVED);
  const [north, south] = app.graph._nodes;
  expect(north!.subgraph).not.toBe(south!.subgraph);
  expect(north!.subgraph.id).not.toBe(south!.subgraph.id);
  expect(north!.subgraph._nodes[0]!.id).toBe(SHARED_LOCAL_ID);
  expect(south!.subgraph._nodes[0]!.id).toBe(SHARED_LOCAL_ID);
});

test('a selection, a catalog refresh and a reload change only the targeted graph', () => {
  const app = load(SAVED);
  const field = comfyModelFieldOwner(
    app,
    document.createElement('div'),
    binding('north-definition:241'),
  );

  field.edit(() => field.receiver()!.writeValue('refreshed.safetensors'));
  expect(promptValues(app)).toEqual({
    '1:241': 'refreshed.safetensors',
    '2:241': 'south.safetensors',
  });
  expect(app.graph._nodes[0]!.subgraph.afterChange).toHaveBeenCalledTimes(1);
  expect(app.graph._nodes[1]!.subgraph.afterChange).not.toHaveBeenCalled();
  expect(widgetOf(app, 1).callback).not.toHaveBeenCalled();

  // The catalog refresh hands the widget new choices; the field reads them, not its first list.
  widgetOf(app, 0).options.values = ['refreshed.safetensors', 'added.safetensors'];
  expect(field.receiver()!.options).toEqual(['refreshed.safetensors', 'added.safetensors']);
  expect(widgetOf(app, 1).options.values).toEqual(CATALOG);

  // ComfyUI replaces the graph of its one application object when it loads a workflow.
  const before = { graph: app.graph };
  app.graph = load(save(app)).graph;
  // The field held across the reload addressed graphs that are gone: it no longer writes.
  expect(field.exists()).toBe(false);
  expect(field.receiver()).toBeNull();
  expect(promptValues(app)).toEqual({
    '1:241': 'refreshed.safetensors',
    '2:241': 'south.safetensors',
  });

  const reloaded = comfyModelFieldOwner(
    app,
    document.createElement('div'),
    binding('south-definition:241'),
  );
  reloaded.receiver()!.writeValue('north.safetensors');
  expect(promptValues(app)).toEqual({
    '1:241': 'refreshed.safetensors',
    '2:241': 'north.safetensors',
  });
  expect(widgetOf(app, 0).callback).not.toHaveBeenCalled();
  expect(promptValues(before)).toEqual({
    '1:241': 'refreshed.safetensors',
    '2:241': 'south.safetensors',
  });
});

test('an edit whose address names two graphs is refused before either graph is written', () => {
  // Two distinct graph objects claim the same definition ID, so the locator names both loaders.
  const app = load([SAVED[0]!, { ...SAVED[1]!, graphId: 'north-definition' }]);
  const field = comfyModelFieldOwner(
    app,
    document.createElement('div'),
    binding('north-definition:241'),
  );

  expect(field.receiver()).toBeNull();
  expect(promptValues(app)).toEqual({ '1:241': 'north.safetensors', '2:241': 'south.safetensors' });
  for (const index of [0, 1]) {
    expect(widgetOf(app, index).callback).not.toHaveBeenCalled();
    expect(app.graph._nodes[index]!.subgraph.afterChange).not.toHaveBeenCalled();
  }
});

test('a host that reassigns the duplicate keeps each field on its own loader', () => {
  // Every sampled host renumbered the second loader when the workflow loaded.
  const app = load([SAVED[0]!, { ...SAVED[1]!, loader: { id: 242, value: 'south.safetensors' } }]);
  comfyModelFieldOwner(app, document.createElement('div'), binding('south-definition:242'))
    .receiver()!
    .writeValue('refreshed.safetensors');
  expect(promptValues(app)).toEqual({
    '1:241': 'north.safetensors',
    '2:242': 'refreshed.safetensors',
  });
  expect(
    comfyModelFieldOwner(
      app,
      document.createElement('div'),
      binding('south-definition:241'),
    ).receiver(),
  ).toBeNull();
});

test('a late duplicate outside the first 2048 graphs invalidates a held receiver', () => {
  const app = load(SAVED);
  const first = app.graph._nodes[0]!;
  const other = app.graph._nodes[1]!;
  const field = comfyModelFieldOwner(
    app,
    document.createElement('div'),
    binding('north-definition:241'),
  );
  const held = field.receiver()!;
  const siblings = Array.from({ length: 2048 }, (_, i) => ({
    id: i + 3,
    subgraph: { id: String(i), _nodes: [], beforeChange: jest.fn(), afterChange: jest.fn() },
  }));
  app.graph._nodes.splice(1, 0, ...siblings, {
    ...other,
    subgraph: { ...other.subgraph, id: first.subgraph.id },
  });
  expect(() => held.writeValue('refreshed.safetensors')).toThrow(/replaced/);
  expect(first.subgraph._nodes[0]!.widgets[0]!.callback).not.toHaveBeenCalled();
  expect(other.subgraph._nodes[0]!.widgets[0]!.callback).not.toHaveBeenCalled();
});
