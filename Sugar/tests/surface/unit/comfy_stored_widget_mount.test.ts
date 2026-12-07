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
/** A field SugarCubes mounts on a store-backed Comfy keeps its widget in Comfy's value store. */
import { expect, jest, test } from '@jest/globals';
import {
  ComfyStoredWidgetMount,
  takesStoredWidget,
} from '../../../frontend/comfyui/ui/surface/ComfyStoredWidgetMount.js';

type Listener = (context: Record<string, unknown>) => void;

/** Comfy's value store as fields see it: registration keeps a known widget's value. */
function valueStore() {
  const widgets = new Map<
    string,
    { state: Record<string, unknown>; render: Record<string, unknown> }
  >();
  const listeners = new Set<Listener>();
  const store = {
    widgets,
    registerWidget(
      id: string,
      state: Record<string, unknown>,
      render: Record<string, unknown> = {},
    ) {
      const known = widgets.get(id);
      if (known && known.state.type === state.type) {
        Object.assign(known.state, { ...state, value: known.state.value });
        Object.assign(known.render, render);
        return known.state;
      }
      widgets.set(id, { state: { ...state }, render: { ...render } });
      return widgets.get(id)?.state;
    },
    getWidget: (id: string) => widgets.get(id)?.state,
    getWidgetRenderState: (id: string) => widgets.get(id)?.render,
    setValue(id: string, value: unknown) {
      const after: (() => void)[] = [];
      for (const listener of listeners)
        listener({
          name: 'setValue',
          args: [id, value],
          after: (run: () => void) => after.push(run),
        });
      const state = widgets.get(id)?.state;
      if (state) state.value = value;
      for (const run of after) run();
      return state !== undefined;
    },
    clearGraph(graphId: string) {
      for (const id of [...widgets.keys()]) if (id.startsWith(`${graphId}:`)) widgets.delete(id);
    },
    $onAction(listener: Listener) {
      listeners.add(listener);
      return () => listeners.delete(listener);
    },
  };
  return store;
}

test('only a component that declares a widget id takes a stored widget', () => {
  expect(takesStoredWidget({ props: { widgetId: {}, displayLabel: {} } })).toBe(true);
  expect(takesStoredWidget({ props: { widget: {} } })).toBe(false);
  expect(takesStoredWidget(undefined)).toBe(false);
  expect(ComfyStoredWidgetMount.of({ getWidget: () => undefined })).toBeNull();
});

test('a mounted field stores its widget and each later value under one id', () => {
  const store = valueStore();
  const mount = ComfyStoredWidgetMount.of(store);
  if (!mount) throw new Error('store refused');
  const options = { min: 0, max: 1 };
  const first = mount.props({
    name: 'Global Denoise',
    label: 'Denoise',
    type: 'number',
    value: 0.4,
    options,
  });
  expect(first.displayLabel).toBe('Denoise');
  expect(first.widgetId).toMatch(/^sugarcubes-field-\d+:1:Global%20Denoise$/u);
  expect(store.getWidget(first.widgetId)).toMatchObject({
    name: 'Global Denoise',
    label: 'Denoise',
    type: 'number',
    value: 0.4,
    options,
  });
  const second = mount.props({
    name: 'Global Denoise',
    label: 'Denoise',
    type: 'number',
    value: 0.6,
    options,
  });
  expect(second.widgetId).toBe(first.widgetId);
  expect(store.getWidget(first.widgetId)?.value).toBe(0.6);
  mount.dispose();
  expect(store.widgets.size).toBe(0);
});

test('a seed field stores its mode control and hands the host’s mode choice to its owner', () => {
  const store = valueStore();
  const mount = ComfyStoredWidgetMount.of(store);
  if (!mount) throw new Error('store refused');
  const update = jest.fn();
  const seed = (mode: string) => ({
    name: 'Global Seed',
    type: 'number',
    value: 7,
    options: { precision: 0 },
    controlWidget: { value: mode, update },
  });
  const { widgetId } = mount.props(seed('fixed'));
  const controlId = store.getWidgetRenderState(widgetId)?.control as string;
  expect(store.getWidget(controlId)).toMatchObject({
    value: 'fixed',
    options: { values: ['fixed', 'increment', 'decrement', 'randomize'] },
  });
  store.setValue(controlId, 'randomize');
  expect(update).toHaveBeenCalledWith('randomize');
  update.mockClear();
  // The owner's own mode reaching the field again is not reported back as a host choice.
  mount.props(seed('increment'));
  expect(store.getWidget(controlId)?.value).toBe('increment');
  expect(update).not.toHaveBeenCalled();
  mount.dispose();
  store.setValue(controlId, 'decrement');
  expect(update).not.toHaveBeenCalled();
});
