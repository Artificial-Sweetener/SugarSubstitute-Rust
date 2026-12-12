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
/** Prove what a compiled project script hands the page, and what the page keeps for its writer. */
import { expect, test } from '@jest/globals';
import {
  carryScriptComposition,
  applyScriptOutputChoices,
  readImportedScriptRelations,
} from '../../../frontend/comfyui/ui/workflow/ImportedScriptState.js';

const endpoint = (instance: string, symbol: string, input: string) => ({
  instance_id: instance,
  node_symbol: symbol,
  input_name: input,
});
const field = (instance: string, symbol: string, input: string) =>
  JSON.stringify([JSON.stringify(['cube', instance, symbol]), input]);

const compiled = {
  nodes: [
    { properties: { sugarcubes_cube: { instance_id: 'first' } } },
    { properties: { sugarcubes_cube: { instance_id: 'second' }, sugarcubes_save_outputs: false } },
  ],
  extra: {
    sugarcubes_composition: {
      schema_version: 1,
      field_annotations: [{ namespace: 'substitute.model_asset', payload: { sha256: 'AB' } }],
      value_relations: [
        {
          kind: 'global_override',
          key: 'seed',
          value: 7,
          targets: [endpoint('first', 'ksampler', 'seed'), endpoint('second', 'ksampler', 'seed')],
        },
        { kind: 'global_override', key: 'unreadable', value: { nested: true }, targets: [] },
        {
          kind: 'field_link',
          source: endpoint('first', 'prompt', 'value'),
          targets: [endpoint('second', 'prompt', 'value')],
          own_value: 'kept text',
        },
        {
          kind: 'field_link',
          source: endpoint('first', 'negative', 'value'),
          targets: [endpoint('second', 'negative', 'value')],
        },
      ],
      script_state: {
        fixed_seed_overrides: ['seed', 4],
        fixed_seed_fields: [endpoint('first', 'ksampler', 'seed'), 'unreadable'],
        authored_fields: [endpoint('first', 'ksampler', 'cfg')],
      },
    },
  },
};

test('a compiled script hands over its overrides, own values and fixed seeds', () => {
  expect(readImportedScriptRelations(compiled)).toEqual({
    overrides: [{ key: 'seed', value: 7 }],
    fixedSeedOverrides: ['seed'],
    fixedSeedFields: [field('first', 'ksampler', 'seed')],
    ownValues: [{ field: field('second', 'prompt', 'value'), value: 'kept text' }],
  });
  expect(readImportedScriptRelations({})).toEqual({
    overrides: [],
    fixedSeedOverrides: [],
    fixedSeedFields: [],
    ownValues: [],
  });
});

test('the workflow keeps what the script writer reads beside the page own records', () => {
  const exact = { kind: 'exact_integer', digits: '9007199254740993', targets: [] };
  const root = {
    extra: { other: 1, sugarcubes_composition: { schema_version: 1, value_relations: [exact] } },
  };
  carryScriptComposition(root, compiled);
  expect(root.extra).toEqual({
    other: 1,
    sugarcubes_composition: {
      schema_version: 1,
      value_relations: [exact],
      field_annotations: compiled.extra.sugarcubes_composition.field_annotations,
      script_state: compiled.extra.sugarcubes_composition.script_state,
    },
  });
  const untouched = { extra: { other: 1 } };
  carryScriptComposition(untouched, { extra: {} });
  expect(untouched).toEqual({ extra: { other: 1 } });
});

test('Cubes a script says are not saved are marked so on the workflow', () => {
  const first = {
    properties: { sugarcubes_cube: { instance_id: 'first' } } as Record<string, unknown>,
  };
  const second = {
    properties: { sugarcubes_cube: { instance_id: 'second' } } as Record<string, unknown>,
  };
  applyScriptOutputChoices({ _nodes: [first, second] }, ['second'], ['first']);
  expect(first.properties.sugarcubes_publish_outputs).toBe(false);
  expect(second.properties.sugarcubes_publish_outputs).toBeUndefined();
  expect(first.properties.sugarcubes_save_outputs).toBeUndefined();
  expect(second.properties.sugarcubes_save_outputs).toBe(false);
});

test('script output flags consult public nodes only when the native collection is nullish', () => {
  for (const [native, usesPublic] of [
    [undefined, true],
    [null, true],
    [[], false],
    [false, false],
  ] as const) {
    const properties = {
      sugarcubes_cube: { instance_id: 'second' },
      sugarcubes_save_outputs: true,
    };
    let reads = 0;
    const graph = {
      _nodes: native,
      get nodes() {
        reads++;
        return [{ properties }];
      },
    };
    applyScriptOutputChoices(graph, [], []);
    expect(reads).toBe(0);
    applyScriptOutputChoices(graph, ['second'], []);
    expect(reads).toBe(usesPublic ? 1 : 0);
    expect(properties.sugarcubes_save_outputs).toBe(!usesPublic);
  }
});

import { readImportedNodeLinks } from '../../../frontend/comfyui/ui/workflow/ImportedNodeLinks.js';
import { NativeRelationWorkflowPort } from '../../../frontend/comfyui/ui/relations/infrastructure/NativeRelationWorkflowPort.js';
import {
  cubeRelationNode,
  readCubeRelationNode,
} from '../../../frontend/comfyui/ui/relations/domain/RelationKeys.js';

test('accepts old JSON ids containing punctuation and rejects incomplete or extra segments', () => {
  expect(readCubeRelationNode(cubeRelationNode('a:b', 'n,"[]'))).toEqual({
    instance: 'a:b',
    symbol: 'n,"[]',
  });
  for (const id of [
    'bad',
    '[]',
    '["cube","","node"]',
    '["cube",3,"node"]',
    '["cube","instance"," "]',
    '["cube","instance","node",1]',
  ])
    expect(readCubeRelationNode(id)).toBeNull();
});

test('migrates legacy state once, retaining exact integers, then respects edited independence', () => {
  const exact = {
    kind: 'exact_integer',
    digits: '9007199254740993',
    targets: [endpoint('first', 'ksampler', 'seed')],
  };
  const graph = {
    extra: {
      sugarcubes_composition: {
        ...compiled.extra.sugarcubes_composition,
        value_relations: [...compiled.extra.sugarcubes_composition.value_relations, exact],
      },
    },
  };
  const port = new NativeRelationWorkflowPort(
    () => graph,
    document,
    console,
    () => null,
  );
  const state = port.load();
  const second = cubeRelationNode('second', 'prompt');
  expect(state.nodeLinks[second]).toBe(cubeRelationNode('first', 'prompt'));
  expect(state.locals[field('second', 'prompt', 'value')]).toBe('kept text');
  expect(state.overrides.seed).toEqual({ enabled: true, seedMode: 'fixed', value: 7 });
  state.nodeLinks[second] = null;
  state.overrides.seed!.enabled = false;
  port.save(state);
  expect(graph.extra.sugarcubes_composition.value_relations).toEqual([exact]);
  expect(port.load()).toEqual(state);
  const dual = { extra: { ...compiled.extra, sugarcubes_relations: state } };
  expect(readImportedNodeLinks(dual)?.some((link) => link.target === second)).toBe(false);
  expect(readImportedScriptRelations(dual).overrides).toEqual([]);
});

test('a relation edit keeps the shared graph extra and detaches its saved values', () => {
  const shared = { custom_pack: { label: 'keep' } };
  const graph = { extra: shared };
  const port = new NativeRelationWorkflowPort(
    () => graph,
    document,
    console,
    () => null,
  );
  const state = port.load();
  state.localNodeModes['active-node'] = 4;
  port.save(state);
  state.localNodeModes['active-node'] = 0;
  expect(graph.extra).toBe(shared);
  expect(port.load().localNodeModes['active-node']).toBe(4);
});
