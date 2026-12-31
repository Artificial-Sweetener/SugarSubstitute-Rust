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
import type { Page } from '@playwright/test';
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

test(
  'a workflow tab chosen from App Mode shows its masonry in the full workspace',
  { tag: '@browser' },
  async ({ loaded: page }, info) => {
    await waitForWorkflowRestore(page);
    await setting(page, 'Comfy.VueNodes.Enabled', true);
    await importIntoBlank(page, 'use "Artificial-Sweetener/Base-Cubes/PromptStudio.cube" as Scene');
    const name = await activeWorkflowName(page);
    const masonry = page.getByRole('region', { name: 'Workflow masonry' });
    if (!(await masonry.isVisible())) await command(page, 'SugarCubes.ToggleMasonry');
    await expect
      .poll(
        async () => (await masonryPrompts(page)).readable,
        'S204: the prompts are shown at first',
      )
      .toBe(true);
    const before = await masonryPrompts(page);
    await page.getByRole('button', { name: 'Create a new blank workflow', exact: true }).click();
    await expect.poll(() => activeWorkflowName(page)).not.toBe(name);
    if (!(await masonry.isVisible())) await command(page, 'SugarCubes.ToggleMasonry');
    await expect(
      masonry,
      'S204: the workflow that enters App Mode shows its masonry too',
    ).toBeVisible();
    await command(page, 'Comfy.ToggleLinear');
    await expect(
      page.locator('#graph-canvas-container'),
      'S204: App Mode takes the graph workspace off the screen',
    ).toBeHidden();
    const workspaceInAppMode = await page
      .locator('#graph-canvas-container')
      .evaluate((workspace) => workspace.getBoundingClientRect().width);
    await page
      .locator('.workflow-tab')
      .filter({ has: page.locator('.workflow-label').getByText(name, { exact: true }) })
      .filter({ visible: true })
      .click();
    await expect.poll(() => activeWorkflowName(page)).toBe(name);
    await expect
      .poll(async () => (await masonryPrompts(page)).readable, 'S204: the chosen workflow is shown')
      .toBe(true);
    const chosen = await masonryPrompts(page);
    await info.attach('measured-host-state', {
      contentType: 'application/json',
      body: JSON.stringify({ before, workspaceInAppMode, chosen }),
    });
    expect(chosen.widths, 'S204: the prompts have the width the full workspace gives them').toEqual(
      before.widths,
    );
  },
);

/** Name the workflow ComfyUI has in front. */
async function activeWorkflowName(page: Page): Promise<string> {
  return page.evaluate(() => {
    const host = window as Window & {
      app?: { extensionManager?: { workflow?: { activeWorkflow?: { filename?: string } } } };
    };
    return host.app?.extensionManager?.workflow?.activeWorkflow?.filename ?? '';
  });
}

/** Measure the masonry's prompts, and whether a person can read them: painted and wide enough. */
async function masonryPrompts(page: Page): Promise<{ widths: number[]; readable: boolean }> {
  return page.evaluate(() => {
    const surface = document.querySelector<HTMLElement>('.sugarcubes-workflow-masonry');
    const widths = [...(surface?.querySelectorAll<HTMLElement>('.cm-editor') ?? [])].map(
      (prompt) => prompt.clientWidth,
    );
    const painted = surface !== null && Number(getComputedStyle(surface).opacity) === 1;
    return {
      widths,
      readable: painted && widths.length > 0 && widths.every((width) => width > 100),
    };
  });
}
