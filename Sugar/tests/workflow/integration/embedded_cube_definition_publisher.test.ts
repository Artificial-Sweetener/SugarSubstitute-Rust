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
/** Prove workflow-embedded definitions remain selected without catalog support. */

import { jest } from '@jest/globals';

import { CubeDefinitionStore } from '../../../frontend/comfyui/ui/graph/CubeDefinitionStore.js';
import { EmbeddedCubeDefinitionPublisher } from '../../../frontend/comfyui/ui/workflow/EmbeddedCubeDefinitionPublisher.js';

const cubeId = 'Artificial-Sweetener/Base-Cubes/SDXL/Text to Image.cube';
const cubeVersion = '1.2.0';
const definitionKey = `${cubeId}@${cubeVersion}`;

function embeddedWorkflow(nodeType = 'SimpleSyrup.SimpleLoadCheckpoint') {
  const definitionIdentity = { cube_id: cubeId, cube_version: cubeVersion };
  return {
    nodes: [
      {
        id: 7,
        type: 'definition-sdxl',
        properties: {
          sugarcubes_kind: 'cube',
          sugarcubes_cube: { ...definitionIdentity, instance_id: 'cube-1' },
        },
      },
    ],
    definitions: {
      subgraphs: [
        {
          id: 'definition-sdxl',
          nodes: [{ id: 1, type: nodeType }],
          links: [],
          extra: { sugarcubes_kind: 'cube', sugarcubes_cube: definitionIdentity },
        },
      ],
    },
  };
}

test('publishes an offline embedded definition as non-expiring authority', () => {
  const logger = { warn: jest.fn() };
  const store = new CubeDefinitionStore({ logger });
  const publisher = new EmbeddedCubeDefinitionPublisher(store);

  expect(publisher.publish(embeddedWorkflow())).toBe(1);
  expect(store.ensure({ cubeId, cubeVersion })).toMatchObject({
    authority: 'embedded',
    definitionKey,
    status: 'ready',
    expiresAt: Number.POSITIVE_INFINITY,
  });
  expect(logger.warn).not.toHaveBeenCalled();
});

test('does not let a divergent catalog response shadow embedded content', async () => {
  const api = {
    load: jest.fn(async () => ({ response: { ok: true }, data: { catalog: 'divergent' } })),
    loadRevision: jest.fn(async () => ({ response: { ok: true }, data: { catalog: 'divergent' } })),
  };
  const store = new CubeDefinitionStore({ api });
  const publisher = new EmbeddedCubeDefinitionPublisher(store);
  const workflow = embeddedWorkflow();
  publisher.publish(workflow);

  await store.loadDefinition({ cubeId, cubeVersion });

  expect(api.load).not.toHaveBeenCalled();
  expect(store.getEntry(definitionKey)).toMatchObject({
    authority: 'embedded',
    payload: workflow.definitions.subgraphs[0],
  });
});

test('releases prior workflow authority before a catalog placement', async () => {
  const catalog = { catalog: 'current' };
  const api = {
    load: jest.fn(async () => ({ response: { ok: true }, data: catalog })),
    loadRevision: jest.fn(async () => ({ response: { ok: true }, data: catalog })),
  };
  const store = new CubeDefinitionStore({ api });
  const publisher = new EmbeddedCubeDefinitionPublisher(store);
  publisher.publish(embeddedWorkflow('OldWorkflowNode'));

  publisher.publish({ nodes: [], definitions: { subgraphs: [] } });
  await store.loadDefinition({ cubeId, cubeVersion });

  expect(api.load).toHaveBeenCalledTimes(1);
  expect(store.getEntry(definitionKey)).toMatchObject({
    authority: 'catalog',
    payload: catalog,
  });
});

test('rejects a marked instance whose executable definition is absent', () => {
  const store = new CubeDefinitionStore();
  const publisher = new EmbeddedCubeDefinitionPublisher(store);
  const workflow = embeddedWorkflow();
  workflow.definitions.subgraphs = [];

  expect(() => publisher.publish(workflow)).toThrow(
    "missing embedded definition 'definition-sdxl'",
  );
});

test('recognizes a durable Cube draft without requiring catalog membership', () => {
  const store = new CubeDefinitionStore();
  const publisher = new EmbeddedCubeDefinitionPublisher(store);
  const workflow = embeddedWorkflow();
  workflow.nodes[0]!.properties.sugarcubes_kind = 'cube_draft';
  workflow.definitions.subgraphs[0]!.extra.sugarcubes_kind = 'cube_draft';

  expect(publisher.publish(workflow)).toBe(1);
  expect(store.getEntry(definitionKey)).toMatchObject({ authority: 'embedded' });
});

test('rejects a marked definition with a noncanonical claimed identity', () => {
  const publisher = new EmbeddedCubeDefinitionPublisher(new CubeDefinitionStore());
  const workflow = embeddedWorkflow();
  workflow.definitions.subgraphs[0]!.extra.sugarcubes_cube.cube_id = 'not-a-cube-id';

  expect(() => publisher.publish(workflow)).toThrow('canonical Cube id');
});

test.each(['empty', 'absent'])('keeps %s draft identity local to the graph', (form) => {
  const store = new CubeDefinitionStore();
  const publisher = new EmbeddedCubeDefinitionPublisher(store);
  publisher.publish(embeddedWorkflow());
  const workflow = embeddedWorkflow();
  const node = workflow.nodes[0]!.properties;
  const definition = workflow.definitions.subgraphs[0]!.extra;
  for (const record of [node, definition]) {
    record.sugarcubes_kind = 'cube_draft';
    for (const key of ['cube_id', 'cube_version'] as const) {
      if (form === 'absent') Reflect.deleteProperty(record.sugarcubes_cube, key);
      else record.sugarcubes_cube[key] = '';
    }
  }
  expect(publisher.publish(workflow)).toBe(0);
  expect(store.getEntry(definitionKey)?.authority).not.toBe('embedded');
  node.sugarcubes_kind = 'cube';
  expect(() => publisher.publish(workflow)).toThrow('disagrees');
  node.sugarcubes_kind = 'cube_draft';
  Object.assign(definition.sugarcubes_cube, { cube_id: 7 });
  expect(() => publisher.publish(workflow)).toThrow();
});

test('retains a historical Blueprint as ordinary data beside an embedded Cube', () => {
  const publisher = new EmbeddedCubeDefinitionPublisher(new CubeDefinitionStore());
  const workflow = embeddedWorkflow();
  const legacy = { ...workflow.nodes[0]!, id: 12, type: 'SubgraphBlueprint.Historical' };
  workflow.nodes.push(legacy);
  const before = JSON.stringify(workflow);
  expect(publisher.publish(workflow)).toBe(1);
  expect(JSON.stringify(workflow)).toBe(before);
  expect(publisher.publish({ nodes: [legacy] })).toBe(0);
  expect(() => publisher.publish({ nodes: [{ ...legacy, type: 'SubgraphBlueprint.' }] })).toThrow(
    'missing embedded definition',
  );
});
