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
/** Place a real imported Cube after moving the pointer over a transformed native canvas. */
import { expect, test } from '../support/LiveComfy.js';
import { waitForWorkflowRestore } from '../support/NativeWorkflow.js';
import type { ComfyGraph } from '../../../frontend/comfyui/ui/types/graph.js';
import type { CubePlacementCanvas } from '../../../frontend/comfyui/ui/import/ComfyCanvasDropOriginAdapter.js';

test(
  'a SugarScript import places its Cube at the last native canvas pointer after zoom and pan',
  { tag: '@browser' },
  async ({ loaded: page }, info) => {
    await waitForWorkflowRestore(page);
    await page.evaluate(async () => {
      const { app } = await import('/scripts/app.js');
      const host = app as typeof app & { loadGraphData(data: unknown): Promise<void> };
      await host.loadGraphData({
        version: 0.4,
        last_node_id: 0,
        last_link_id: 0,
        nodes: [],
        links: [],
        groups: [],
        config: {},
        extra: {},
      });
      const canvas = (app as unknown as { canvas: CubePlacementCanvas }).canvas;
      if (!canvas.ds?.offset) throw new Error('Native drawing canvas has no zoom or offset.');
      canvas.ds.scale = 2;
      canvas.ds.offset[0] = 17;
      canvas.ds.offset[1] = -11;
    });
    const drawing = page.locator('#graph-canvas');
    const box = await drawing.boundingBox();
    if (!box) throw new Error('The native drawing element has no visible bounds.');
    const pointer = [Math.floor(box.width / 3), Math.floor(box.height / 3)] as const;
    await page.mouse.move(box.x + pointer[0], box.y + pointer[1]);
    const result = await page.evaluate(async () => {
      const { app } = await import('/scripts/app.js');
      const native = (app as unknown as { canvas: CubePlacementCanvas }).canvas;
      const lastPointer = Array.from(native.last_mouse_position ?? []);
      await window.SugarCubes.importSugarScript(
        'use "Artificial-Sweetener/Base-Cubes/Compatibility.cube" as Swatch',
      );
      const cube = (app.graph as ComfyGraph | undefined)?._nodes?.find(
        (node) => node.properties?.sugarcubes_cube,
      );
      return { lastPointer, position: cube?.pos ? Array.from(cube.pos) : null };
    });
    const expected = [pointer[0] / 2 - 17, pointer[1] / 2 + 11];
    await info.attach('measured-host-state', {
      contentType: 'application/json',
      body: JSON.stringify({ pointer, expected, ...result }),
    });
    expect
      .soft(
        result.lastPointer,
        'S12: the mounted canvas records the pointer relative to its drawing element',
      )
      .toEqual(pointer);
    expect(
      result.position,
      'S12: the imported Cube is placed at the recorded pointer in graph coordinates',
    ).toEqual(expected);
  },
);
