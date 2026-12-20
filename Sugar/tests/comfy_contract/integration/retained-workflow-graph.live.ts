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
/** Prove a workflow tab that Comfy presents again keeps its Cubes working. */
import { observeInstalledBehavior } from '../support/InstalledObservation.js';
import { test, expect } from '../support/LiveComfy.js';
import {
  command,
  importIntoBlank,
  setting,
  waitForWorkflowRestore,
} from '../support/NativeWorkflow.js';

test('returning to a workflow tab keeps its Cube card and masonry working', async ({
  loaded: page,
}, info) => {
  await waitForWorkflowRestore(page);
  await setting(page, 'Comfy.VueNodes.Enabled', true);
  await importIntoBlank(page, 'use "Artificial-Sweetener/Base-Cubes/Invert.cube" as Inverter');
  const cubeTabName = await page.evaluate(() => {
    const host = window as Window & {
      app?: { extensionManager?: { workflow?: { activeWorkflow?: { filename?: string } } } };
    };
    return host.app?.extensionManager?.workflow?.activeWorkflow?.filename ?? '';
  });
  expect(cubeTabName, 'Comfy names the workflow the Cube was imported into').not.toBe('');
  // Every Comfy draws a workflow's tab with its name as the tab's label, whether the tab bar is a
  // tab list or a row of toggle buttons.
  const cubeTab = page
    .locator('.workflow-tab')
    .filter({ has: page.locator('.workflow-label').getByText(cubeTabName, { exact: true }) });
  const face = page.locator('.lg-node[data-sugarcube-node="true"] [data-sugarcube-face-host]');
  await expect(face, 'The imported Cube presents its face on the graph').toHaveCount(1);
  const root = await page.evaluateHandle(async () => (await import('/scripts/app.js')).app.graph);
  const read = async () =>
    page.evaluate(async (original) => {
      const { app } = await import('/scripts/app.js');
      const host = app as unknown as {
        graph: { _nodes: { id: string | number }[] };
        extensionManager: { workflow: { activeWorkflow: { path: string } } };
      };
      return {
        sameRoot: host.graph === original,
        path: host.extensionManager.workflow.activeWorkflow.path,
        nodes: host.graph._nodes.map((n) => n.id),
      };
    }, root);
  const before = await read();
  await page.getByRole('button', { name: 'Create a new blank workflow', exact: true }).click();
  await expect(face, 'The blank workflow shows no Cube').toHaveCount(0);
  const blank = await read();
  await cubeTab.click();
  await expect(face, 'Returning to the Cube tab presents its Cube face again').toHaveCount(1);
  const returnedFaces = await face.count();
  await command(page, 'SugarCubes.ToggleMasonry');
  const masonry = page.getByRole('region', { name: 'Workflow masonry' });
  await expect(
    masonry.getByRole('heading', { name: 'Inverter', exact: true }),
    'The masonry lists the Cube of the workflow shown again',
  ).toBeVisible();
  await expect(masonry.getByRole('button', { name: 'Open Inverter', exact: true })).toBeVisible();
  const after = await read();
  const result = {
    departed: before.path !== blank.path,
    restored: before.path === after.path,
    face: returnedFaces,
    open: await masonry.getByRole('button', { name: 'Open Inverter', exact: true }).isVisible(),
  };
  await observeInstalledBehavior(
    info,
    {
      before,
      blank,
      after,
      tab: cubeTabName,
      returnedToOriginal: after.sameRoot,
      distinctRoots: !blank.sameRoot,
    },
    result,
  );
  expect(result).toEqual({ departed: true, restored: true, face: 1, open: true });
  expect(after.nodes).toEqual(before.nodes);
  if (!blank.sameRoot) expect(after.sameRoot).toBe(true);
  await root.dispose();
});
