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
//    SugarCubes - composable workflow units for ComfyUI
//    Copyright (C) 2026  Artificial Sweetener and contributors
/** Verify browser request projection for authoritative Cube execution. */

import { jest } from '@jest/globals';
import { CubeDirectExecutionService } from '../../../frontend/comfyui/ui/cube/execution/CubeDirectExecutionService.js';
import type { CubeExecutionApiClient } from '../../../frontend/comfyui/ui/cube/execution/CubeExecutionApiClient.js';
import type { ComfyGraph } from '../../../frontend/comfyui/ui/types/graph.js';
import type { ProximityMatch } from '../../../frontend/comfyui/ui/overlays/proximity/ProximityModel.js';
import { cubeStackView } from '../../../frontend/comfyui/ui/cube/chain/CubeStackView.js';

test('serializes embedded workflow state and sends the stack the page shows', async () => {
  const queue = jest.fn(async () => ({ accepted: true }));
  const acceptedMatches: ProximityMatch[] = [];
  const source = cube('cube-a', ['output.image'], []);
  const target = cube('cube-b', [], ['input.image']);
  const graph = {
    _nodes: [source, target],
    _subgraphs: new Map(),
    serialize: () => {
      acceptedMatches.length = 0;
      return { nodes: [], definitions: { subgraphs: [] } };
    },
  } as unknown as ComfyGraph;
  const match = {
    outputCube: 'source-definition-id',
    inputCube: 'target-definition-id',
    outputInstanceId: 'cube-a',
    outputBinding: 'output.image',
    inputInstanceId: 'cube-b',
    inputBinding: 'input.image',
    outputSlot: 0,
    inputSlot: 0,
  } as unknown as ProximityMatch;
  acceptedMatches.push(match);
  const service = new CubeDirectExecutionService({
    client: { queue } as unknown as CubeExecutionApiClient,
    hostApi: {
      clientId: 'host-client',
      authToken: 'secret-token',
      apiKey: 'secret-key',
    },
    getGraph: () => graph,
    getStack: () => cubeStackView(['cube-a', 'cube-b'], acceptedMatches),
  });

  await service.queue(
    7,
    {
      extra_data: { caller: 'test' },
    },
    {
      partialExecutionTargets: ['cube-b'],
      previewMethod: 'latent2rgb',
    },
  );

  expect(queue).toHaveBeenCalledWith(
    expect.objectContaining({
      schema_version: 1,
      proximity_connections: [
        {
          source_instance_id: 'cube-a',
          source_binding: 'output.image',
          target_instance_id: 'cube-b',
          target_binding: 'input.image',
        },
      ],
      queue: expect.objectContaining({
        client_id: 'host-client',
        front: false,
        number: 7,
        partial_execution_targets: ['cube-b'],
      }),
      extra_data: expect.objectContaining({
        caller: 'test',
        comfy_usage_source: 'comfyui-frontend',
        extra_pnginfo: { workflow: expect.any(Object) },
        auth_token_comfy_org: 'secret-token',
        api_key_comfy_org: 'secret-key',
        preview_method: 'latent2rgb',
        sugarcubes_stack: {
          order: ['cube-a', 'cube-b'],
          proximity_connections: [
            {
              source_instance_id: 'cube-a',
              source_binding: 'output.image',
              target_instance_id: 'cube-b',
              target_binding: 'input.image',
            },
          ],
        },
      }),
    }),
  );
});

test('claims only persisted Cube workflows and leaves Substitute requests untouched', () => {
  const service = new CubeDirectExecutionService({
    client: {} as CubeExecutionApiClient,
    getGraph: () => null,
    getStack: () => null,
  });
  const cubeWorkflow = {
    workflow: {
      nodes: [{ properties: { sugarcubes_kind: 'cube' } }],
    },
  };

  expect(service.owns(cubeWorkflow)).toBe(true);
  expect(service.owns({ workflow: { nodes: [] } })).toBe(false);
  expect(
    service.owns({
      ...cubeWorkflow,
      extra_data: { substitute: { execution: true } },
    }),
  ).toBe(false);
});

test('forwards frozen prepared mask assets through the normal direct execution request', async () => {
  const queue = jest.fn(async () => ({ accepted: true }));
  const asset = {
    nodePath: 'cube:mask',
    classType: 'LoadImageMask',
    field: 'image',
    file: 'original.png',
    slot: 0,
    kind: 'mask' as const,
    preparedFile: 'sugarcubes/sources/source-00000000-0000-0000-0000-000000000001.png',
  };
  const graph = { _nodes: [], serialize: () => ({ nodes: [] }) } as unknown as ComfyGraph;
  const service = new CubeDirectExecutionService({
    client: { queue } as unknown as CubeExecutionApiClient,
    getGraph: () => graph,
    getStack: () => null,
    prepareInputs: async (payload) => ({ payload, preparedInputs: [asset] }),
  });
  await service.queue(0, {});
  expect(queue).toHaveBeenCalledTimes(1);
  expect(queue).toHaveBeenCalledWith(
    expect.objectContaining({
      prepared_inputs: [asset],
      workflow: expect.objectContaining({ nodes: [] }),
    }),
  );
});

/** Return a minimal native Cube surface with durable instance identity. */
function cube(instanceId: string, outputs: string[], inputs: string[]): object {
  return {
    properties: { sugarcubes_cube: { instance_id: instanceId } },
    subgraph: {
      outputs: outputs.map((name) => ({ name })),
      inputs: inputs.map((name) => ({ name })),
    },
  };
}

test('direct queue falls back to payload identity and preserves caller metadata when host values are empty', async () => {
  const queue = jest.fn(async () => ({ accepted: true }));
  const graph = { _nodes: [], serialize: () => ({ nodes: [] }) } as unknown as ComfyGraph;
  const service = new CubeDirectExecutionService({
    client: { queue } as unknown as CubeExecutionApiClient,
    hostApi: { clientId: '  ', authToken: '', apiKey: ' ' },
    getGraph: () => graph,
    getStack: () => null,
  });
  const extra = { auth_token_comfy_org: 'fixture-token', api_key_comfy_org: 'fixture-key' };
  await service.queue(
    0,
    { client_id: ' caller ', extra_data: extra },
    { previewMethod: 'default' },
  );
  expect(queue).toHaveBeenCalledWith(
    expect.objectContaining({
      queue: expect.objectContaining({ client_id: 'caller' }),
      extra_data: expect.objectContaining(extra),
    }),
  );
  expect(queue).toHaveBeenCalledWith(
    expect.objectContaining({
      extra_data: expect.not.objectContaining({ preview_method: expect.anything() }),
    }),
  );
  await service.queue(0, {});
  expect(queue).toHaveBeenLastCalledWith(
    expect.objectContaining({ queue: expect.objectContaining({ client_id: null }) }),
  );
});
