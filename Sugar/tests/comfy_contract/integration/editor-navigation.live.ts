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
/** Open a Cube's native editor from masonry and return to its original workflow. */
import { test, expect } from '../support/LiveComfy.js';
import {
  command,
  setting,
  importIntoBlank,
  waitForWorkflowRestore,
} from '../support/NativeWorkflow.js';

test('opening a masonry Cube suspends root presentation and Back restores the same native workflow', async ({
  loaded: page,
}) => {
  await waitForWorkflowRestore(page);
  await setting(page, 'SugarCubes.Appearance.VisualStyle', 'fluent');
  await setting(page, 'Comfy.VueNodes.Enabled', true);
  await importIntoBlank(page, 'use "Artificial-Sweetener/Base-Cubes/Compatibility.cube" as Swatch');
  await command(page, 'SugarCubes.ToggleMasonry');
  const masonry = page.locator('.sugarcubes-workflow-masonry');
  const open = masonry.getByTitle('Open Swatch in graph', { exact: true });
  await expect(open).toBeVisible();
  const root = await page.evaluateHandle(async () => (await import('/scripts/app.js')).app.graph);
  try {
    await open.click();
    const graphState = () =>
      page.evaluate(async (root) => {
        const { app } = await import('/scripts/app.js');
        const host = app as typeof app & { canvas?: { graph?: object } };
        const displayed = host.canvas?.graph;
        return {
          rootRetained: app.graph === root,
          showingRoot: displayed === root,
          hasDisplayedGraph: !!displayed,
        };
      }, root);
    await expect
      .poll(graphState)
      .toEqual({ rootRetained: true, showingRoot: false, hasDisplayedGraph: true });
    await expect(masonry).toBeHidden();
    const navigation = page.getByRole('navigation', { name: 'Workflow editor navigation' });
    const back = navigation.getByTitle('Back to parent graph', { exact: true });
    await expect(back).toBeVisible();
    await test.info().attach('measured-host-state', {
      body: JSON.stringify({
        graph: await graphState(),
        breadcrumbs: await navigation.innerText(),
      }),
      contentType: 'application/json',
    });
    await expect(navigation.locator('[aria-current="page"]')).toHaveText('Compatibility');
    await back.click();
    await expect
      .poll(graphState)
      .toEqual({ rootRetained: true, showingRoot: true, hasDisplayedGraph: true });
    await expect(navigation).toBeHidden();
    await expect(open).toBeVisible();
  } finally {
    await root.dispose();
  }
});

test('an imported Cube qualifies for placement and editing while an ordinary image node stays outside both', async ({
  loaded: page,
}, info) => {
  await waitForWorkflowRestore(page);
  await importIntoBlank(page, 'use "Artificial-Sweetener/Base-Cubes/Compatibility.cube" as Swatch');
  const result = await page.evaluate(async () => {
    const { app } = await import('/scripts/app.js');
    const factoryUrl = '/extensions/SugarCubes/comfyui/ui/cube/node/ComfyCubeNodeFactory.js';
    const graphUrl = '/extensions/SugarCubes/comfyui/ui/graph/GraphQuery.js';
    const {
      isCubeNode,
      isCubePlacementCandidate,
    }: typeof import('../../../frontend/comfyui/ui/cube/node/ComfyCubeNodeFactory.js') =
      await import(factoryUrl);
    const { getGraphNodes }: typeof import('../../../frontend/comfyui/ui/graph/GraphQuery.js') =
      await import(graphUrl);
    const image = window.LiteGraph?.createNode('EmptyImage');
    if (!image) throw new Error('Comfy could not create the ordinary EmptyImage comparison node.');
    function classify(node: unknown) {
      return {
        eligibleForPlacement: isCubePlacementCandidate(node),
        editableCube: isCubeNode(node),
      };
    }
    return { imported: getGraphNodes(app.graph).map(classify), ordinary: classify(image) };
  });
  await info.attach('measured-host-state', {
    body: JSON.stringify(result),
    contentType: 'application/json',
  });
  expect(result).toEqual({
    imported: [{ eligibleForPlacement: true, editableCube: true }],
    ordinary: { eligibleForPlacement: false, editableCube: false },
  });
});
