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
/** Prove another node's fields reach a projected card through Comfy's own field list by id. */
import { afterEach, expect, test } from '@jest/globals';

import {
  ComfyForwardedFieldLists,
  FORWARDED_FIELD_ATTRIBUTE,
} from '../../../frontend/comfyui/ui/surface/ComfyForwardedFieldLists.js';
import { nativeNodeFieldRows } from '../../../frontend/comfyui/ui/surface/NativeNodeFieldRows.js';
import type { ComfyNode } from '../../../frontend/comfyui/ui/types/graph.js';

interface Described {
  component: unknown;
  props: Record<string, unknown>;
  children?: unknown;
}

afterEach(() => {
  document.body.replaceChildren();
});

/** Mount an application whose stores know one Cube node with two promoted fields. */
function host(withStores: boolean) {
  document.body.innerHTML = '<div id="vue-app"></div>';
  const app = document.getElementById('vue-app')!;
  const context = { provides: {} };
  const fieldList = { __name: 'NodeWidgets', props: { nodeData: {}, widgetIds: {} } };
  const element = document.createElement('div');
  element.dataset.testid = 'node-widgets';
  app.append(element);
  const instance = {
    type: fieldList,
    appContext: context,
    props: { nodeData: {} },
    subTree: { el: element },
    isMounted: true,
    isUnmounted: false,
  };
  const original = { type: fieldList, component: instance };
  Object.assign(instance, { vnode: original });
  const graph = { id: 'root-graph', getNodeById: () => cube };
  const cube = { id: 7, graph } as unknown as ComfyNode;
  const state = { id: 7, graphId: graph.id, title: 'Cube' };
  const names: Record<string, string> = { 'a:7:input.width': 'input.width', 'a:7:seed': 'seed' };
  const stores = new Map<string, unknown>(
    withStores
      ? [
          ['nodeData', { $id: 'nodeData', ownsNode: () => true, getGraphNodesFor: () => [state] }],
          [
            'widgetValue',
            {
              getNodeWidgetIds: (root: unknown, node: unknown) =>
                root === 'root-graph' && node === 7 ? Object.keys(names) : [],
              getWidget: (id: string) => ({ name: names[id] }),
            },
          ],
        ]
      : [],
  );
  Object.assign(app, {
    __vue_app__: { _context: context, config: { globalProperties: { $pinia: { _s: stores } } } },
    _vnode: original,
  });
  const rendered: (Described | null)[] = [];
  const vue = {
    h: (component: unknown, props: Record<string, unknown>, children?: unknown): Described => ({
      component,
      props,
      children,
    }),
    render: (vnode: unknown, target: HTMLElement): void => {
      rendered.push(vnode as Described | null);
      target.dataset.rendered = String(rendered.length);
    },
  };
  const target = document.createElement('div');
  const own = document.createElement('div');
  own.dataset.testid = 'node-widgets';
  const linked = document.createElement('div');
  linked.setAttribute('data-widget-name', 'width');
  const kept = document.createElement('div');
  kept.setAttribute('data-widget-name', 'batch_size');
  own.append(linked, kept);
  target.append(own);
  document.body.append(target);

  return {
    app,
    original,
    cube,
    state,
    fieldList,
    rendered,
    vue,
    target,
    own,
    linked,
    kept,
    context,
  };
}

test('each forwarded field is one explicit-id field list after the card’s own fields', () => {
  const f = host(true);
  const lists = new ComfyForwardedFieldLists(document, f.vue, f.context);
  expect(lists.applies).toBe(true);
  lists.reconcile(f.target, [
    { node: f.cube, name: 'input.width', targetName: 'width' },
    { node: f.cube, name: 'missing', targetName: 'height' },
  ]);
  const holder = f.own.nextElementSibling as HTMLElement;
  expect(holder.className).toBe('sugarcubes-forwarded-fields');
  // The node's own rows for the forwarded names are marked as replaced; other rows are not.
  expect(f.linked.hasAttribute('data-sc-forwarded-replaced')).toBe(true);
  expect(f.kept.hasAttribute('data-sc-forwarded-replaced')).toBe(false);
  const root = f.rendered.at(-1)!;
  expect((root as unknown as { appContext: unknown }).appContext).toBe(f.context);
  const tree = (root.component as () => Described)();
  const fields = tree.children as Described[];
  expect(fields.map((field) => field.props[FORWARDED_FIELD_ATTRIBUTE])).toEqual(['width']);
  const [list] = fields[0]!.children as Described[];
  expect(list).toMatchObject({
    component: f.fieldList,
    props: { nodeData: f.state, widgetIds: ['a:7:input.width'] },
  });
  // A refresh showing the same fields draws nothing, so text being typed into one is kept.
  const drawn = f.rendered.length;
  lists.reconcile(f.target, [{ node: f.cube, name: 'input.width', targetName: 'width' }]);
  expect(f.rendered).toHaveLength(drawn);
  // The same mounted root is updated, not replaced, when the fields change.
  lists.reconcile(f.target, [{ node: f.cube, name: 'seed', targetName: 'seed' }]);
  expect(f.rendered).toHaveLength(drawn + 1);
  expect(f.rendered.at(-1)!.component).toBe(root.component);
  lists.reconcile(f.target, []);
  expect(f.rendered.at(-1)).toBeNull();
  expect(holder.isConnected).toBe(false);
  expect(f.linked.hasAttribute('data-sc-forwarded-replaced')).toBe(false);
  lists.dispose();
});

test('forwarded fields that lead the node lead the card and carry the name they stand in for', async () => {
  const f = host(true);
  const lists = new ComfyForwardedFieldLists(document, f.vue, f.context);
  lists.reconcile(f.target, [{ node: f.cube, name: 'input.width', targetName: 'width' }], true);
  const holder = f.own.previousElementSibling as HTMLElement;
  expect(holder.className).toBe('sugarcubes-forwarded-fields');
  // Comfy draws the row later, labelled with the field's own name.
  const field = document.createElement('div');
  field.setAttribute(FORWARDED_FIELD_ATTRIBUTE, 'width');
  const label = document.createElement('span');
  label.dataset.testid = 'widget-layout-field-label';
  label.textContent = 'input.width';
  field.append(label);
  holder.append(field);
  await new Promise((resolve) => setTimeout(resolve, 0));
  expect(label.textContent).toBe('width');
  lists.dispose();
});

test('a Comfy without the stores is left to the field list the card is handed', () => {
  const f = host(false);
  const lists = new ComfyForwardedFieldLists(document, f.vue, f.context);
  expect(lists.applies).toBe(false);
  lists.reconcile(f.target, [{ node: f.cube, name: 'input.width', targetName: 'width' }]);
  expect(f.rendered).toEqual([]);
  expect(f.target.querySelector('.sugarcubes-forwarded-fields')).toBeNull();
});

test('a forwarded field’s row is found under the name it is shown as', () => {
  const root = document.createElement('div');
  const holder = document.createElement('div');
  holder.setAttribute(FORWARDED_FIELD_ATTRIBUTE, 'width');
  const row = document.createElement('div');
  row.dataset.testid = 'node-widget';
  holder.append(row);
  root.append(holder);
  document.body.append(root);
  expect(nativeNodeFieldRows(root).get('width')).toBe(row);
});

test('two different mounted list definitions cannot authorize a forwarded field', () => {
  const f = host(true);
  const lists = new ComfyForwardedFieldLists(document, f.vue, f.context);
  const { app, original } = f;
  const other = { ...original, type: { ...original.type }, component: { ...original.component } };
  Object.assign(other.component, { type: other.type, vnode: other });
  Object.assign(app, { _vnode: { children: [original, other] } });
  const fields = [{ node: f.cube, name: 'input.width', targetName: 'width' }];
  lists.reconcile(f.target, fields);
  expect(f.rendered).toEqual([]);
  expect(f.linked.hasAttribute('data-sc-forwarded-replaced')).toBe(false);
  Object.assign(app, { _vnode: original });
  lists.reconcile(f.target, fields);
  expect(f.rendered).toHaveLength(1);
  Object.assign(app, { _vnode: other });
  lists.reconcile(f.target, fields);
  expect(f.rendered.at(-2)).toBeNull();
  const tree = (f.rendered.at(-1)!.component as () => Described)();
  const children = tree.children as Described[];
  expect((children[0]!.children as Described[])[0]?.component).toBe(other.type);
  other.component.isUnmounted = true;
  lists.reconcile(f.target, fields);
  expect(f.rendered.at(-1)).toBeNull();
  expect(f.linked.hasAttribute('data-sc-forwarded-replaced')).toBe(false);
  lists.dispose();
});

test('a stale or unrelated list on the card prevents fallback to another list', () => {
  const f = host(true);
  const lists = new ComfyForwardedFieldLists(document, f.vue, f.context);
  const fields = [{ node: f.cube, name: 'input.width', targetName: 'width' }];
  const type = { __name: 'NodeWidgets', props: { nodeData: {} } };
  const component = { ...f.original.component, subTree: { el: f.own }, type };
  const lookalike = { type, component };
  Object.assign(component, { vnode: lookalike });
  Object.assign(f.target, { _vnode: lookalike });
  lists.reconcile(f.target, fields);
  expect(f.rendered).toEqual([]);
  Object.assign(type.props, { widgetIds: {} });
  component.appContext = { provides: {} };
  lists.reconcile(f.target, fields);
  expect(f.rendered).toEqual([]);
  component.appContext = f.context;
  lists.reconcile(f.target, fields);
  expect(f.rendered).toHaveLength(1);
  lists.dispose();
});
