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
/** Verify Cube history enters Comfy's authoritative canvas transaction boundary. */

import { jest } from '@jest/globals';
import { createComfyCubeHistoryAdapter } from '../../../frontend/comfyui/ui/cube/ComfyCubeHistoryAdapter.js';

describe('createComfyCubeHistoryAdapter', () => {
  test('uses the current host transaction methods after lifecycle hooks are installed', () => {
    const canvas = { emitBeforeChange: jest.fn(), emitAfterChange: jest.fn(), setDirty: jest.fn() };
    const history = createComfyCubeHistoryAdapter({ canvas, graph: {} });
    const before = jest.fn();
    const after = jest.fn();
    canvas.emitBeforeChange = before;
    canvas.emitAfterChange = after;
    history.beforeChange();
    history.afterChange();
    expect(before).toHaveBeenCalledTimes(1);
    expect(after).toHaveBeenCalledTimes(1);
  });
  test('uses canvas history events instead of graph callbacks when both exist', () => {
    const emitBeforeChange = jest.fn();
    const emitAfterChange = jest.fn();
    const setDirty = jest.fn();
    const graphBeforeChange = jest.fn();
    const graphAfterChange = jest.fn();
    const graphSetDirtyCanvas = jest.fn();
    const history = createComfyCubeHistoryAdapter({
      canvas: { emitBeforeChange, emitAfterChange, setDirty },
      graph: {
        beforeChange: graphBeforeChange,
        afterChange: graphAfterChange,
        setDirtyCanvas: graphSetDirtyCanvas,
      },
    });

    history.beforeChange();
    history.setDirtyCanvas(true, true);
    history.afterChange();

    expect(emitBeforeChange).toHaveBeenCalledTimes(1);
    expect(emitAfterChange).toHaveBeenCalledTimes(1);
    expect(setDirty).toHaveBeenCalledWith(true, true);
    expect(graphBeforeChange).not.toHaveBeenCalled();
    expect(graphAfterChange).not.toHaveBeenCalled();
    expect(graphSetDirtyCanvas).not.toHaveBeenCalled();
  });

  test('uses the graph boundary only for hosts without canvas history events', () => {
    const beforeChange = jest.fn();
    const afterChange = jest.fn();
    const setDirtyCanvas = jest.fn();
    const history = createComfyCubeHistoryAdapter({
      canvas: {},
      graph: { beforeChange, afterChange, setDirtyCanvas },
    });

    history.beforeChange();
    history.setDirtyCanvas(false, true);
    history.afterChange();

    expect(beforeChange).toHaveBeenCalledTimes(1);
    expect(afterChange).toHaveBeenCalledTimes(1);
    expect(setDirtyCanvas).toHaveBeenCalledWith(false, true);
  });

  test('retains its selected redraw capability and rereads the hook on the original receiver', () => {
    const first = jest.fn();
    const replacement = jest.fn();
    let hook: unknown = first;
    const getter = jest.fn(() => hook);
    const graph = Object.defineProperty({ beforeChange() {}, afterChange() {} }, 'setDirtyCanvas', {
      get: getter,
    });
    const canvas: { setDirty?: () => void } = {};
    const history = createComfyCubeHistoryAdapter({ canvas, graph });
    expect(getter).toHaveBeenCalledTimes(1);
    hook = replacement;
    canvas.setDirty = jest.fn();
    history.setDirtyCanvas(false);
    expect(getter).toHaveBeenCalledTimes(2);
    expect(replacement.mock.contexts).toEqual([graph]);
    expect(replacement).toHaveBeenCalledWith(false, undefined);
    expect(first).not.toHaveBeenCalled();
    expect(canvas.setDirty).not.toHaveBeenCalled();
    hook = false;
    expect(() => history.setDirtyCanvas()).toThrow(
      'Comfy history method setDirtyCanvas is unavailable.',
    );
  });
});

test('graph fallback selects each receiver during setup and follows its replacement method on dispatch', () => {
  const invoked = jest.fn();
  const begin = { beforeChange: jest.fn() };
  const finish = { afterChange: jest.fn() };
  const dirty = { setDirtyCanvas: jest.fn() };
  const hosts: Record<string, unknown>[] = [begin, finish, dirty];
  const history = createComfyCubeHistoryAdapter({
    canvas: {},
    get graph() {
      return hosts.shift()!;
    },
  });
  expect(hosts).toEqual([]);
  begin.beforeChange = invoked;
  finish.afterChange = invoked;
  history.beforeChange();
  history.afterChange();
  expect(invoked.mock.contexts).toEqual([begin, finish]);
  Reflect.deleteProperty(finish, 'afterChange');
  expect(() => history.afterChange()).toThrow('Comfy history method afterChange is unavailable.');
});

test('a change finishes through the pair that opened it and the next edit adopts the new completion', () => {
  const first = jest.fn(),
    next = jest.fn();
  const canvas = { emitBeforeChange: jest.fn(), emitAfterChange: first, setDirty: jest.fn() };
  const history = createComfyCubeHistoryAdapter({ canvas, graph: {} });
  history.beforeChange();
  canvas.emitAfterChange = next;
  history.afterChange();
  expect(first.mock.contexts).toEqual([canvas]);
  expect(next).not.toHaveBeenCalled();
  history.beforeChange();
  history.afterChange();
  expect(next.mock.contexts).toEqual([canvas]);
});

test.each(['afterChange', 'setDirtyCanvas'])(
  'missing graph %s prevents entry before any mutation',
  (name) => {
    const graph = { beforeChange: jest.fn(), afterChange: jest.fn(), setDirtyCanvas: jest.fn() };
    const history = createComfyCubeHistoryAdapter({ graph, canvas: {} });
    Reflect.deleteProperty(graph, name);
    expect(() => history.beforeChange()).toThrow(name);
    expect(graph.beforeChange).not.toHaveBeenCalled();
  },
);
