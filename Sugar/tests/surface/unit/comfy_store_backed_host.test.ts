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
/** Characterize the host forms of a Comfy whose nodes and fields are backed by its stores. */

import { expect, test } from '@jest/globals';

import {
  comfyNodeWidgets,
  restoreComfyNodeWidgets,
  setComfyNodeWidgets,
} from '../../../frontend/comfyui/ui/graph/ComfyNodeWidgets.js';
import { withExpandedComfyWidgetFlags } from '../../../frontend/comfyui/ui/graph/ComfyNodeFlags.js';
import {
  comfyNodeFieldRecords,
  comfyNodeStateLookup,
  copyableComfyField,
  registeredComfyNodeState,
} from '../../../frontend/comfyui/ui/surface/ComfyNodeStateStore.js';
import { buildNativeNodeComponentModule } from '../../../frontend/comfyui/ui/surface/ComfyRuntimeModuleLoader.js';
import { withComfyAdvancedShown } from '../../../frontend/comfyui/ui/surface/ComfyWidgetDisclosure.js';
import type { ComfyNode, ComfyWidget } from '../../../frontend/comfyui/ui/types/graph.js';

/** A field whose name and type resolve through its prototype, as Comfy's store-backed fields do. */
class StoreBackedField {
  [key: string]: unknown;
  readonly #name: string;
  readonly #kind: string = 'number';
  callback = (value: unknown): void => void this.notified.push(value);
  notified: unknown[] = [];
  value: unknown = 512;
  constructor(name: string) {
    this.#name = name;
  }
  get name(): string {
    return this.#name;
  }
  get type(): string {
    return this.#kind;
  }
}

/** A node whose field list is an accessor that records every write to Comfy's stored order. */
function storeBackedNode(fields: ComfyWidget[]): { node: ComfyNode; committed: string[][] } {
  const committed: string[][] = [];
  const node = { id: 4 } as ComfyNode;
  Object.defineProperty(node, 'widgets', {
    get: () => fields,
    set: (next: ComfyWidget[]) => void committed.push(next.map((field) => field.name)),
    configurable: true,
    enumerable: true,
  });
  return { node, committed };
}

test('a node state is found by its root and owning graph, and only when the store exists', () => {
  document.body.innerHTML = '<div id="vue-app"></div>';
  const mount = document.getElementById('vue-app')!;
  expect(comfyNodeStateLookup(document)).toBeNull();
  const calls: unknown[][] = [];
  const state = { id: 4, graphId: 'subgraph', title: 'Stored' };
  const store = {
    $id: 'nodeData',
    ownsNode: () => true,
    getGraphNodesFor(this: unknown, root: unknown, owner: unknown) {
      calls.push([this === store, root, owner]);
      return [{ id: 3 }, state];
    },
  };
  Reflect.set(mount, '__vue_app__', {
    config: { globalProperties: { $pinia: { _s: new Map([['nodeData', store]]) } } },
  });
  const lookup = comfyNodeStateLookup(document)!;
  const nested = {
    id: 4,
    graph: { id: 'subgraph', getNodeById: () => nested, rootGraph: { id: 'root' } },
  } as ComfyNode;
  expect(registeredComfyNodeState(lookup, nested)).toBe(state);
  const missing = { id: 9, graph: { id: 'root', getNodeById: () => missing } } as ComfyNode;
  expect(registeredComfyNodeState(lookup, missing)).toBeNull();
  expect(registeredComfyNodeState(lookup, { id: 4 } as ComfyNode)).toBeNull();
  expect(calls).toEqual([
    [true, 'root', 'subgraph'],
    [true, 'root', 'root'],
  ]);
});

test('store-backed fields are described with own names while plain fields are kept as they are', () => {
  const stored = new StoreBackedField('width') as unknown as ComfyWidget;
  expect({ ...stored }.name).toBeUndefined();
  const record = copyableComfyField(stored);
  expect({ ...record }).toMatchObject({ name: 'width', type: 'number', value: 512 });
  (record.callback as (value: unknown) => void)(640);
  expect([stored.value, (stored as unknown as StoreBackedField).notified]).toEqual([640, [640]]);
  const plain: ComfyWidget = { name: 'height', type: 'number', value: 8 };
  expect(copyableComfyField(plain)).toBe(plain);
  const { node } = storeBackedNode([stored]);
  expect(comfyNodeFieldRecords(node).map((field) => field.name)).toEqual(['width']);
});

test('a presentation field list shadows a store-backed list without rewriting its stored order', () => {
  const fields = [
    new StoreBackedField('width') as unknown as ComfyWidget,
    new StoreBackedField('height') as unknown as ComfyWidget,
  ];
  const { node, committed } = storeBackedNode(fields);
  const original = comfyNodeWidgets(node);
  setComfyNodeWidgets(node, [fields[1]!]);
  expect(comfyNodeWidgets(node)).toEqual([fields[1]]);
  restoreComfyNodeWidgets(node, original, [...fields]);
  expect(comfyNodeWidgets(node)).toBe(fields);
  expect(Object.getOwnPropertyDescriptor(node, 'widgets')?.set).toBeInstanceOf(Function);
  expect(committed).toEqual([]);
});

test('a plain field list is still assigned and restored through its property', () => {
  const first: ComfyWidget = { name: 'width' };
  const second: ComfyWidget = { name: 'height' };
  const fields = [first, second];
  const node = { id: 1, widgets: fields } as ComfyNode;
  setComfyNodeWidgets(node, [second]);
  expect(node.widgets).toEqual([second]);
  restoreComfyNodeWidgets(node, fields, [first, second]);
  expect(node.widgets).toBe(fields);
});

test('temporary expansion and disclosure return stored values that live behind prototype accessors', () => {
  class StoredNode {
    state = { flags: { collapsed: true, pinned: true } as Record<string, unknown>, shown: false };
    get flags(): Record<string, unknown> {
      return this.state.flags;
    }
    set flags(value: Record<string, unknown>) {
      this.state.flags = value;
    }
    get showAdvanced(): boolean {
      return this.state.shown;
    }
    set showAdvanced(value: boolean) {
      this.state.shown = value;
    }
  }
  const node = new StoredNode();
  const flags = node.state.flags;
  const inside = withExpandedComfyWidgetFlags(node as unknown as ComfyNode, () => ({
    ...node.flags,
  }));
  expect(inside).toEqual({ collapsed: false, pinned: true });
  expect(node.state.flags).toBe(flags);
  expect(withComfyAdvancedShown(node as unknown as ComfyNode, () => node.showAdvanced)).toBe(true);
  expect(node.state.shown).toBe(false);
});

test('the rebuilt card module resolves backtick imports and its own address against the installed chunk', () => {
  const url = 'http://127.0.0.1:8188/assets/GraphView-next.js';
  const source = [
    'import{a}from"./vendor-vue-core-next.js";',
    'const lazy=()=>preload(()=>import(`./WidgetTextarea-next.js`),deps,import.meta.url);',
    'var Native=a({__name:`LGraphNode`,props:{nodeData:{}},setup(){}});',
  ].join('');
  const transformed = buildNativeNodeComponentModule(source, url);
  expect(transformed).toContain('import(`http://127.0.0.1:8188/assets/WidgetTextarea-next.js`)');
  expect(transformed).toContain('deps,' + JSON.stringify(url) + ')');
  expect(transformed).not.toContain('import.meta.url');
});

test('duplicate stored identities and a replaced graph subject never authorize a card', () => {
  document.body.innerHTML = '<div id="vue-app"></div>';
  const mount = document.getElementById('vue-app')!;
  const first = { id: 2, graphId: 'g' };
  let states: unknown[] = [first, first];
  const store = { $id: 'nodeData', ownsNode: () => true, getGraphNodesFor: () => states };
  const stores = new Map<string, unknown>([['nodeData', store]]);
  Reflect.set(mount, '__vue_app__', { config: { globalProperties: { $pinia: { _s: stores } } } });
  let live: unknown;
  const node = { id: 2, graph: { id: 'g', getNodeById: () => live } } as ComfyNode;
  live = node;
  const lookup = comfyNodeStateLookup(document)!;
  expect(registeredComfyNodeState(lookup, node)).toBe(first);
  for (const other of [{ ...first }, { ...first, graphId: 'different' }]) {
    states = [first, other];
    expect(registeredComfyNodeState(lookup, node)).toBeNull();
  }
  states = [first];
  live = { ...node };
  expect(registeredComfyNodeState(lookup, node)).toBeNull();
  live = node;
  stores.set('nodeData', { ...store });
  expect(registeredComfyNodeState(lookup, node)).toBeNull();
  expect(registeredComfyNodeState(comfyNodeStateLookup(document)!, node)).toBe(first);
  stores.set('nodeData', { getGraphNodesFor: store.getGraphNodesFor });
  expect(registeredComfyNodeState(comfyNodeStateLookup(document)!, node)).toBeNull();
});
