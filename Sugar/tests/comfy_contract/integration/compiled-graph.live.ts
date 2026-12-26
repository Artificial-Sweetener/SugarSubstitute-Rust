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
/** Compare exported node identities and dimension discovery with the running graph. */
import { test, expect } from '../support/LiveComfy.js';
import { loadWorkflow, waitForWorkflowRestore, setting } from '../support/NativeWorkflow.js';

test('the registered Cube output and ordinary image node keep their native export names and canvas labels', async ({
  loaded: page,
  request,
}, info) => {
  const expected = {
    'SugarCubes.CubeOutput': {
      name: 'SugarCubes.CubeOutput',
      display_name: 'Cube Output',
      output: ['*'],
    },
    ImageScale: { name: 'ImageScale', display_name: 'Upscale Image', output: ['IMAGE'] },
  };
  const response = await request.get('/api/sugar-test-host/export-registered-labels');
  await expect(response).toBeOK();
  const exported: unknown = await response.json();
  await waitForWorkflowRestore(page);
  await setting(page, 'Comfy.VueNodes.Enabled', true);
  await loadWorkflow(page);
  const created = await page.evaluate(async () => {
    const { app } = await import('/scripts/app.js');
    const node = window.LiteGraph?.createNode('ImageScale');
    if (!node)
      throw new Error('Installed LiteGraph could not create ImageScale after Cube registration.');
    node.pos = [220, 240];
    app.graph.add(node);
    return String(node.id);
  });
  const card = page.locator('.lg-node[data-node-id="' + created + '"]');
  await info.attach('measured-host-state', {
    contentType: 'application/json',
    body: JSON.stringify(exported),
  });
  expect
    .soft(
      exported,
      'P18: the installed exporter looks up the Cube and ordinary class with separate display labels',
    )
    .toEqual(expected);
  await expect(
    card.getByText('Upscale Image', { exact: true }).first(),
    'P18: the ordinary node still displays its registered label after Cube registration',
  ).toBeVisible();
});

test('dimension discovery measures the selected output compiled from the mounted workflow', async ({
  loaded: page,
}, info) => {
  await waitForWorkflowRestore(page);
  await loadWorkflow(page);
  const measurements: unknown[] = [];
  page.on('response', async (response) => {
    if (response.url().endsWith('/measure') && response.ok())
      measurements.push(await response.json());
  });
  const actual = await page.evaluate(async () => {
    const { app } = await import('/scripts/app.js');
    const { api } = await import('/scripts/api.js');
    const path = '/extensions/SugarCubes/comfyui/ui/editor_actions/infrastructure/';
    const {
      ComfyDimensionDiscovery,
    }: typeof import('../../../frontend/comfyui/ui/editor_actions/infrastructure/ComfyDimensionDiscovery.js') =
      await import(path + 'ComfyDimensionDiscovery.js');
    const {
      ComfySpatialProbeClient,
    }: typeof import('../../../frontend/comfyui/ui/editor_actions/infrastructure/ComfySpatialProbeClient.js') =
      await import(path + 'ComfySpatialProbeClient.js');
    interface Node {
      id: number;
      connect(slot: number, target: Node, input: number): unknown;
      title: string;
    }
    const graph = app.graph as unknown as { getNodeById(id: number): Node; add(node: Node): void };
    const source = graph.getNodeById(1);
    const output = window.LiteGraph?.createNode('PreviewImage') as unknown as Node;
    output.title = 'Dimension witness';
    graph.add(output);
    source.connect(0, output, 0);
    const field = (name: string) => ({
      read: () => (name === 'width' ? 32 : 16),
      write: () => {},
      disabled: () => false,
      targets: () => [{ nodeId: String(source.id), inputName: name }],
    });
    const discovery = new ComfyDimensionDiscovery(
      app,
      async (payload) => payload,
      new ComfySpatialProbeClient(
        (path, options) => api.fetchApi(path, options),
        (error) => console.error(error),
      ),
    );
    const probe = await discovery.prepare({ width: field('width'), height: field('height') });
    const outputId = String(output.id) + '/images';
    try {
      return {
        offers: probe.outputs,
        expectedId: outputId,
        id: String(output.id),
        scale: await probe.discover(outputId),
      };
    } finally {
      probe.dispose();
    }
  });
  await expect.poll(() => measurements.length).toBe(1);
  await info.attach('measured-host-state', {
    contentType: 'application/json',
    body: JSON.stringify({ actual, measurements }),
  });
  expect(
    actual.offers,
    'S104: only the selected native workflow output is offered with its unique title',
  ).toEqual([{ id: actual.expectedId, label: 'Dimension witness · ' + actual.id }]);
  expect(actual.scale).toBe(1);
  expect(
    measurements,
    'S104: both non-square native probe inputs pass through unchanged on this compiled graph',
  ).toEqual([
    {
      scale: 1,
      inputs: [
        [128, 64],
        [192, 128],
      ],
      outputs: [
        [128, 64],
        [192, 128],
      ],
    },
  ]);
});
