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
/** Verify picker placement delegates to validated detached construction. */

import { describe, expect, jest, test } from '@jest/globals';
import type { ComfyCubeRuntime } from '../../../frontend/comfyui/ui/cube/ComfyCubeRuntimeContract.js';
import type { CubeNode } from '../../../frontend/comfyui/ui/cube/node/ComfyCubeNodeFactory.js';
import type { CubePickerCatalogRegistry } from '../../../frontend/comfyui/ui/picker/CubePickerCatalogRegistry.js';
import type { CubePickerDescriptor } from '../../../frontend/comfyui/ui/picker/CubePickerDescriptor.js';
import { CubePickerPlacementAdapter } from '../../../frontend/comfyui/ui/picker/CubePickerPlacementAdapter.js';

const type = `SugarCubes.Cube.${'a'.repeat(64)}`;

describe('CubePickerPlacementAdapter', () => {
  test('prepares a fresh positioned payload and returns construction without graph insertion', () => {
    const node = { id: 'instance', pos: [120, 240] } as unknown as CubeNode;
    const construct = jest.fn(() => ({
      node,
      subgraph: {},
      warnings: ['construction warning'],
      internalNodeCount: 2,
    }));
    const own = { payload: { cube: {}, own: true }, definitionIds: ['own'], warnings: ['one'] };
    const add = jest.fn(() => own);
    const runtime = {
      construction: { construct },
      definitions: { add, discard: jest.fn() },
      graphScope: { assertCurrentRoot: jest.fn() },
    } as unknown as ComfyCubeRuntime;
    const cachedPayload = {
      cube: { cube_id: 'local/demo.cube', version: '1.0.0' },
      nodes: [],
      markers: [],
      connections: [],
      subgraphs: [],
      layout: { origin: [0, 0], groups: [] },
    };
    const logger = { warn: jest.fn() };
    const adapter = new CubePickerPlacementAdapter({
      registry: {
        descriptor: () => descriptor(),
        preparedPayload: () => cachedPayload,
      } as unknown as CubePickerCatalogRegistry,
      getRuntime: () => runtime,
      getLiteGraph: () => ({ createNode: jest.fn(), vueNodesMode: true }),
      getNodeRenderer: () => 'vue',
      logger,
    });

    const created = adapter.create(type, [120, 240]);

    expect(created).toBe(node);
    expect(add).toHaveBeenCalledTimes(1);
    expect(add).toHaveBeenCalledWith(
      expect.objectContaining({ layout: expect.objectContaining({ origin: [120, 240] }) }),
    );
    // The Cube is built from the copy that holds its own nested definitions.
    expect(construct).toHaveBeenCalledWith(own.payload, {
      instanceAlias: 'Demo Cube',
      position: [120, 240],
    });
    expect(cachedPayload.layout.origin).toEqual([0, 0]);
    expect(logger.warn).toHaveBeenCalledTimes(2);
  });

  test('rejects stale advertised types before mutating the runtime', () => {
    const getRuntime = jest.fn<() => ComfyCubeRuntime>();
    const adapter = new CubePickerPlacementAdapter({
      registry: {
        descriptor: () => null,
        preparedPayload: () => null,
      } as unknown as CubePickerCatalogRegistry,
      getRuntime,
      getLiteGraph: () => ({ createNode: jest.fn() }),
      getNodeRenderer: () => 'litegraph',
      logger: { warn: jest.fn() },
    });

    expect(() => adapter.create(type)).toThrow('no longer available');
    expect(getRuntime).not.toHaveBeenCalled();
  });

  test('rejects nested picker placement before definition registration or construction', () => {
    const add = jest.fn();
    const construct = jest.fn();
    const adapter = new CubePickerPlacementAdapter({
      registry: {
        descriptor: () => descriptor(),
        preparedPayload: () => ({
          cube: { cube_id: 'local/demo.cube', version: '1.0.0' },
          nodes: [],
          markers: [],
          connections: [],
          subgraphs: [],
          layout: { origin: [0, 0], groups: [] },
        }),
      } as unknown as CubePickerCatalogRegistry,
      getRuntime: () =>
        ({
          graphScope: {
            assertCurrentRoot: () => {
              throw new Error('SugarCubes can only be placed on the top-level workflow.');
            },
          },
          construction: { construct },
          definitions: { add },
        }) as unknown as ComfyCubeRuntime,
      getLiteGraph: () => ({ createNode: jest.fn() }),
      getNodeRenderer: () => 'litegraph',
      logger: { warn: jest.fn() },
    });

    expect(() => adapter.create(type)).toThrow('top-level workflow');
    expect(add).not.toHaveBeenCalled();
    expect(construct).not.toHaveBeenCalled();
  });
});

/** Build the catalog descriptor required by placement identity. */
function descriptor(): CubePickerDescriptor {
  return {
    key: 'a'.repeat(64),
    cubeId: 'local/demo.cube',
    version: '1.0.0',
    contentHash: '',
    displayName: 'Demo Cube',
    description: '',
    searchTerms: [],
    targetModel: '',
    supportedModels: [],
    requiredCustomNodes: [],
    source: {},
    inputs: [],
    outputs: [],
  };
}
