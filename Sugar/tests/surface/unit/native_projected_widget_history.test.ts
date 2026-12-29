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
/** Prove copied native controls commit to current objects through native undo boundaries. */
import { expect, jest, test } from '@jest/globals';
import { projectNativeWidgetEdits } from '../../../frontend/comfyui/ui/surface/NativeProjectedWidgetEdits.js';
import type { ComfyNode } from '../../../frontend/comfyui/ui/types/graph.js';
import { isRecord } from '../../../frontend/comfyui/ui/types/common.js';

const live = (): boolean => true;

/** Narrow the projected host callback before invoking its public edit surface. */
function projectedEdit(
  node: ComfyNode,
  callback: (value: unknown) => void,
  current: () => boolean = live,
): (value: unknown) => void {
  const projected = projectNativeWidgetEdits(node, [{ name: 'steps', callback }], current);
  if (
    !Array.isArray(projected) ||
    !isRecord(projected[0]) ||
    typeof projected[0].callback !== 'function'
  )
    throw new Error('Missing projected widget callback');
  const commit = projected[0].callback as (value: unknown) => void;
  return (value) => commit(value);
}

function edit(node: ComfyNode, value: unknown, callback: (value: unknown) => void): void {
  projectedEdit(node, callback)(value);
}

test('captures nested widget changes through the root history owner before callback and final serialization', () => {
  const widget = { name: 'steps', value: 20 };
  const snapshots: number[] = [];
  const beforeChange = jest.fn(() => {
    snapshots.push(widget.value);
  });
  const afterChange = jest.fn(() => {
    snapshots.push(widget.value);
  });
  const rootGraph = { beforeChange, afterChange };
  const node: ComfyNode = { widgets: [widget], graph: { rootGraph } };
  const callback = jest.fn(() => {
    expect(widget.value).toBe(21);
  });
  edit(node, 21, callback);
  expect(snapshots).toEqual([20, 21]);
  expect(callback).toHaveBeenCalledWith(21);
  expect(beforeChange).toHaveBeenCalledTimes(1);
  expect(afterChange).toHaveBeenCalledTimes(1);
  const restored = { name: 'steps', value: 20 };
  node.widgets = [restored];
  edit(node, 22, jest.fn());
  expect(restored.value).toBe(22);
  expect(widget.value).toBe(21);
});

test('balances native transactions when the host widget callback fails', () => {
  const failure = new Error('host callback failed');
  const afterChange = jest.fn();
  const node: ComfyNode = {
    widgets: [{ name: 'steps', value: 20 }],
    graph: { beforeChange: jest.fn(), afterChange },
  };
  expect(() =>
    edit(node, 21, () => {
      throw failure;
    }),
  ).toThrow(failure);
  expect(afterChange).toHaveBeenCalledTimes(1);
});

test('leaves unknown host-only projections intact', () => {
  const widget = { name: 'external', callback: jest.fn() };
  expect(projectNativeWidgetEdits({}, [widget], live)).toEqual([widget]);
  expect(projectNativeWidgetEdits({}, null, live)).toBeNull();
});

test('projected edits retain the first matching live field and consult its requested name during lookup', () => {
  const one = { name: 'skip', value: 0 };
  const two = { name: 'steps', value: 1 };
  const three = { name: 'steps', value: 2 };
  const node: ComfyNode = { widgets: [one, two, three] };
  let reads = 0;
  const copy = {
    get name() {
      reads++;
      return reads === 2 ? 'missing' : 'steps';
    },
  };
  const result = projectNativeWidgetEdits(node, [copy], live);
  if (!Array.isArray(result) || !isRecord(result[0]) || typeof result[0].callback !== 'function')
    throw new Error('A matching native field must own the projected edit');
  expect(reads).toBe(4);
  result[0].callback(17);
  expect([one.value, two.value, three.value]).toEqual([0, 17, 2]);
});

test('an edit released after its card unmounted changes no field and opens no history step', () => {
  const widget = { name: 'steps', value: 20 };
  const history = { beforeChange: jest.fn(), afterChange: jest.fn() };
  const node: ComfyNode = { widgets: [widget], graph: { rootGraph: history } };
  let mounted = true;
  const callback = jest.fn();
  const held = projectedEdit(node, callback, () => mounted);
  // The graph was replaced or the renderer remounted: Comfy still holds the rendered callback.
  mounted = false;
  held(99);
  expect(widget.value).toBe(20);
  expect(callback).not.toHaveBeenCalled();
  expect(history.beforeChange).not.toHaveBeenCalled();
  expect(history.afterChange).not.toHaveBeenCalled();
});

test('an edit uses the history hooks current when it starts, on the graph it was taken for', () => {
  const widget = { name: 'steps', value: 20 };
  const calls: string[] = [];
  const root: Record<string, unknown> = {
    beforeChange: () => calls.push('old before'),
    afterChange: () => calls.push('old after'),
  };
  const node: ComfyNode = { widgets: [widget], graph: { rootGraph: root } };
  const commit = projectedEdit(node, jest.fn());
  root.beforeChange = function (this: unknown) {
    expect(this).toBe(root);
    calls.push('new before');
  };
  root.afterChange = function (this: unknown) {
    expect(this).toBe(root);
    calls.push('new after');
  };
  commit(21);
  expect(calls).toEqual(['new before', 'new after']);
  expect(widget.value).toBe(21);
});

test('a graph offering only one history hook refuses the edit before changing the field', () => {
  const widget = { name: 'steps', value: 20 };
  const root: Record<string, unknown> = { beforeChange: jest.fn(), afterChange: jest.fn() };
  const node: ComfyNode = { widgets: [widget], graph: { rootGraph: root } };
  const callback = jest.fn();
  const commit = projectedEdit(node, callback);
  const before = root.beforeChange;
  root.afterChange = undefined;
  expect(() => commit(21)).toThrow(TypeError);
  expect(widget.value).toBe(20);
  expect(callback).not.toHaveBeenCalled();
  expect(before).not.toHaveBeenCalled();
});

test('a step that began is closed by its own hook even when the hook is removed during the write', () => {
  const widget = { name: 'steps', value: 20 };
  const after = jest.fn();
  const root: Record<string, unknown> = { beforeChange: jest.fn(), afterChange: after };
  const node: ComfyNode = { widgets: [widget], graph: { rootGraph: root } };
  projectedEdit(node, () => {
    root.afterChange = undefined;
  })(21);
  expect(widget.value).toBe(21);
  expect(after).toHaveBeenCalledTimes(1);
});

test('a graph without history hooks takes the edit without a history step', () => {
  const widget = { name: 'steps', value: 20 };
  const node: ComfyNode = { widgets: [widget], graph: { rootGraph: {} } };
  projectedEdit(node, jest.fn())(21);
  expect(widget.value).toBe(21);
});
