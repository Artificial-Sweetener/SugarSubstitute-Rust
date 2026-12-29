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
/** Prove definition disposal releases both Comfy registries through one host adapter. */
import { expect, jest, test } from '@jest/globals';
import {
  completeNativeCubeDefinition,
  discardNativeCubeDefinition,
} from '../../../frontend/comfyui/ui/cube/graph/NativeCubeDefinitionRegistry.js';
import type { NativeCubeSubgraph } from '../../../frontend/comfyui/ui/cube/ComfyCubeGraphBuilder.js';

test('unregisters an allocated type even when partial creation did not retain a definition entry', () => {
  const subgraphs = new Map<string, NativeCubeSubgraph>();
  const unregisterNodeType = jest.fn();
  discardNativeCubeDefinition({ subgraphs }, { unregisterNodeType }, 'allocated');
  expect(subgraphs.has('allocated')).toBe(false);
  expect(unregisterNodeType).toHaveBeenCalledWith('allocated');
});

test('preserves native cleanup failures for the enclosing mutation to report', () => {
  const unregisterNodeType = jest.fn(() => {
    throw new Error('native unregister failed');
  });
  expect(() =>
    discardNativeCubeDefinition({ subgraphs: new Map() }, { unregisterNodeType }, 'allocated'),
  ).toThrow('native unregister failed');
});

const CONTENT = {
  id: 'nested',
  nodes: [{ id: 2, type: 'KSampler' }],
  links: [{ id: 1939, origin_id: -10, origin_slot: 0, target_id: 2, target_slot: 0 }],
};

/** A definition as Comfy returned it, with the nodes and links it created itself. */
function created(content: { nodes?: unknown[]; links?: Map<number, object> }) {
  const configure = jest.fn();
  const definition = {
    _nodes: content.nodes ?? [],
    links: content.links ?? new Map(),
    configure,
  } as unknown as NativeCubeSubgraph;
  return { definition, configure };
}

test('fills a definition Comfy registered empty', () => {
  const { definition, configure } = created({});
  completeNativeCubeDefinition(definition, CONTENT);
  expect(configure).toHaveBeenCalledTimes(1);
  expect(configure).toHaveBeenCalledWith(CONTENT);
});

test.each([
  ['nodes', { nodes: [{ id: 2 }] }],
  ['only links', { links: new Map([[3951, { id: 3951, origin_id: -10, target_id: -20 }]]) }],
])('leaves a definition Comfy filled itself alone when it holds %s', (_name, content) => {
  const { definition, configure } = created(content);
  completeNativeCubeDefinition(definition, CONTENT);
  expect(configure).not.toHaveBeenCalled();
});

test('leaves a definition alone that is meant to be empty', () => {
  const { definition, configure } = created({});
  completeNativeCubeDefinition(definition, { id: 'new', nodes: [], links: [] });
  expect(configure).not.toHaveBeenCalled();
});
