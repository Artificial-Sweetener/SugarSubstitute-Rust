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
/** Save a real graph while Plugin Mode mounts and removes its virtual Overrides card. */
import { test, expect } from '../support/LiveComfy.js';
import {
  importIntoBlank,
  loadWorkflow,
  setting,
  waitForWorkflowRestore,
} from '../support/NativeWorkflow.js';
import type { ComfyNode } from '../../../frontend/comfyui/ui/types/graph.js';

test('Plugin Mode saves Overrides placement without adding its presentation node to the workflow', async ({
  loaded: page,
}) => {
  await waitForWorkflowRestore(page);
  await setting(page, 'SugarCubes.Appearance.PluginMode', false);
  await loadWorkflow(page);
  const prior = await page.evaluateHandle(async () => {
    const { app } = await import('/scripts/app.js');
    return Reflect.get(app.graph, 'onSerialize') as unknown;
  });
  const card = page.locator('.sc-overrides-toolbar[data-sc-overrides-graph]');
  try {
    await setting(page, 'SugarCubes.Appearance.PluginMode', true);
    await expect(card).toBeAttached();
    const measured = await page.evaluate(async () => {
      const { app } = await import('/scripts/app.js');
      const graph = app.graph as unknown as {
        readonly nodes: ComfyNode[];
        extra: Record<string, unknown>;
        serialize(): { nodes: ComfyNode[]; extra: Record<string, unknown> };
      };
      const node = graph.nodes.find((node) => node.type === 'SugarCubes/GlobalOverrides');
      if (!node?.pos) throw new Error('The native graph lacks the mounted Global Overrides card.');
      node.pos[0] = 320;
      node.pos[1] = 480;
      graph.extra = { ...graph.extra, compatibilityFixture: 'keep' };
      const saved = graph.serialize();
      return {
        nodes: saved.nodes.map(({ id, type }) => ({ id, type })),
        placement: saved.extra.sugarcubes_override_card,
        retained: saved.extra.compatibilityFixture,
      };
    });
    await test.info().attach('measured-host-state', {
      body: JSON.stringify(measured),
      contentType: 'application/json',
    });
    expect.soft(measured.nodes).toEqual([{ id: 1, type: 'EmptyImage' }]);
    expect.soft(measured.placement).toEqual({ x: 320, y: 480, width: 400 });
    expect.soft(measured.retained).toBe('keep');
    await setting(page, 'SugarCubes.Appearance.PluginMode', false);
    await expect(card).toHaveCount(0);
    const restored = await page.evaluate(async (prior) => {
      const { app } = await import('/scripts/app.js');
      return Reflect.get(app.graph, 'onSerialize') === prior;
    }, prior);
    expect(restored, 'Removing the virtual card restores the preceding host serializer').toBe(true);
  } finally {
    await prior.dispose();
    await setting(page, 'SugarCubes.Appearance.PluginMode', false);
  }
});

test('reopening an exported Cube restores its input and output connections from saved boundary links', async ({
  loaded: page,
}, info) => {
  await importIntoBlank(page, 'use "Artificial-Sweetener/Base-Cubes/Compatibility.cube" as Swatch');
  const result = await page.evaluate(async () => {
    interface Port {
      name: string;
      linkIds?: number[];
    }
    interface Link {
      id: number;
      origin_id: number | string;
      origin_slot: number;
      target_id: number | string;
      target_slot: number;
      type: string;
    }
    interface Saved<LinkForm = Link> {
      definitions: { subgraphs: { inputs: Port[]; outputs: Port[]; links: LinkForm[] }[] };
    }
    const { app } = await import('/scripts/app.js');
    const host = app as unknown as {
      graph: { serialize(): Saved };
      loadGraphData(data: Saved): Promise<void>;
    };
    const path = '/extensions/SugarCubes/comfyui/ui/cube/CubeSerializedBoundaryRepair.js';
    const {
      repairCubeBoundaryLinks,
    }: typeof import('../../../frontend/comfyui/ui/cube/CubeSerializedBoundaryRepair.js') =
      await import(path);
    function definition<LinkForm>(workflow: Saved<LinkForm>) {
      const defs = workflow.definitions.subgraphs;
      if (defs.length !== 1 || !defs[0])
        throw new Error('Saving Swatch must retain exactly one Cube definition.');
      return defs[0];
    }
    function ports(workflow: Saved<unknown>) {
      const { inputs, outputs } = definition(workflow);
      const view = ({ name, linkIds }: Port) => ({ name, ids: linkIds ?? [] });
      return { inputs: inputs.map(view), outputs: outputs.map(view) };
    }
    const saved = structuredClone(host.graph.serialize());
    const original = ports(saved);
    const def = definition(saved);
    for (const port of [...def.inputs, ...def.outputs]) delete port.linkIds;
    const legacy: Saved<Link | unknown[]> = structuredClone(saved);
    definition(legacy).links = def.links.map(
      ({ id, origin_id, origin_slot, target_id, target_slot, type }) => [
        id,
        origin_id,
        origin_slot,
        target_id,
        target_slot,
        type,
      ],
    );
    const repaired = repairCubeBoundaryLinks(legacy);
    const tuplePorts = ports(legacy);
    await host.loadGraphData(saved);
    return { original, repaired, tuplePorts, reopened: ports(host.graph.serialize()) };
  });
  await info.attach('measured-host-state', {
    body: JSON.stringify(result),
    contentType: 'application/json',
  });
  expect(result.original.inputs).toEqual([{ name: 'input.width', ids: [expect.any(Number)] }]);
  expect(result.original.outputs).toEqual([{ name: 'image', ids: [expect.any(Number)] }]);
  expect(result.repaired).toBe(2);
  expect(result.tuplePorts).toEqual(result.original);
  expect(result.reopened).toEqual(result.original);
});
