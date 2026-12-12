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
        afterConfigureGraph: async () => {
          await Promise.resolve();
          calls.push('canvasInputs.after');
        },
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

test('releases every owner before configuration and rebinds them after it, in dependency order', async () => {
  const { owners, calls } = recordingOwners({ value: null });
  const sequence = new HostGraphConfigurationSequence(owners);
  sequence.begin('workflow');
  await sequence.finish([], { graph: {} } as never);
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

test('adopts a retained root graph Comfy presents again, and leaves the bound one alone', async () => {
  const retained = { id: 'retained' };
  const bound = { value: {} as unknown };
  const { owners, calls } = recordingOwners(bound);
  const sequence = new HostGraphConfigurationSequence(owners);
  await sequence.adoptPresented(null);
  expect(calls).toEqual([]);
  await sequence.adoptPresented({ graph: retained } as never);
  expect(calls).toContain('lifecycle.before:undefined');
  expect(calls.at(-1)).toBe('history.false');
  expect(bound.value).toBe(retained);
  calls.length = 0;
  await sequence.adoptPresented({ graph: retained } as never);
  expect(calls).toEqual([]);
});

test('overlapping presentations of a retained workflow await the same input binding', async () => {
  const { owners, calls } = recordingOwners({ value: {} });
  let settle = () => {};
  const done = new Promise<void>((resolve) => {
    settle = resolve;
  });
  owners.canvasInputs.afterConfigureGraph = () => done;
  const sequence = new HostGraphConfigurationSequence(owners);
  const app = { graph: {} } as never;
  const first = sequence.adoptPresented(app);
  let ready = false;
  const second = sequence.adoptPresented(app).then(() => {
    ready = true;
  });
  await Promise.resolve();
  expect(ready).toBe(false);
  expect(calls.filter((call) => call === 'masonry.before')).toHaveLength(1);
  settle();
  await Promise.all([first, second]);
  expect(ready).toBe(true);
  expect(calls.filter((call) => call === 'masonry.after')).toHaveLength(1);
});
