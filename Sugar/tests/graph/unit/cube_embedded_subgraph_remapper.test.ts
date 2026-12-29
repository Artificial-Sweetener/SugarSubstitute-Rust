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
import { expect, test } from '@jest/globals';
import { remapCubeEmbeddedSubgraphs } from '../../../frontend/comfyui/ui/cube/version/CubeEmbeddedSubgraphRemapper.js';

test('isolates embedded definition IDs and every wrapper reference without mutating the artifact', () => {
  const payload = {
    nodes: [{ symbol: 'outer', class_type: 'authored-subgraph' }],
    subgraphs: [
      {
        id: 'authored-subgraph',
        nodes: [{ id: 1, type: 'nested-subgraph' }],
      },
      { id: 'nested-subgraph', nodes: [] },
    ],
  };
  const ids = ['runtime-outer', 'runtime-nested', 'node'];

  const remapped = remapCubeEmbeddedSubgraphs(payload, () => ids.shift() ?? 'unexpected');

  expect(payload.nodes[0]?.class_type).toBe('authored-subgraph');
  expect(remapped.definitionIds).toEqual(['runtime-outer', 'runtime-nested']);
  expect(remapped.payload.nodes?.[0]?.class_type).toBe('runtime-outer');
  expect(remapped.payload.subgraphs?.[0]).toMatchObject({
    id: 'runtime-outer',
    nodes: [{ id: 'node', type: 'runtime-nested' }],
  });
  expect(remapped.payload.subgraphs?.[1]?.id).toBe('runtime-nested');
});

test('gives the nodes of each copy their own identities, and every reference follows them', () => {
  const wrapper = {
    proxyWidgets: [['2', 'steps'], ['-1', 'width'], 'odd'],
    previewExposures: [{ name: 'preview', sourceNodeId: '3', sourcePreviewName: '$$preview' }],
  };
  const payload = {
    nodes: [{ symbol: 'outer', class_type: 'sampler', extras: { properties: wrapper } }],
    subgraphs: [
      {
        id: 'sampler',
        nodes: [
          { id: 2, type: 'KSampler' },
          { id: 3, type: 'inner', properties: { proxyWidgets: [['5', 'text']] } },
        ],
        links: [
          [1939, -10, 0, 2, 0, 'MODEL'],
          { id: 1940, origin_id: 2, origin_slot: 0, target_id: 3, target_slot: 0 },
        ],
        floatingLinks: [{ id: 1941, origin_id: 3, target_id: -1 }],
        widgets: [{ nodeId: 2, name: 'steps' }],
      },
      { id: 'inner', nodes: [{ id: 5, type: 'Text' }], links: [] },
    ],
  };
  let next = 0;
  const copy = () => remapCubeEmbeddedSubgraphs(payload, () => `own-${++next}`).payload;

  const [first, second] = [copy(), copy()];

  const identities = [first, second].flatMap((cube) =>
    (cube.subgraphs ?? []).flatMap((definition) =>
      (definition.nodes as { id: string }[]).map((node) => node.id),
    ),
  );
  expect(new Set(identities).size).toBe(6);
  const [sampler, inner] = first.subgraphs as { nodes: { id: string; properties?: object }[] }[];
  const [ksampler, nested] = sampler!.nodes;
  expect(sampler).toMatchObject({
    links: [
      [1939, -10, 0, ksampler!.id, 0, 'MODEL'],
      { id: 1940, origin_id: ksampler!.id, target_id: nested!.id },
    ],
    floatingLinks: [{ id: 1941, origin_id: nested!.id, target_id: -1 }],
    widgets: [{ nodeId: ksampler!.id, name: 'steps' }],
  });
  expect(nested!.properties).toEqual({ proxyWidgets: [[inner!.nodes[0]!.id, 'text']] });
  expect(first.nodes?.[0]?.extras?.properties).toEqual({
    proxyWidgets: [[ksampler!.id, 'steps'], ['-1', 'width'], 'odd'],
    previewExposures: [
      { name: 'preview', sourceNodeId: nested!.id, sourcePreviewName: '$$preview' },
    ],
  });
  expect(wrapper.proxyWidgets[0]).toEqual(['2', 'steps']);
});
