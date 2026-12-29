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
/** Prove every placed Cube gets nested definitions of its own. */
import { describe, expect, test } from '@jest/globals';
import { CubeSubgraphRegistrar } from '../../../frontend/comfyui/ui/cube/CubeSubgraphRegistrar.js';
import { CubeEmbeddedDefinitionStager } from '../../../frontend/comfyui/ui/cube/graph/CubeEmbeddedDefinitionStager.js';
import type { UnknownRecord } from '../../../frontend/comfyui/ui/types/common.js';

/** The nested definitions of a workflow, as Comfy keeps them. */
function workflow(refuse: (type: unknown) => boolean = () => false) {
  const held = new Map<string, UnknownRecord>();
  let next = 0;
  const definitions = new CubeEmbeddedDefinitionStager({
    registrar: new CubeSubgraphRegistrar({
      createSubgraph(data) {
        if (refuse(data.name)) return null;
        held.set(String(data.id), data);
        return data;
      },
      createNode: () => ({ widgets: [] }),
      discardSubgraph: (id) => void held.delete(id),
    }),
    createId: () => `own-${++next}`,
  });
  return { held, definitions };
}

const PAYLOAD = {
  nodes: [{ symbol: 'sampling', class_type: 'sampler-graph' }],
  subgraphs: [
    {
      id: 'sampler-graph',
      name: 'Sampler',
      nodes: [{ id: 2, type: 'Noise', mode: 0 }],
      links: [],
      groups: [],
    },
  ],
};

describe('CubeEmbeddedDefinitionStager', () => {
  test('a second copy of a Cube leaves the nested graph of the first one untouched', () => {
    const { held, definitions } = workflow();
    const first = definitions.add(PAYLOAD);
    const [node] = held.get(first.definitionIds[0]!)!.nodes as UnknownRecord[];
    node!.mode = 4;

    const second = definitions.add(PAYLOAD);

    expect(second.definitionIds).not.toEqual(first.definitionIds);
    expect(node!.mode).toBe(4);
    expect(held.get(second.definitionIds[0]!)!.nodes).toEqual([
      expect.objectContaining({ mode: 0 }),
    ]);
    // Each Cube's own node points at the definition made for that Cube.
    for (const cube of [first, second])
      expect(cube.payload.nodes?.[0]?.class_type).toBe(cube.definitionIds[0]);
    expect(PAYLOAD.nodes[0]!.class_type).toBe('sampler-graph');
  });

  test('names what could not be created, or creates nothing when all of it is required', () => {
    const { held, definitions } = workflow((name) => name === 'Refused');
    const payload = {
      ...PAYLOAD,
      subgraphs: [...PAYLOAD.subgraphs, { id: 'other', name: 'Refused', nodes: [], links: [] }],
    };

    const added = definitions.add(payload);
    expect(added.warnings).toEqual([expect.stringContaining('could not be created')]);
    expect(held.size).toBe(1);
    definitions.discard(added);
    expect(held.size).toBe(0);

    expect(() => definitions.stage(payload)).toThrow('could not be staged');
    expect(held.size).toBe(0);
  });
});
