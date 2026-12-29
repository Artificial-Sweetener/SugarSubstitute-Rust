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
/** Field components name their widget by record on older hosts and by stored id on newer ones. */
import { expect, test } from '@jest/globals';
import {
  comfyProjectedWidget,
  comfyWidgetUserHeight,
} from '../../../frontend/comfyui/ui/surface/ComfyProjectedWidget.js';

const ROOT = 'f6b0c2a4-root';
const SUBGRAPH = '9d1e7c3b-sub';

interface StoredWidget {
  state: Record<string, unknown>;
  render?: Record<string, unknown>;
}

function host(widgets: Record<string, StoredWidget>, nodes: Record<string, unknown> = {}) {
  const stores = new Map<string, unknown>([
    [
      'widgetValue',
      {
        $id: 'widgetValue',
        getWidget: (id: string) => widgets[id]?.state,
        getWidgetRenderState: (id: string) => widgets[id]?.render,
      },
    ],
    [
      'nodeData',
      {
        $id: 'nodeData',
        getNode: (graphId: string, nodeId: unknown) => nodes[`${graphId}/${String(nodeId)}`],
      },
    ],
    [
      'nodeDef',
      {
        $id: 'nodeDef',
        nodeDefsByName: {
          KSampler: { inputs: { seed: { type: 'INT', control_after_generate: true } } },
        },
      },
    ],
  ]);
  const app = { config: { globalProperties: { $pinia: { _s: stores } } } };
  return (widgetId: string) => ({ props: { widgetId }, appContext: { app } });
}

test('an older field component hands over its own widget record', () => {
  const widget = { name: 'steps', options: { min: 1 } };
  expect(comfyProjectedWidget({ props: { widget } })).toBe(widget);
});

test('a stored field reads its live name, label, value and options from the value store', () => {
  const state: Record<string, unknown> = {
    name: 'denoise',
    label: 'Denoise',
    type: 'number',
    value: 0.5,
    options: { min: 0, max: 1, precision: 2 },
  };
  const component = host({ [`${ROOT}:2:denoise`]: { state } })(`${ROOT}:2:denoise`);
  const widget = comfyProjectedWidget(component);
  expect(widget).toMatchObject({ name: 'denoise', label: 'Denoise', type: 'number', value: 0.5 });
  expect(widget.options).toEqual({ min: 0, max: 1, precision: 2 });
  state.value = 0.75;
  state.disabled = true;
  expect(widget.value).toBe(0.75);
  expect(widget.options).toEqual({ min: 0, max: 1, precision: 2, disabled: true });
  // One stored widget keeps one identity however often its field is read.
  expect(comfyProjectedWidget(component)).toBe(widget);
});

test('a stored field carries its input spec from its render state, promoted source or node', () => {
  const read = host(
    {
      [`${ROOT}:3:cfg`]: { state: { name: 'cfg' }, render: { spec: { type: 'FLOAT' } } },
      [`${ROOT}:4:seed`]: {
        state: { name: 'seed' },
        render: { promotion: { sourceWidgetId: `${ROOT}:5:seed` } },
      },
      [`${ROOT}:5:seed`]: { state: { name: 'seed' }, render: { spec: { type: 'INT' } } },
      [`${ROOT}:6:seed`]: { state: { name: 'seed' }, render: {} },
    },
    { [`${ROOT}/6`]: { graphId: ROOT, type: 'KSampler' } },
  );
  expect(comfyProjectedWidget(read(`${ROOT}:3:cfg`)).spec).toEqual({ type: 'FLOAT' });
  expect(comfyProjectedWidget(read(`${ROOT}:4:seed`)).spec).toEqual({ type: 'INT' });
  expect(comfyProjectedWidget(read(`${ROOT}:6:seed`)).spec).toEqual({
    type: 'INT',
    control_after_generate: true,
  });
});

test('a stored field locates its node in the root graph or the subgraph that holds it', () => {
  const read = host(
    {
      [`${ROOT}:7:seed`]: { state: { name: 'seed' } },
      [`${ROOT}:8:seed`]: { state: { name: 'seed' } },
    },
    {
      [`${ROOT}/7`]: { graphId: ROOT },
      [`${ROOT}/8`]: { graphId: SUBGRAPH },
    },
  );
  expect(comfyProjectedWidget(read(`${ROOT}:7:seed`)).nodeLocatorId).toBe('7');
  expect(comfyProjectedWidget(read(`${ROOT}:8:seed`)).nodeLocatorId).toBe(`${SUBGRAPH}:8`);
});

test('a field whose widget is neither handed over nor stored has no widget', () => {
  expect(comfyProjectedWidget({ props: {} })).toEqual({});
  expect(comfyProjectedWidget(host({})(`${ROOT}:9:missing`))).toEqual({});
  expect(comfyProjectedWidget({ props: { widgetId: `${ROOT}:9:x` } })).toEqual({});
});

test('stored metadata and live values belong to the current field, store and application', () => {
  const id = ROOT + ':7:seed';
  const state = { name: 'seed', value: 42 };
  const field = (kind: string) => host({ [id]: { state, render: { spec: { type: kind } } } })(id);
  const first = field('INT');
  const second = field('FLOAT');
  const left = comfyProjectedWidget(first);
  const right = comfyProjectedWidget(second);
  expect(right.spec).toEqual({ type: 'FLOAT' });
  expect(left.spec).toEqual({ type: 'INT' });
  const stores = first.appContext.app.config.globalProperties.$pinia._s;
  stores.set(
    'widgetValue',
    second.appContext.app.config.globalProperties.$pinia._s.get('widgetValue'),
  );
  expect(left.value).toBeUndefined();
  expect(left.spec).toBeUndefined();
  expect(comfyProjectedWidget(first).spec).toEqual({ type: 'FLOAT' });
  expect(right.value).toBe(42);
  second.props.widgetId = ROOT + ':9:removed';
  expect(right.value).toBeUndefined();
});

test('cyclic and excessively deep promotions stop without guessing a field spec', () => {
  const id = (n: number) => ROOT + ':' + String(n) + ':seed';
  const widgets: Record<string, StoredWidget> = {};
  for (let n = 0; n < 40; n++)
    widgets[id(n)] = {
      state: { name: 'seed' },
      render: { promotion: { sourceWidgetId: id(n + 1) } },
    };
  widgets[id(40)] = { state: { name: 'seed' }, render: { spec: { type: 'INT' } } };
  const field = comfyProjectedWidget(host(widgets)(id(0)));
  expect(field.spec).toBeUndefined();
  widgets[id(1)] = { state: { name: 'seed' }, render: { promotion: { sourceWidgetId: id(0) } } };
  expect(field.spec).toBeUndefined();
  widgets[id(1)] = { state: { name: 'seed' }, render: { spec: { type: 'INT' } } };
  expect(field.spec).toEqual({ type: 'INT' });
});

test('invalid addresses and untrusted value stores leave fields native', () => {
  const broken = ROOT + ':%zz:seed';
  expect(comfyProjectedWidget(host({ [broken]: { state: { name: 'seed' } } })(broken))).toEqual({});
  const id = ROOT + ':3:cfg';
  const field = host({})(id);
  const stores = field.appContext.app.config.globalProperties.$pinia._s;
  const read = () => {
    throw new Error('stale reader');
  };
  stores.set('widgetValue', { $id: 'other', getWidget: read, getWidgetRenderState: read });
  expect(comfyProjectedWidget(field)).toEqual({});
  stores.set('widgetValue', { $id: 'widgetValue', getWidget: read, getWidgetRenderState: read });
  expect(comfyProjectedWidget(field)).toEqual({});
});

test('ambiguous node keys supply no locator and replacing the field retires the view', () => {
  const id = ROOT + ':4:cfg';
  const field = host({ [id]: { state: { name: 'cfg', value: 42 } } })(id);
  const stores = field.appContext.app.config.globalProperties.$pinia._s;
  stores.set('nodeData', {
    $id: 'nodeData',
    getNode: (_graph: string, key: number | string) => ({
      graphId: typeof key === 'string' ? ROOT : SUBGRAPH,
    }),
  });
  const view = comfyProjectedWidget(field);
  expect(view.nodeLocatorId).toBeUndefined();
  const direct = { name: 'value' };
  Object.assign(field.props, { widget: direct });
  expect(comfyProjectedWidget(field)).toBe(direct);
  expect(view.value).toBeUndefined();
});

test('a height the user dragged a row to is read for that field alone', () => {
  const id = `${ROOT}:2:text`;
  const component = host({})(id);
  const stores = component.appContext.app.config.globalProperties.$pinia._s;
  expect(comfyWidgetUserHeight(component)).toBeNull();
  const heights = new Map([[id, { height: 210 }]]);
  stores.set('widgetHeight', { $id: 'widgetHeight', get: (key: string) => heights.get(key) });
  expect(comfyWidgetUserHeight(component)).toBe(210);
  expect(comfyWidgetUserHeight({ ...component, props: { widgetId: `${ROOT}:3:text` } })).toBeNull();
  heights.delete(id);
  expect(comfyWidgetUserHeight(component)).toBeNull();
  expect(comfyWidgetUserHeight({ props: { widget: { name: 'text' } } })).toBeNull();
});
