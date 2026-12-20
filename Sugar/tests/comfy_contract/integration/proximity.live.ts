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
/** Measure native graph mutation notifications and the type rules used to select Cube connections. */
import { test, expect } from '../support/LiveComfy.js';
import { LINKED_IMAGES_WORKFLOW } from '../support/NativeWorkflow.js';
import type { ComfyGraph, ComfyNode } from '../../../frontend/comfyui/ui/types/graph.js';

test('Cube connections accept overlapping native slot unions and enforce strict wildcard rules', async ({
  loaded: page,
}, info) => {
  const measured = await page.evaluate(async () => {
    const module = '/extensions/SugarCubes/comfyui/ui/cube/connection/CubeConnectionTypePolicy.js';
    const {
      CubeConnectionTypePolicy,
      comfyConnectionLiteGraph,
    }: typeof import('../../../frontend/comfyui/ui/cube/connection/CubeConnectionTypePolicy.js') =
      await import(module);
    const policy = new CubeConnectionTypePolicy({
      getLiteGraph: () => comfyConnectionLiteGraph(globalThis.LiteGraph),
      logger: console,
    });
    return {
      looseUnion: policy.accepts(' Mask,Image ', 'image'),
      strictUnion: policy.accepts('image', 'mask,image', true),
      disjoint: policy.accepts('LATENT,MASK', 'IMAGE'),
      looseWildcard: policy.accepts(null, 'IMAGE'),
      strictWildcard: policy.accepts('*', 'IMAGE', true),
    };
  });
  await info.attach('measured-host-state', {
    body: JSON.stringify(measured),
    contentType: 'application/json',
  });
  expect(
    measured,
    'Cube wiring accepts intersecting slot unions and rejects disjoint types and strict wildcards',
  ).toEqual({
    looseUnion: true,
    strictUnion: true,
    disjoint: false,
    looseWildcard: true,
    strictWildcard: false,
  });
});

test('proximity refresh sees native link removal after two frames and node membership changes immediately', async ({
  loaded: page,
}, info) => {
  const measured = await page.evaluate(async (workflow) => {
    const { app } = await import('/scripts/app.js');
    const module =
      '/extensions/SugarCubes/comfyui/ui/overlays/proximity/ProximityGraphMutationTracker.js';
    const {
      ProximityGraphMutationTracker,
    }: typeof import('../../../frontend/comfyui/ui/overlays/proximity/ProximityGraphMutationTracker.js') =
      await import(module);
    const Graph = Object.getPrototypeOf(app.graph).constructor as new () => ComfyGraph & {
      configure(data: unknown): void;
      getNodeById(id: number): ComfyNode;
      removeLink(id: number | string): void;
      add(node: ComfyNode): void;
      remove(node: ComfyNode): void;
    };
    const graph = new Graph();
    graph.configure(workflow);
    const target = graph.getNodeById(2);
    const link = target.inputs?.[0]?.link;
    if (typeof link !== 'number' && typeof link !== 'string')
      throw Error('Expected a linked ImageInvert input after graph.configure');
    const frames: FrameRequestCallback[] = [];
    const refreshes: { onGraph: boolean; linked: boolean; member: boolean }[] = [];
    const tracker = new ProximityGraphMutationTracker(
      {
        isProximityEnabled: () => true,
        schedulePreview: (request) =>
          refreshes.push({
            onGraph: request.graph === graph,
            linked: target.inputs?.[0]?.link != null,
            member: graph.getNodeById(2) === target,
          }),
      },
      { raf: (callback) => frames.push(callback) },
    );
    const key = 'onConnectionChange';
    const prior = Object.getOwnPropertyDescriptor(graph, key);
    const previous = Reflect.get(graph, 'onNodeAdded');
    const failure = new Error('Blocked connection callback');
    let rejected = false;
    try {
      Object.defineProperty(graph, key, {
        configurable: true,
        set() {
          throw failure;
        },
      });
      try {
        tracker.attach(graph);
      } catch (error) {
        rejected = error === failure;
      }
    } finally {
      if (prior) Object.defineProperty(graph, key, prior);
      else Reflect.deleteProperty(graph, key);
    }
    const interrupted = {
      rejected,
      original: Reflect.get(graph, 'onNodeAdded') === previous,
      clean: !Reflect.get(graph, '__sugarcubes_proximity_mutation_wrapped'),
    };
    tracker.attach(graph);
    tracker.attach(graph);
    graph.removeLink(link);
    const refreshCounts = [refreshes.length];
    for (const time of [0, 16]) {
      frames.splice(0).forEach((callback) => callback(time));
      refreshCounts.push(refreshes.length);
    }
    graph.remove(target);
    const afterRemoval = refreshes.length;
    graph.add(target);
    tracker.dispose();
    return {
      refreshCounts,
      afterRemoval,
      refreshes,
      interrupted,
      released: Reflect.get(graph, 'onNodeAdded') === previous,
    };
  }, LINKED_IMAGES_WORKFLOW);
  await info.attach('measured-host-state', {
    body: JSON.stringify(measured),
    contentType: 'application/json',
  });
  expect
    .soft(
      measured.refreshCounts,
      'Link removal schedules one refresh after both endpoints have settled for two frames',
    )
    .toEqual([0, 0, 1]);
  expect(
    measured,
    'Removing and adding a real node refreshes proximity with its current graph membership',
  ).toMatchObject({
    interrupted: { rejected: true, original: true, clean: true },
    released: true,
    afterRemoval: 2,
    refreshes: [
      { onGraph: true, linked: false, member: true },
      { onGraph: true, linked: false, member: false },
      { onGraph: true, linked: false, member: true },
    ],
  });
});
