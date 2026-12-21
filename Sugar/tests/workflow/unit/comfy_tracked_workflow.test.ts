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
/** Exercise how the native tab registry and its tracked workflows expose mutable capabilities. */
import { jest } from '@jest/globals';
import {
  rawComfyOpenWorkflows,
  requireComfyOpenWorkflows,
  requireComfyWorkflowReorder,
} from '../../../frontend/comfyui/ui/core/ComfyWorkflowStore.js';
import {
  comfyTrackedGraph,
  comfyTrackedBaseline,
  comfyTrackedViewport,
  restoreInactiveComfyDocument,
  setComfyTrackedBaseline,
  setComfyTrackedGraph,
} from '../../../frontend/comfyui/ui/core/ComfyTrackedDocument.js';
import {
  comfyWorkflowTracker,
  hasComfyWorkflowTracker,
  checkedWorkflowTracker,
} from '../../../frontend/comfyui/ui/core/ComfyTrackedWorkflow.js';

test('keeps raw identity and checks the exact tracker returned by a mutable getter', () => {
  const raw = { activeState: { nodes: [] } };
  const replacement = { activeState: { nodes: [1] } };
  let reads = 0;
  const workflow = {
    get changeTracker() {
      return ++reads % 2 ? raw : replacement;
    },
  };
  expect(comfyWorkflowTracker(workflow)).toBe(raw);
  expect(comfyWorkflowTracker(workflow)).toBe(replacement);
  expect(checkedWorkflowTracker(workflow)).toBe(raw);
  expect(reads).toBe(3);
  expect(checkedWorkflowTracker(workflow)).toBe(replacement);
  expect(reads).toBe(4);
  expect(hasComfyWorkflowTracker(workflow)).toBe(true);
  expect(reads).toBe(5);
  expect(comfyWorkflowTracker({ changeTracker: 0 })).toBe(0);
  expect(hasComfyWorkflowTracker({ changeTracker: 0 })).toBe(false);
  expect(checkedWorkflowTracker({ changeTracker: 0 })).toBeNull();
  expect(checkedWorkflowTracker(undefined)).toBeNull();
  const proxy = { changeTracker: raw };
  expect(comfyWorkflowTracker(proxy)).toBe(raw);
});

test('updates inactive documents in order without sharing a replacement baseline', () => {
  const previous = { nodes: [] };
  const edited = { nodes: [1] };
  const view = { scale: 0.5, offset: [12, 40] };
  const writes: string[] = [];
  const tracker = new Proxy<Record<string, unknown>>(
    { activeState: previous, initialState: previous },
    {
      set(target, key, value) {
        writes.push(String(key));
        return Reflect.set(target, key, value);
      },
    },
  );
  restoreInactiveComfyDocument(tracker, edited, view);
  expect(writes).toEqual(['activeState', 'ds']);
  expect(comfyTrackedGraph(tracker)).toBe(edited);
  expect(comfyTrackedViewport(tracker)).toBe(view);
  expect(comfyTrackedBaseline(tracker)).toBe(previous);
  setComfyTrackedBaseline(tracker, edited);
  setComfyTrackedGraph(tracker, previous);
  expect(comfyTrackedBaseline(tracker)).toBe(edited);
  expect(comfyTrackedGraph(tracker)).toBe(previous);
  expect(comfyTrackedViewport(null)).toBeUndefined();
});

test('reads the current native tab array once and preserves row identity, order and malformed values', () => {
  const first = { filename: 'first' };
  const second = { filename: 'second' };
  const valid = [second, first, first];
  const mixed = [first, null, second];
  let reads = 0;
  const store = {
    get openWorkflows() {
      return ++reads === 1 ? valid : mixed;
    },
  };
  const error = new TypeError('Malformed native tabs');
  expect(requireComfyOpenWorkflows(store, () => error)).toBe(valid);
  expect(rawComfyOpenWorkflows(store)).toBe(mixed);
  expect(() => requireComfyOpenWorkflows(store, () => error)).toThrow(error);
  expect(reads).toBe(3);
  expect(rawComfyOpenWorkflows({})).toBeUndefined();
});

test('captures the current native reorder method once per operation', () => {
  const first = jest.fn();
  const next = jest.fn();
  const unavailable = jest.fn(() => new TypeError('Retired native action'));
  const values = [first, next, null];
  const store = {
    get reorderWorkflows() {
      return values.shift();
    },
  };
  const move = requireComfyWorkflowReorder(store, unavailable);
  move.call(store, 3, 1);
  move.call(store, 2, 0);
  requireComfyWorkflowReorder(store, unavailable).call(store, 1, 0);
  expect(first.mock.calls).toEqual([
    [3, 1],
    [2, 0],
  ]);
  expect(first.mock.contexts).toEqual([store, store]);
  expect(next.mock.contexts[0]).toBe(store);
  expect(unavailable).not.toHaveBeenCalled();
  expect(() => requireComfyWorkflowReorder(store, unavailable)).toThrow(TypeError);
});
