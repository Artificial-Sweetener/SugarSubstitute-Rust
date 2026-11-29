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
/** Exercise menus that span the native graph canvas, contributed actions and projected fields. */
import { test, expect } from '../support/LiveComfy.js';
import { command, setting, importIntoBlank, loadWorkflow } from '../support/NativeWorkflow.js';

for (const vue of [false, true]) {
  test(`Nodes ${vue ? '2.0' : '1.0'} native graph context menu exposes Cube authoring and dismisses on a graph click`, async ({
    loaded: page,
  }) => {
    await setting(page, 'Comfy.VueNodes.Enabled', vue);
    await loadWorkflow(page);
    const canvas = page.locator('#graph-canvas');
    await canvas.click({ button: 'right', position: { x: 115, y: 340 } });
    const action = page.getByText('Create Empty SugarCube', { exact: true });
    await expect(action).toBeVisible();
    await canvas.click({ position: { x: 45, y: 320 } });
    await expect(action).toBeHidden();
  });
}

test('selecting and clearing a native card changes the registered Cube authoring actions', async ({
  loaded: page,
}) => {
  await setting(page, 'Comfy.VueNodes.Enabled', true);
  await loadWorkflow(page);
  const header = page.getByTestId('node-header-1');
  await expect(header).toBeVisible();
  const selection = () =>
    page.evaluate(async () => {
      const { app } = await import('/scripts/app.js');
      const host = app as unknown as {
        canvas: { selectedItems: Set<{ id?: number | string }> };
        extensions: { name: string; getCanvasMenuItems?(canvas: object): { content: string }[] }[];
      };
      const extension = host.extensions.find((entry) => entry.name === 'SugarCubes.UI');
      if (!extension?.getCanvasMenuItems)
        throw new Error('SugarCubes.UI has no registered canvas menu hook');
      return {
        nodes: [...host.canvas.selectedItems].map((item) => String(item.id)),
        actions: extension.getCanvasMenuItems(host.canvas).map((item) => item.content),
      };
    });
  const empty = { nodes: [], actions: ['Create Empty SugarCube'] };
  await expect
    .poll(selection, { message: 'Initial graph selection and registered actions' })
    .toEqual(empty);
  await header.click();
  const active = {
    nodes: ['1'],
    actions: ['Create Empty SugarCube', 'Create SugarCube from Selection'],
  };
  await expect
    .poll(selection, { message: 'The selected ordinary node enables Cube creation' })
    .toEqual(active);
  const observed = await selection();
  await page.locator('#graph-canvas').click({ position: { x: 90, y: 460 } });
  await expect
    .poll(selection, { message: 'Clearing the graph selection removes only the selection action' })
    .toEqual(empty);
  await test.info().attach('measured-host-state', {
    body: JSON.stringify({ selected: observed, cleared: await selection() }),
    contentType: 'application/json',
  });
});

test('projected dimension menu swaps both native field values as one user action', async ({
  loaded: page,
}) => {
  await setting(page, 'Comfy.VueNodes.Enabled', true);
  await importIntoBlank(page, 'use "Artificial-Sweetener/Base-Cubes/Compatibility.cube" as Swatch');
  await command(page, 'SugarCubes.ToggleMasonry');
  const rows = page.locator('.sugarcubes-workflow-masonry').getByTestId('node-widget');
  const height = rows.filter({ has: page.getByText(/^height$/i) });
  const width = rows.filter({ has: page.getByText(/^width$/i) });
  await expect(height.locator('input')).toHaveValue('16');
  const originalWidth = await width.locator('input').inputValue();
  await height.click({ button: 'right' });
  await page.getByRole('menuitem', { name: 'Swap width & height', exact: true }).click();
  await expect(width.locator('input')).toHaveValue('16');
  await expect(height.locator('input')).toHaveValue(originalWidth);
});
