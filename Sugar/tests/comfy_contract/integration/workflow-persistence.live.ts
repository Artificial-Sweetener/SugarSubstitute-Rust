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
import { loadWorkflow, setting, waitForWorkflowRestore } from '../support/NativeWorkflow.js';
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
    expect.soft(measured.placement).toMatchObject({ x: 320, y: 480, width: expect.any(Number) });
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
