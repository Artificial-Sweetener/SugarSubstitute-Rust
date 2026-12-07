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
import { test, expect } from '../support/LiveComfy.js';
import {
  command,
  importIntoBlank,
  setting,
  waitForWorkflowRestore,
} from '../support/NativeWorkflow.js';

test('returning to a workflow tab keeps its Cube card and masonry working', async ({
  loaded: page,
}) => {
  await waitForWorkflowRestore(page);
  await setting(page, 'Comfy.VueNodes.Enabled', true);
  await importIntoBlank(page, 'use "Artificial-Sweetener/Base-Cubes/Invert.cube" as Inverter');
  const cubeTabName =
    (await page.getByRole('tab', { selected: true }).first().textContent())?.trim() ?? '';
  const face = page.locator('.lg-node[data-sugarcube-node="true"] [data-sugarcube-face-host]');
  await expect(face, 'The imported Cube presents its face on the graph').toHaveCount(1);
  await page.getByRole('button', { name: 'Create a new blank workflow', exact: true }).click();
  await expect(face, 'The blank workflow shows no Cube').toHaveCount(0);
  await page.getByRole('tab', { name: cubeTabName, exact: true }).click();
  await expect(face, 'Returning to the Cube tab presents its Cube face again').toHaveCount(1);
  await command(page, 'SugarCubes.ToggleMasonry');
  const masonry = page.getByRole('region', { name: 'Workflow masonry' });
  await expect(
    masonry.getByRole('heading', { name: 'Inverter', exact: true }),
    'The masonry lists the Cube of the workflow shown again',
  ).toBeVisible();
  await expect(masonry.getByRole('button', { name: 'Open Inverter', exact: true })).toBeVisible();
});
