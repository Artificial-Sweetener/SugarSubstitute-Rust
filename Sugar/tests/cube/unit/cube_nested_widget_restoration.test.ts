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
/** Prove nested instance values survive host migration without changing shared defaults. */
import { expect, test } from '@jest/globals';
import { CubeNestedWidgetRestoration } from '../../../frontend/comfyui/ui/cube/CubeNestedWidgetRestoration.js';
import { CubeWorkflowPreconfiguration } from '../../../frontend/comfyui/ui/cube/CubeWorkflowPreconfiguration.js';
import { CubeSerializedWidgetRehydrator } from '../../../frontend/comfyui/ui/cube/CubeSerializedWidgetRehydrator.js';

test('preserves nested values while their host definitions are unavailable during graph teardown', () => {
  const node = {
    id: 'one',
    type: 'nested',
    inputs: [{ widget: { name: 'value' } }],
    widgets_values: [1.8],
  };
  const workflow = {
    definitions: {
      subgraphs: [
        { id: 'cube', extra: { sugarcubes_kind: 'cube' }, nodes: [node] },
        { id: 'nested', nodes: [] },
      ],
    },
  };
  const rehydrator = new CubeSerializedWidgetRehydrator(() => ({ widgets: [] }));
  expect(rehydrator.prepare(workflow)).toBe(2);
  expect(node.widgets_values).toEqual([1.8]);
  const live = { id: 'one', widgets: [{ name: 'value', value: 1.5 }] };
  rehydrator.restore({ subgraphs: new Map([['cube', { _nodes: [live] }]]) });
  expect(live.widgets[0]?.value).toBe(1.8);
});

test('restores each promoted instance by identity once and keeps other graphs unchanged', () => {
  const restoration = new CubeNestedWidgetRestoration();
  const first = { id: 'one', widgets: [{ name: 'value', value: 1.5 }] };
  const second = { id: 'two', widgets: [{ name: 'value', value: 1.5 }] };
  const inner = { id: 'default', widgets: [{ name: 'value', value: 1.5 }] };
  restoration.capture(
    {
      id: 'cube',
      nodes: [
        {
          id: 'one',
          type: 'nested',
          inputs: [{ widget: { name: 'value' } }],
          widgets_values: [1.8],
        },
        {
          id: 'two',
          type: 'nested',
          inputs: [{ widget: { name: 'value' } }],
          widgets_values: [2.1],
        },
        { id: 'ordinary', type: 'other', widgets_values: [99] },
      ],
    },
    new Set(['nested']),
    () => null,
  );
  const graph = {
    subgraphs: new Map([
      ['cube', { _nodes: [first, second] }],
      ['nested', { _nodes: [inner] }],
    ]),
  };
  restoration.restore(graph);
  expect(first.widgets[0]?.value).toBe(1.8);
  expect(second.widgets[0]?.value).toBe(2.1);
  expect(inner.widgets[0]?.value).toBe(1.5);
  first.widgets[0]!.value = 3;
  restoration.restore(graph);
  expect(first.widgets[0]?.value).toBe(3);
});

test('drops unfinished and unavailable hydration without applying stale workflow values', () => {
  const restoration = new CubeNestedWidgetRestoration();
  const definition = {
    id: 'cube',
    nodes: [{ id: 'one', type: 'nested', widgets_values: [1.8] }],
  };
  restoration.capture(definition, new Set(['nested']), () => null);
  restoration.capture(definition, new Set(['nested']), () => ({ widgets: [] }));
  restoration.restore(null);
  const node = { id: 'one', widgets: [{ name: 'value', value: 1.5 }] };
  restoration.capture(definition, new Set(['nested']), () => node);
  restoration.reset();
  restoration.restore({ _subgraphs: new Map([['cube', { _nodes: [node] }]]) });
  expect(node.widgets[0]?.value).toBe(1.5);
});

test('a conflicting subgraph boundary never reorders any saved field before rejection', () => {
  const node = (id: string | number, width: number) => ({
    id,
    type: 'EmptyLatentImage',
    inputs: [
      { name: 'width', link: 273, widget: { name: 'width' } },
      { name: 'batch_size', widget: { name: 'batch_size' } },
    ],
    widgets_values: [width, 4],
  });
  const link = {
    id: 273,
    origin_id: -10,
    origin_slot: 0,
    target_id: 146,
    target_slot: 0,
    type: 'INT',
  };
  const conflicting = { ...link, id: '273', target_id: 147 };
  const make = (id: string) => ({
    id,
    extra: { sugarcubes_kind: 'cube' },
    nodes: [node(146, 768)],
    links: [link],
  });
  const loader = new CubeSerializedWidgetRehydrator(() => ({
    widgets: [
      { name: 'batch_size', value: 1 },
      { name: 'width', value: 1024 },
    ],
  }));
  for (const damaged of [
    { ...make('other'), links: [link, conflicting], nodes: [node(146, 768), node(147, 832)] },
    { ...make('other'), links: [conflicting, link], nodes: [node(146, 768), node(147, 832)] },
    { ...make('other'), nodes: [node(146, 768), node('146', 832)] },
    make('first'),
  ]) {
    const workflow = { definitions: { subgraphs: [make('first'), damaged] } };
    const saved = JSON.stringify(workflow);
    expect(() => loader.prepare(workflow)).toThrow(/ambiguous|conflicting/i);
    expect(JSON.stringify(workflow)).toBe(saved);
  }
  const first = make('first');
  const second = { ...make('second'), nodes: [node('146', 832)], links: [{ ...link, id: '273' }] };
  expect(loader.prepare({ definitions: { subgraphs: [first, second] } })).toBe(2);
  expect(first.nodes[0]?.widgets_values).toEqual([4, 768]);
  expect(second.nodes[0]?.widgets_values).toEqual([4, 832]);
});

test.each(['object', 'tuple'])(
  'a Cube loads when its %s link still names the slot an input had before Comfy reordered them',
  (form) => {
    // Comfy keeps the link on the input and leaves the link's own slot behind until its next load.
    const boundary = (id: number, slot: number) =>
      form === 'tuple'
        ? [id, -10, slot, 1886, slot, '*']
        : { id, origin_id: -10, origin_slot: slot, target_id: 1886, target_slot: slot, type: '*' };
    const sampler = {
      id: 1886,
      type: 'KSampler',
      inputs: [
        { name: 'model', link: 1636 },
        { name: 'latent_image', link: 1416 },
        { name: 'negative', link: 1637 },
        { name: 'steps', link: 1681, widget: { name: 'steps' } },
        { name: 'cfg', widget: { name: 'cfg' } },
      ],
      widgets_values: [14, 6],
    };
    const cube = {
      id: 'sampler',
      extra: { sugarcubes_kind: 'cube' },
      nodes: [sampler],
      links: [boundary(1636, 0), boundary(1637, 1), boundary(1416, 2), boundary(1681, 3)],
    };
    const loader = new CubeSerializedWidgetRehydrator(() => ({
      widgets: [
        { name: 'cfg', value: 1 },
        { name: 'steps', value: 20 },
      ],
    }));
    expect(loader.prepare({ definitions: { subgraphs: [cube] } })).toBe(1);
    expect(sampler.widgets_values).toEqual([6, 14]);
  },
);

test('a positional boundary supplies its widget just like an object without changing the saved wire', () => {
  const wire = [273, -10, 0, 146, 0, 'INT', null, { vendor: 'keep' }];
  const node = {
    id: 146,
    type: 'EmptyLatentImage',
    inputs: [
      { name: 'width', link: 273, widget: { name: 'width' } },
      { name: 'batch_size', widget: { name: 'batch_size' } },
    ],
    widgets_values: [768, 4],
  };
  const cube = { id: 'first', extra: { sugarcubes_kind: 'cube' }, nodes: [node], links: [wire] };
  const loader = new CubeSerializedWidgetRehydrator(() => ({
    widgets: [
      { name: 'batch_size', value: 1 },
      { name: 'width', value: 1024 },
    ],
  }));
  expect(loader.prepare({ definitions: { subgraphs: [cube] } })).toBe(1);
  expect(node.widgets_values).toEqual([4, 768]);
  expect(cube.links).toEqual([[273, -10, 0, 146, 0, 'INT', null, { vendor: 'keep' }]]);
});

test('a rejected Cube leaves boundary lists, stale documents and nested restoration untouched', () => {
  const loader = new CubeSerializedWidgetRehydrator(() => null);
  const preconfiguration = new CubeWorkflowPreconfiguration(
    undefined,
    undefined,
    null,
    null,
    loader,
  );
  const first = {
    id: 'first',
    extra: {
      sugarcubes_kind: 'cube',
      sugarcubes_cube: { cube_id: 'a', cube_version: '1' },
      sugarcubes_document: { cube_id: 'b', version: '1' },
    },
    inputs: [{ name: 'width' }],
    nodes: [
      {
        id: 7,
        type: 'nested',
        inputs: [{ widget: { name: 'width' }, link: 8 }],
        widgets_values: [300],
      },
    ],
    links: [[8, -10, 0, 7, 0, 'INT']],
  };
  const broken = {
    id: 'broken',
    extra: { sugarcubes_kind: 'cube' },
    nodes: [],
    links: [[4, -10, 0, 7, 0, 'INT'], { id: '4', origin_id: -10, target_id: 9, target_slot: 0 }],
  };
  const workflow = { definitions: { subgraphs: [broken, first, { id: 'nested', nodes: [] }] } };
  const saved = JSON.stringify(workflow);
  expect(() => preconfiguration.prepare(workflow)).toThrow(/ambiguous/i);
  expect(JSON.stringify(workflow)).toBe(saved);
  const live = { id: 7, widgets: [{ name: 'width', value: 100 }] };
  preconfiguration.restoreWidgets({ subgraphs: new Map([['first', { _nodes: [live] }]]) });
  expect(live.widgets[0]?.value).toBe(100);
});
