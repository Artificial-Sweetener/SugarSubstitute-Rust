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
/** Prove graph owners are released and rebound in order, and a presented graph is adopted once. */
import { expect, test } from '@jest/globals';

import {
  HostGraphConfigurationSequence,
  type HostGraphConfigurationOwners,
} from '../../../frontend/comfyui/ui/cube/HostGraphConfigurationSequence.js';

/** Owners that record each call, with the Cube runtime bound to the given root graph. */
function recordingOwners(boundGraph: { value: unknown }): {
  owners: HostGraphConfigurationOwners;
  calls: string[];
} {
  const calls: string[] = [];
  const participant = (name: string) => ({
    beforeConfigureGraph: () => void calls.push(`${name}.before`),
    afterConfigureGraph: () => void calls.push(`${name}.after`),
  });
  return {
    calls,
    owners: {
      canvasInputs: {
        beforeConfigureGraph: () => void calls.push('canvasInputs.before'),
        afterConfigureGraph: () => void calls.push('canvasInputs.after'),
      },
      history: { setConfiguring: (configuring) => void calls.push(`history.${configuring}`) },
      relations: participant('relations'),
      masonry: participant('masonry'),
      canvas: participant('canvas'),
      picker: { closeAddMenu: () => void calls.push('picker.close') },
      lifecycle: {
        beforeConfigureGraph: (graphData) =>
          void calls.push(`lifecycle.before:${String(graphData)}`),
        afterConfigureGraph: (_missing, app) => {
          calls.push('lifecycle.after');
          boundGraph.value = app.graph;
        },
      },
      boundElsewhere: (rootGraph) => rootGraph !== boundGraph.value,
    },
  };
}

test('rebinds every owner in dependency order before Comfy goes on with the load', () => {
  const { owners, calls } = recordingOwners({ value: null });
  const sequence = new HostGraphConfigurationSequence(owners);
  sequence.begin('workflow');
  // Until the hook returns Comfy still saves drafts under the previous tab: it gets no promise.
  expect(sequence.finish([], { graph: {} } as never)).toBeUndefined();
  expect(calls).toEqual([
    'canvasInputs.before',
    'history.true',
    'relations.before',
    'masonry.before',
    'canvas.before',
    'picker.close',
    'lifecycle.before:workflow',
    'lifecycle.after',
    'canvas.after',
    'masonry.after',
    'relations.after',
    'canvasInputs.after',
    'history.false',
  ]);
});

test('adopts a retained root graph Comfy presents again, and leaves the bound one alone', () => {
  const retained = { id: 'retained' };
  const bound = { value: {} as unknown };
  const { owners, calls } = recordingOwners(bound);
  const sequence = new HostGraphConfigurationSequence(owners);
  sequence.adoptPresented(null);
  expect(calls).toEqual([]);
  sequence.adoptPresented({ graph: retained } as never);
  expect(calls).toContain('lifecycle.before:undefined');
  expect(calls.at(-1)).toBe('history.false');
  expect(bound.value).toBe(retained);
  calls.length = 0;
  sequence.adoptPresented({ graph: retained } as never);
  expect(calls).toEqual([]);
});

test.each(['begin', 'lifecycle', 'input'] as const)(
  'releases history and preserves a failed %s hook for the next load',
  (where) => {
    const bound = { value: null as unknown };
    const { owners, calls } = recordingOwners(bound);
    const sequence = new HostGraphConfigurationSequence(owners);
    const failure = new Error('native load failed');
    const fail = () => {
      throw failure;
    };
    const original = { ...owners };
    if (where === 'begin') owners.relations = { ...owners.relations, beforeConfigureGraph: fail };
    if (where === 'lifecycle')
      owners.lifecycle = { ...owners.lifecycle, afterConfigureGraph: fail };
    if (where === 'input')
      owners.canvasInputs = { ...owners.canvasInputs, afterConfigureGraph: fail };
    const old = { graph: { id: 'failed' } } as never;
    expect(() => sequence.adoptPresented(old)).toThrow(failure);
    expect(calls.at(-1)).toBe('history.false');
    Object.assign(owners, original);
    const next = { id: 'next' };
    sequence.adoptPresented({ graph: next } as never);
    expect(bound.value).toBe(next);
    expect(calls.filter((c) => c === 'history.false')).toHaveLength(2);
  },
);

test('a late host completion cannot bind the previous graph or unpause the current load', () => {
  const bound = { value: null as unknown };
  const { owners, calls } = recordingOwners(bound);
  const sequence = new HostGraphConfigurationSequence(owners);
  const previous: unknown[] = [];
  const current: unknown[] = [];
  sequence.begin({}, previous);
  sequence.begin({}, current);
  sequence.finish(previous, { graph: { id: 'previous' } } as never);
  expect(bound.value).toBeNull();
  expect(calls).not.toContain('history.false');
  const graph = { id: 'current' };
  sequence.finish(current, { graph } as never);
  expect(bound.value).toBe(graph);
  expect(calls.filter((c) => c === 'history.false')).toHaveLength(1);
});
