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
/** Exercise live Cube activation against Comfy serialization and the prompt-only output sink. */
import { test, expect } from '../support/LiveComfy.js';
import { importIntoBlank, waitForWorkflowRestore } from '../support/NativeWorkflow.js';

test('a Cube preserves active, muted and bypassed execution modes through prompt projection and workflow reopening', async ({
  loaded: page,
}) => {
  await waitForWorkflowRestore(page);
  await importIntoBlank(page, 'use "Artificial-Sweetener/Base-Cubes/Compatibility.cube" as Swatch');
  const result = await page.evaluate(async () => {
    const { app } = await import('/scripts/app.js');
    const root = '/extensions/SugarCubes/comfyui/ui/';
    const { getGraphNodes }: typeof import('../../../frontend/comfyui/ui/graph/GraphQuery.js') =
      await import(root + 'graph/GraphQuery.js');
    const {
      isCubeNode,
    }: typeof import('../../../frontend/comfyui/ui/cube/node/ComfyCubeNodeFactory.js') =
      await import(root + 'cube/node/ComfyCubeNodeFactory.js');
    const {
      setCubeFaceNodeExecutionMode,
      setCubeFaceNodeEnabled,
    }: typeof import('../../../frontend/comfyui/ui/surface/CubeFaceCardStateController.js') =
      await import(root + 'surface/CubeFaceCardStateController.js');
    const {
      createDefaultCubeSurfaceState,
    }: typeof import('../../../frontend/comfyui/ui/surface/CubeSurfaceState.js') = await import(
      root + 'surface/CubeSurfaceState.js'
    );
    const {
      CubeOutputPromptAdapter,
    }: typeof import('../../../frontend/comfyui/ui/cube/execution/CubeOutputPromptAdapter.js') =
      await import(root + 'cube/execution/CubeOutputPromptAdapter.js');
    const {
      NativeSubgraphBoundaryResolver,
    }: typeof import('../../../frontend/comfyui/ui/cube/graph/NativeSubgraphBoundaryResolver.js') =
      await import(root + 'cube/graph/NativeSubgraphBoundaryResolver.js');
    const host = app as typeof app & {
      graphToPrompt(): Promise<{
        workflow: { nodes: { id: unknown; mode: unknown }[] };
        output: Record<string, unknown>;
      }>;
      loadGraphData(data: unknown): Promise<void>;
    };
    const cube = () => {
      const found = getGraphNodes(host.graph).find(isCubeNode);
      if (!found) throw new Error('Imported Swatch missing from the root graph');
      return found;
    };
    const adapter = new CubeOutputPromptAdapter({
      getCubes: () => [cube()],
      boundaryResolver: new NativeSubgraphBoundaryResolver(console),
    });
    const state = createDefaultCubeSurfaceState();
    const observe = async () => {
      const current = cube();
      const { workflow, output } = await host.graphToPrompt();
      const prompt = { output };
      const projected = adapter.apply(prompt) as {
        output: Record<string, { class_type?: string }>;
      };
      return {
        nativeImageNodes: Object.values(output).filter(
          (entry) =>
            entry !== null &&
            typeof entry === 'object' &&
            'class_type' in entry &&
            entry.class_type === 'EmptyImage',
        ).length,
        live: current.mode,
        saved: workflow.nodes.find((n) => n.id === current.id)?.mode,
        sinkCount: Object.values(projected.output).filter(
          (entry) => entry.class_type === 'SugarCubes.CubeOutput',
        ).length,
        unchangedPrompt: projected === prompt,
      };
    };
    const active = await observe();
    setCubeFaceNodeExecutionMode(state, cube(), 2);
    const muted = await observe();
    setCubeFaceNodeEnabled(state, cube(), false);
    const bypassed = await observe();
    const saved = (await host.graphToPrompt()).workflow;
    await host.loadGraphData(saved);
    const reopened = await observe();
    setCubeFaceNodeEnabled(state, cube(), true);
    const restoredMuted = await observe();
    setCubeFaceNodeExecutionMode(state, cube(), 0);
    const restoredActive = await observe();
    return { active, muted, bypassed, reopened, restoredMuted, restoredActive };
  });
  await test.info().attach('measured-host-state', {
    body: JSON.stringify(result),
    contentType: 'application/json',
  });
  const active = { nativeImageNodes: 1, live: 0, saved: 0, sinkCount: 1, unchangedPrompt: false };
  const muted = { nativeImageNodes: 0, live: 2, saved: 2, sinkCount: 0, unchangedPrompt: true };
  const bypassed = { nativeImageNodes: 0, live: 4, saved: 4, sinkCount: 0, unchangedPrompt: true };
  expect(result).toEqual({
    active,
    muted,
    bypassed,
    reopened: bypassed,
    restoredMuted: muted,
    restoredActive: active,
  });
});

test('SugarScript reopens an active or bypassed native Cube and locates invalid execution modes', async ({
  request,
}, info) => {
  const compile = (source: string) =>
    request.post('/api/sugarcubes/v2/sugarscript/compile', { data: { source } });
  const initial = await compile(
    'use "Artificial-Sweetener/Base-Cubes/Compatibility.cube" as Swatch',
  );
  await expect(initial).toBeOK();
  const { workflow }: { workflow: { nodes: { mode?: unknown }[] } } = await initial.json();
  expect(workflow.nodes).toHaveLength(1);
  const observed = [];
  for (const mode of [0, 4, true, 5]) {
    const candidate = structuredClone(workflow);
    candidate.nodes[0]!.mode = mode;
    const render = await request.post('/api/sugarcubes/v2/sugarscript/render', {
      data: { workflow: candidate },
    });
    if (!render.ok()) {
      observed.push({ mode, status: render.status(), diagnostic: await render.text() });
      continue;
    }
    const { source }: { source: string } = await render.json();
    const reopened = await compile(source);
    await expect(reopened).toBeOK();
    const result: {
      plan: { instances: { bypassed: boolean }[] };
      workflow: { nodes: { mode?: unknown }[] };
    } = await reopened.json();
    observed.push({
      mode,
      source,
      bypassed: result.plan.instances[0]?.bypassed,
      saved: result.workflow.nodes[0]?.mode,
    });
  }
  await info.attach('measured-host-state', {
    body: JSON.stringify(observed),
    contentType: 'application/json',
  });
  expect(observed).toMatchObject([
    { mode: 0, bypassed: false, saved: 0 },
    { mode: 4, bypassed: true, saved: 4 },
    { mode: true, status: 422, diagnostic: expect.stringContaining('nodes[0].mode') },
    { mode: 5, status: 422, diagnostic: expect.stringContaining('nodes[0].mode') },
  ]);
});
