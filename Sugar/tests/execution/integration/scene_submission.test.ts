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
/** Prove that every scene of a press runs, in order, whatever the page does while they are sent. */
import { jest } from '@jest/globals';
import { createCubeHostExecution } from '../../../frontend/comfyui/ui/cube/execution/CubeHostExecutionComposition.js';
import { NativeSubgraphBoundaryResolver } from '../../../frontend/comfyui/ui/cube/graph/NativeSubgraphBoundaryResolver.js';
import { ComfyWorkflowExecutionRuntime } from '../../../frontend/comfyui/ui/execution/infrastructure/ComfyWorkflowExecutionRuntime.js';
import type { ComfyGraph } from '../../../frontend/comfyui/ui/types/graph.js';
import { ComfyQueueHost } from '../support/comfy_queue_host.js';
import { workflowFixture } from '../support/workflow_host.js';
import { WorkflowTestClock } from '../support/workflow_results.js';

/** The browser's reply object, which this DOM lacks, as far as ComfyUI's API client reads it. */
class PageResponse {
  readonly ok = true;
  readonly status = 200;
  constructor(private readonly body: string) {}
  async json(): Promise<unknown> {
    return JSON.parse(this.body) as unknown;
  }
}
Object.assign(globalThis, { Response: PageResponse });

const SCENES = '**Morning\nsunrise\n\n**Noon\nblue sky\n\n**Night\nstars';
const ALL = ['sunrise', 'blue sky', 'stars'];

/** Compose the page's queue owners over a ComfyUI showing a workflow with three scenes. */
function fixture(cubes: boolean) {
  const shown = workflowFixture('scenes');
  const other = workflowFixture('other');
  const host = new ComfyQueueHost(
    shown,
    new Map([
      [shown, SCENES],
      [other, 'a teapot'],
    ]),
    cubes,
  );
  host.extensionManager.workflow.openWorkflows.push(other);
  Object.defineProperty(host, 'graph', { get: () => host.liveGraph });
  const logger = { debug: jest.fn(), warn: jest.fn(), error: jest.fn() };
  let key = 0;
  const execution = new ComfyWorkflowExecutionRuntime({
    app: host,
    api: host.api,
    logger,
    createNode: () => null,
    resolveWildcards: () => false,
    canvasTargets: () => [],
    nextKey: () => String(++key),
    clock: new WorkflowTestClock(),
    previewVisibility: { read: () => true, subscribe: () => () => undefined },
    previewUrls: { create: () => '', revoke: () => undefined },
  });
  const { queue } = createCubeHostExecution({
    api: host.api,
    execution,
    logger,
    boundaryResolver: new NativeSubgraphBoundaryResolver(logger),
    getGraph: () => host.liveGraph as ComfyGraph,
    getCubes: () => [],
    getStack: () => null,
    applyProximity: (payload) => payload,
    prepareRelations: (payload) => {
      execution.assertCurrentPrompt(payload);
      return payload;
    },
    preflight: () => undefined,
  });
  execution.install();
  queue.install();
  return { host, server: host.server, execution, other };
}

describe.each([
  { route: 'SugarCubes runs', cubes: true },
  { route: 'ComfyUI runs', cubes: false },
])('a workflow $route', ({ cubes }) => {
  test('runs every scene in order at the end of the queue', async () => {
    const { host, server } = fixture(cubes);
    await host.queuePrompt(0);
    expect(server.finish()).toEqual(ALL);
  });

  test('runs every scene in order at the front of an idle queue', async () => {
    const { host, server } = fixture(cubes);
    await host.queuePrompt(-1);
    expect(server.finish()).toEqual(ALL);
  });

  test('runs every scene in order at the front of a busy queue, ahead of what waits', async () => {
    const { host, server } = fixture(cubes);
    await server.enqueue('running', false, null);
    await server.enqueue('waiting', false, null);
    await host.queuePrompt(-1);
    expect(server.finish()).toEqual(['running', ...ALL, 'waiting']);
  });

  test('runs every scene when another workflow is opened while they are sent', async () => {
    const { host, server, other } = fixture(cubes);
    const release = server.holdAfter(0);
    const press = host.queuePrompt(0);
    await server.arrived(1);
    await host.loadGraphData({}, true, true, other);
    release();
    await press;
    expect(host.refused).toEqual([]);
    expect(server.finish()).toEqual(ALL);
  });

  test('queues one chosen scene once while all of them are being sent', async () => {
    const { host, server, execution } = fixture(cubes);
    const release = server.holdAfter(0);
    const press = host.queuePrompt(0);
    await server.arrived(1);
    const chosen = execution.scenes.queueScene('noon');
    release();
    await press;
    await expect(chosen).resolves.toBe('queued');
    expect(server.finish()).toEqual([...ALL, 'blue sky']);
  });

  test("ComfyUI's Clear also drops the scenes that were not sent yet", async () => {
    const { host, server } = fixture(cubes);
    const release = server.holdAfter(1);
    const press = host.queuePrompt(0, 2);
    await server.arrived(2);
    const cleared = host.api.clearItems('queue');
    release();
    await Promise.all([press, cleared]);
    expect(host.refused).toEqual([]);
    expect(server.arrivals).toBe(2);
    expect(server.finish()).toEqual(['sunrise']);
    await host.queuePrompt(0);
    expect(server.finish()).toEqual(['sunrise', ...ALL]);
  });
});
