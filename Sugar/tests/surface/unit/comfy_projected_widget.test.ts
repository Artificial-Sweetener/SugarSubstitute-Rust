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
import { comfyProjectedWidget } from '../../../frontend/comfyui/ui/surface/ComfyProjectedWidget.js';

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
        getWidget: (id: string) => widgets[id]?.state,
        getWidgetRenderState: (id: string) => widgets[id]?.render,
      },
    ],
    [
      'nodeData',
      { getNode: (graphId: string, nodeId: unknown) => nodes[`${graphId}/${String(nodeId)}`] },
    ],
    [
      'nodeDef',
      {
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
