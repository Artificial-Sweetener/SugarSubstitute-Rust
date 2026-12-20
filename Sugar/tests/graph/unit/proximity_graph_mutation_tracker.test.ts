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
/**
 * Verify bounded proximity refreshes at LiteGraph mutation boundaries.
 */

import { jest } from '@jest/globals';
import type { ComfyGraph } from '../../../frontend/comfyui/ui/types/graph.js';
import { ProximityGraphMutationTracker } from '../../../frontend/comfyui/ui/overlays/proximity/ProximityGraphMutationTracker.js';

interface MutableTestGraph extends ComfyGraph {
  onNodeAdded?: (this: ComfyGraph, value: unknown) => unknown;
  onNodeRemoved?: (this: ComfyGraph, value: unknown) => unknown;
  onConnectionChange?: (this: ComfyGraph, value: unknown) => unknown;
  onNodeConnectionChange?: (this: ComfyGraph, value: unknown) => unknown;
  removeLink?: (this: ComfyGraph, value: unknown) => unknown;
}

describe('ProximityGraphMutationTracker', () => {
  function createHarness(graph: MutableTestGraph): {
    tracker: ProximityGraphMutationTracker;
    schedulePreview: jest.Mock;
    frames: FrameRequestCallback[];
  } {
    const frames: FrameRequestCallback[] = [];
    const schedulePreview = jest.fn();
    const tracker = new ProximityGraphMutationTracker(
      {
        isProximityEnabled: () => true,
        schedulePreview,
      },
      {
        raf: (callback) => {
          frames.push(callback);
          return frames.length;
        },
      },
    );
    tracker.attach(graph);
    return { tracker, schedulePreview, frames };
  }

  test('creates inventory callbacks and refreshes once per mutation', () => {
    const graph: MutableTestGraph = {};
    const { schedulePreview } = createHarness(graph);

    graph.onNodeAdded?.({});
    graph.onNodeRemoved?.({});

    expect(schedulePreview).toHaveBeenCalledTimes(2);
    expect(schedulePreview).toHaveBeenNthCalledWith(1, { graph });
    expect(schedulePreview).toHaveBeenNthCalledWith(2, { graph });
  });

  test('preserves callback context, arguments, and return values', () => {
    const graph: MutableTestGraph = {};
    const original = jest.fn(function callback(this: ComfyGraph, value: unknown) {
      expect(this).toBe(graph);
      return value;
    });
    graph.onNodeAdded = original;
    createHarness(graph);
    const marker = {};

    const result = graph.onNodeAdded?.(marker);

    expect(original).toHaveBeenCalledWith(marker);
    expect(result).toBe(marker);
  });

  test('coalesces ownership callbacks until two graph-settling frames pass', () => {
    const graph: MutableTestGraph = {};
    const { schedulePreview, frames } = createHarness(graph);

    graph.onConnectionChange?.({});
    graph.onNodeConnectionChange?.({});

    expect(schedulePreview).not.toHaveBeenCalled();
    frames.splice(0).forEach((callback) => callback(0));
    expect(schedulePreview).not.toHaveBeenCalled();
    frames.splice(0).forEach((callback) => callback(16));
    expect(schedulePreview).toHaveBeenCalledTimes(1);
    expect(schedulePreview).toHaveBeenCalledWith({ graph });
  });

  test('observes removeLink while preserving its contract', () => {
    const graph: MutableTestGraph = {};
    const removed = {};
    const original = jest.fn(function removeLink(this: ComfyGraph, value: unknown) {
      expect(this).toBe(graph);
      return value === removed;
    });
    graph.removeLink = original;
    const { schedulePreview, frames } = createHarness(graph);

    const result = graph.removeLink?.(removed);

    expect(result).toBe(true);
    expect(original).toHaveBeenCalledWith(removed);
    expect(schedulePreview).not.toHaveBeenCalled();
    frames.splice(0).forEach((callback) => callback(0));
    frames.splice(0).forEach((callback) => callback(16));
    expect(schedulePreview).toHaveBeenCalledTimes(1);
  });

  test('attaches only once to a graph', () => {
    const graph: MutableTestGraph = {};
    const { tracker, schedulePreview } = createHarness(graph);
    const callback = graph.onNodeAdded;

    tracker.attach(graph);
    graph.onNodeAdded?.({});

    expect(graph.onNodeAdded).toBe(callback);
    expect(schedulePreview).toHaveBeenCalledTimes(1);
  });

  test('does not schedule work while proximity is disabled', () => {
    const graph: MutableTestGraph = {};
    const schedulePreview = jest.fn();
    const tracker = new ProximityGraphMutationTracker(
      {
        isProximityEnabled: () => false,
        schedulePreview,
      },
      null,
    );
    tracker.attach(graph);

    graph.onNodeAdded?.({});
    graph.onConnectionChange?.({});

    expect(schedulePreview).not.toHaveBeenCalled();
  });
  test('shares callbacks with marker tracking and restores only owned hooks on teardown', () => {
    const original = jest.fn(() => 19),
      dirty = jest.fn();
    const graph: MutableTestGraph = { onNodeAdded: original };
    const { tracker, schedulePreview, frames } = createHarness(graph);
    const installed = graph.onNodeAdded;
    const report = jest.fn();
    tracker.attach(graph, dirty, report);
    expect(report).toHaveBeenCalledWith(true);
    expect(graph.__sugarcubes_proximity_mutation_wrapped).toBe(true);
    tracker.attach(graph);
    expect(graph.onNodeAdded).toBe(installed);
    expect(graph.onNodeAdded?.(42)).toBe(19);
    expect(dirty).toHaveBeenCalledWith({ graph, reason: 'onNodeAdded' });
    expect(schedulePreview).toHaveBeenCalledTimes(1);
    graph.onConnectionChange?.(42);
    const replacement = jest.fn();
    graph.onNodeRemoved = replacement;
    tracker.dispose();
    expect(report).toHaveBeenLastCalledWith(false);
    expect(graph.__sugarcubes_proximity_mutation_wrapped).toBe(false);
    while (frames.length) frames.shift()?.(0);
    expect(graph.onNodeAdded).toBe(original);
    expect(graph.onNodeRemoved).toBe(replacement);
    expect(graph.onConnectionChange).toBeUndefined();
    expect(schedulePreview).toHaveBeenCalledTimes(1);
    expect(dirty).toHaveBeenCalledTimes(2);
  });

  test('queued and held callbacks cannot cross a configuration on a reused graph', () => {
    const native = jest.fn(() => 11);
    const graph: MutableTestGraph = { onNodeAdded: native };
    const { tracker, schedulePreview, frames } = createHarness(graph);
    const held = graph.onNodeAdded!;
    graph.onConnectionChange?.(1);
    tracker.detach(graph);
    tracker.attach(graph);
    expect(held.call(graph, 2)).toBe(11);
    while (frames.length) frames.shift()?.(0);
    expect(schedulePreview).not.toHaveBeenCalled();
    expect(graph.onNodeAdded?.(3)).toBe(11);
    expect(native).toHaveBeenCalledTimes(2);
    expect(schedulePreview).toHaveBeenCalledTimes(1);
    tracker.dispose();
  });
});

test.each(['locked', 'setter', 'report'])(
  'retries graph mutation installation after a failed %s',
  (mode) => {
    const schedulePreview = jest.fn();
    const tracker = new ProximityGraphMutationTracker(
      { isProximityEnabled: () => true, schedulePreview },
      null,
    );
    const original = jest.fn(() => 11);
    const graph: MutableTestGraph = { onNodeAdded: original };
    const failure = new Error(mode);
    if (mode === 'locked')
      Object.defineProperty(graph, 'onConnectionChange', {
        configurable: true,
        writable: false,
        value: () => 9,
      });
    if (mode === 'setter')
      Object.defineProperty(graph, 'onConnectionChange', {
        configurable: true,
        set() {
          throw failure;
        },
      });
    const report = jest.fn((active: boolean) => {
      if (active && mode === 'report') throw failure;
    });
    let caught: unknown;
    try {
      tracker.attach(graph, null, report);
    } catch (error) {
      caught = error;
    }
    if (mode === 'locked') expect(caught).toBeInstanceOf(TypeError);
    else expect(caught).toBe(failure);
    expect(graph.onNodeAdded).toBe(original);
    expect(graph.onNodeAdded?.(1)).toBe(11);
    expect(schedulePreview).not.toHaveBeenCalled();
    expect(Object.hasOwn(graph, 'onNodeRemoved')).toBe(false);
    expect(Object.hasOwn(graph, '__sugarcubes_proximity_mutation_wrapped')).toBe(false);
    Reflect.deleteProperty(graph, 'onConnectionChange');
    tracker.attach(graph);
    expect(graph.onConnectionChange).toBeInstanceOf(Function);
    expect(graph.onNodeAdded?.(2)).toBe(11);
    expect(schedulePreview).toHaveBeenCalledTimes(1);
    tracker.dispose();
    expect(graph.onNodeAdded).toBe(original);
  },
);

test('keeps the earlier draw observer when adding a dirty callback fails', () => {
  const graph: MutableTestGraph = {};
  const tracker = new ProximityGraphMutationTracker(
    { isProximityEnabled: () => false, schedulePreview: jest.fn() },
    null,
  );
  const original = jest.fn(),
    refused = jest.fn(),
    report = jest.fn();
  const failure = new Error('rejected');
  tracker.attach(graph, original);
  expect(() =>
    tracker.attach(graph, refused, (active) => {
      if (active) throw failure;
    }),
  ).toThrow(failure);
  graph.onNodeAdded?.(1);
  expect(original).toHaveBeenCalledTimes(1);
  expect(refused).not.toHaveBeenCalled();
  tracker.attach(graph, undefined, report);
  tracker.dispose();
  expect(report.mock.calls).toEqual([[true], [false]]);
});

test('releases every retained graph in reverse order when a dirty callback throws', () => {
  const first: MutableTestGraph = {},
    second: MutableTestGraph = {};
  const tracker = new ProximityGraphMutationTracker(
    { isProximityEnabled: () => false, schedulePreview: jest.fn() },
    null,
  );
  const failure = new Error('cleanup');
  const calls: string[] = [];
  tracker.attach(first, null, (active) => {
    if (!active) calls.push('first');
  });
  tracker.attach(second, null, (active) => {
    if (!active) {
      calls.push('second');
      throw failure;
    }
  });
  expect(() => tracker.dispose()).toThrow(failure);
  expect(calls).toEqual(['second', 'first']);
  for (const graph of [first, second]) {
    expect(Object.hasOwn(graph, 'onNodeAdded')).toBe(false);
    expect(graph.__sugarcubes_proximity_mutation_wrapped).toBe(false);
  }
  tracker.dispose();
  expect(calls).toHaveLength(2);
});
