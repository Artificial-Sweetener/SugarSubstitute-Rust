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

import type { Page } from '@playwright/test';
import { importIntoBlank, waitForWorkflowRestore } from './NativeWorkflow.js';

interface NativeNoise {
  id: string | number;
  title: string;
  properties: Record<string, unknown>;
  widgets: { name: string; value: unknown }[];
}
interface Host {
  graph: {
    _nodes: {
      properties: { sugarcubes_cube: { instance_id: string; instance_alias: string } };
      subgraph: { add(n: NativeNoise): void; _nodes: NativeNoise[] };
    }[];
    serialize(): unknown;
  };
  loadGraphData(data: unknown): Promise<void>;
}

/** Attach an installed RandomNoise node to a real saved/reloaded Cube with stable seed identity. */
export async function seededNativeCube(page: Page) {
  await waitForWorkflowRestore(page);
  await importIntoBlank(page, 'use "Artificial-Sweetener/Base-Cubes/Compatibility.cube" as Swatch');
  return page.evaluate(async () => {
    const { app } = await import('/scripts/app.js'),
      host = app as unknown as Host;
    const cube = host.graph._nodes[0]!;
    const node = window.LiteGraph?.createNode('RandomNoise') as unknown as NativeNoise;
    if (!node) throw new Error('The host did not register RandomNoise');
    node.properties.sugarcubes_symbol = 'compatNoise';
    node.title = 'Job seed witness';
    cube.subgraph.add(node);
    await host.loadGraphData(JSON.parse(JSON.stringify(host.graph.serialize())));
    const saved = host.graph._nodes[0]!,
      identity = saved.properties.sugarcubes_cube;
    const noise = saved.subgraph._nodes.find(
      (n) => n.properties.sugarcubes_symbol === 'compatNoise',
    )!;
    const widget = noise.widgets.find((w) => w.name === 'noise_seed');
    if (!widget) throw new Error('RandomNoise did not restore its native noise_seed control');
    return {
      instanceId: identity.instance_id,
      alias: identity.instance_alias,
      nodeSymbol: 'compatNoise',
      inputName: widget.name,
      initial: widget.value,
    };
  });
}
