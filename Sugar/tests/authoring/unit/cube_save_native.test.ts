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
/** Verify native Cube save descriptors and persisted surface state. */

import { jest, test, expect } from '@jest/globals';
import { CubeSaveService } from '../../../frontend/comfyui/ui/save/CubeSaveService.js';
import type { NativeCubeSubgraph } from '../../../frontend/comfyui/ui/cube/ComfyCubeGraphBuilder.js';
import { ComfyCubeSaveAdapter } from '../../../frontend/comfyui/ui/cube/node/ComfyCubeSaveAdapter.js';
import type { CubeNode } from '../../../frontend/comfyui/ui/cube/node/ComfyCubeNodeFactory.js';
import { CubeSaveSourceCatalog } from '../../../frontend/comfyui/ui/save/CubeSaveSourceCatalog.js';
import { CubeNodeCatalog } from '../../../frontend/comfyui/ui/cube/node/CubeNodeCatalog.js';
import type { ComfyApplication, ComfyGraph } from '../../../frontend/comfyui/ui/types/graph.js';
import type { UnknownRecord } from '../../../frontend/comfyui/ui/types/common.js';

function saveFixture() {
  let generation = 0;
  const reconcile = jest.fn(async () => ({ cubeIds: [cubeId], entries: [] }));
  const invalidate = jest.fn(async () => undefined);
  const cubeId = 'local/personal/Detailer.cube';
  const definitionId = '11111111-1111-4111-8111-111111111111';
  const definition = {
    id: definitionId,
    name: 'Cube: Detailer',
    _nodes: [],
    inputs: [],
    outputs: [],
    inputNode: {},
    outputNode: {},
  } as unknown as NativeCubeSubgraph;
  const nodes = new CubeNodeCatalog();
  const cubeNode: CubeNode = {
    id: 'root-node-1',
    type: definition.id,
    subgraph: definition,
    title: 'Detailer',
    pos: [100, 120],
    size: [840, 520],
    properties: {
      sugarcubes_kind: 'cube',
      sugarcubes_cube: {
        cube_id: cubeId,
        default_alias: 'Detailer',
        instance_id: 'instance-1',
        cube_version: '1.0.0',
        cube_revision_ref: 'WORKTREE',
        description: 'Native save description',
        model_requirements: { schemaVersion: 1, architecture: 'SDXL', family: 'Illustrious' },
      },
      sugarcubes_surface: {
        schema: 1,
        revealed: false,
        selected_output: 'image',
      },
    },
    inputs: [],
    outputs: [],
    isSubgraphNode: () => true,
    connect() {},
    serialize: () => ({}),
  };
  nodes.add(cubeNode);
  const graph: ComfyGraph = { _nodes: [cubeNode], _groups: [], links: {} };
  const sources = new CubeSaveSourceCatalog({
    cubeNodeSave: new ComfyCubeSaveAdapter({ getCatalog: () => nodes }),
  });
  expect(sources.buildIndex(graph, null).get(cubeId)).toHaveLength(1);
  nodes.remove('instance-1');
  expect(sources.buildIndex(graph, null).size).toBe(0);
  nodes.replace([cubeNode]);
  expect(sources.buildIndex(graph, null).get(cubeId)).toHaveLength(1);
  const workflow: UnknownRecord = {
    version: 1,
    nodes: [{ id: 'root-node-1', type: definitionId }],
    links: [],
    groups: [],
    definitions: {
      subgraphs: [{ id: definitionId, nodes: [], links: [] }],
    },
    extra: {
      sugarcubes_containers: {
        schema: 1,
        items: [
          {
            id: 'instance-1',
            definition_id: definitionId,
            title: 'Detailer',
            pos: [100, 120],
            size: [840, 520],
          },
        ],
        links: [],
      },
    },
  };
  const app: ComfyApplication = {
    graph,
    graphToPrompt: () => ({
      output: {},
      workflow,
    }),
  };
  const requests: UnknownRecord[] = [];
  const saveImplementation = jest.fn(async (body: BodyInit | null) => {
    if (typeof body !== 'string') throw new Error('Expected serialized save body');
    requests.push(JSON.parse(body) as UnknownRecord);
    return {
      response: { ok: true, status: 200, statusText: '' },
      data: { saved: [{ cube_id: cubeId }] },
    };
  });
  const service = new CubeSaveService({
    captureWorkflow: () => {
      const start = generation;
      return () => generation === start;
    },
    catalogInvalidator: { invalidate },
    adapter: { getApp: () => app, getConsole: () => console },
    api: { saveImplementation },

    libraryCatalog: {
      getCubes: () => [{ cube_id: cubeId, name: 'Detailer', is_writable: true }],
    },
    cubeNodeSave: new ComfyCubeSaveAdapter({ getCatalog: () => nodes }),
    saveReconciler: { reconcile },
  });

  return {
    service,
    cubeId,
    definitionId,
    workflow,
    requests,
    saveImplementation,
    app,
    graph,
    reconcile,
    invalidate,
    retire: () => {
      generation++;
    },
  };
}

test('saves one semantic Cube through its native definition and real node', async () => {
  const { service, cubeId, definitionId, requests, saveImplementation } = saveFixture();
  const outcome = await service.save({ cubeIds: [cubeId] });

  expect(saveImplementation).toHaveBeenCalledTimes(1);
  expect(outcome).toEqual({ status: 'saved', savedCubeIds: [cubeId] });
  const savedRequest = requests[0];
  const cubes = Array.isArray(savedRequest?.cubes) ? savedRequest.cubes : [];
  expect(cubes).toEqual([
    expect.objectContaining({
      cube_id: cubeId,
      definition_id: definitionId,
      instance_node_ids: ['root-node-1'],
      description: 'Native save description',
      metadata: expect.objectContaining({
        model_requirements: { schemaVersion: 1, architecture: 'SDXL', family: 'Illustrious' },
        surface_size: [840, 520],
        surface_state: {
          schema: 1,
          revealed: false,
          selected_output: 'image',
        },
      }),
    }),
  ]);
});

test.each(['before prompt', 'during prompt', 'same root reconfigured', 'after submit'])(
  'a workflow replacement %s cannot transfer the save to another graph',
  async (point) => {
    const {
      app,
      service,
      workflow,
      cubeId,
      saveImplementation,
      requests,
      reconcile,
      invalidate,
      retire,
    } = saveFixture();
    let release!: () => void;
    const held = new Promise<void>((resolve) => {
      release = resolve;
    });
    let signal!: () => void;
    const pending = new Promise<void>((resolve) => {
      signal = resolve;
    });
    const prompt = jest.fn(async () => {
      if (point === 'during prompt' || point === 'same root reconfigured') {
        signal();
        await held;
      }
      return { output: {}, workflow };
    });
    app.graphToPrompt = prompt;
    if (point === 'after submit') {
      const send = saveImplementation.getMockImplementation()!;
      saveImplementation.mockImplementationOnce(async (body) => {
        signal();
        await held;
        return send(body);
      });
    }
    const saving = service.save({ cubeIds: [cubeId] });
    if (point !== 'before prompt') await pending;
    if (point === 'same root reconfigured') retire();
    else app.graph = { _nodes: [], _groups: [], links: {} };
    release();
    const result = await saving;
    expect(reconcile).not.toHaveBeenCalled();
    expect(prompt).toHaveBeenCalledTimes(point === 'before prompt' ? 0 : 1);
    const submitted = point === 'after submit';
    expect(requests).toHaveLength(submitted ? 1 : 0);
    expect(invalidate).toHaveBeenCalledTimes(submitted ? 1 : 0);
    expect(result).toEqual(
      submitted
        ? { status: 'saved', savedCubeIds: [cubeId] }
        : { status: 'cancelled', savedCubeIds: [] },
    );
  },
);
