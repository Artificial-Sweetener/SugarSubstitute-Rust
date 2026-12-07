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

/** Observe native selection toolbox controls across Cube selection and release. */
import { observeInstalledBehavior } from '../support/InstalledObservation.js';
import type { Page } from '@playwright/test';
import { test, expect } from '../support/LiveComfy.js';
import {
  importIntoBlank,
  setting,
  selectOnlyWorkflowNode,
  waitForWorkflowRestore,
} from '../support/NativeWorkflow.js';

async function selectedCube(page: Page) {
  await waitForWorkflowRestore(page);
  await setting(page, 'Comfy.VueNodes.Enabled', true);
  await importIntoBlank(page, 'use "Artificial-Sweetener/Base-Cubes/Compatibility.cube" as Swatch');
  await page.evaluate(async () => {
    const { app } = await import('/scripts/app.js');
    const host = app as unknown as {
      canvas: { centerOnNode(node: unknown): void };
      graph: { _nodes: unknown[] };
    };
    host.canvas.centerOnNode(host.graph._nodes[0]);
  });
  await selectOnlyWorkflowNode(page, true);
  const toolbox = page.getByTestId('selection-toolbox');
  await expect(toolbox, 'A once-selected Cube mounts the native selection toolbar').toBeAttached();
  return toolbox;
}
test('the native Info action is suppressed while its Cube is selected and restored on release', async ({
  loaded: page,
}, info) => {
  const box = await selectedCube(page);
  const infoButton = box.locator(
    '[data-testid="info-button"],button[aria-label="Node Info"],button:has(> i[class~="icon-[lucide--info]"])',
  );
  if ((await infoButton.count()) === 0) {
    const supplied = await box
      .locator('button')
      .evaluateAll((bs) =>
        bs.map((b) => [b.getAttribute('data-testid'), b.getAttribute('aria-label')]),
      );
    await info.attach('measured-host-state', {
      contentType: 'application/json',
      body: JSON.stringify({
        unavailableBehaviors: ['S3'],
        capability: 'Comfy does not supply an Info action for this Cube selection',
        supplied,
      }),
    });
    return;
  }
  const lease = await infoButton.evaluateHandle((button) => () => ({
    hidden: button.hasAttribute('hidden'),
    display: button.style.display,
    priority: button.style.getPropertyPriority('display'),
    connected: button.isConnected,
  }));
  try {
    await expect
      .poll(() => lease.evaluate((read) => read()), {
        message: 'S3: native Node Info is hidden while its Cube has the selection',
      })
      .toEqual({ hidden: true, display: 'none', priority: 'important', connected: true });
    const selected = await lease.evaluate((read) => read());
    await selectOnlyWorkflowNode(page, false);
    await expect(box).toHaveCount(0);
    const released = await lease.evaluate((read) => read());
    await info.attach('measured-host-state', {
      contentType: 'application/json',
      body: JSON.stringify({ selected, released }),
    });
    expect(
      released,
      'S3: the same detached Info button recovers its original native visibility and style priority',
    ).toEqual({ hidden: false, display: '', priority: '', connected: false });
  } finally {
    await lease.dispose();
  }
});

test('the native selected Cube opens its installed version choices beside the real toolbox controls', async ({
  loaded: page,
}, info) => {
  const box = await selectedCube(page);
  const color = box
      .locator(
        '[data-testid="color-picker-button"],button:has([data-testid="color-picker-current-color"])',
      )
      .first(),
    button = box.getByRole('button', { name: 'Switch Cube version, current v1.0.0', exact: true });
  await expect(color, 'S90: Comfy supplies the native color-picker anchor').toBeAttached();
  await expect(
    button,
    'S90: selecting the versioned Cube presents its current version on the toolbar',
  ).toBeEnabled();
  const anchor = await button.evaluate((b) => {
    const color = b
      .closest('[data-testid="selection-toolbox"]')
      ?.querySelector(
        '[data-testid="color-picker-button"],button:has([data-testid="color-picker-current-color"])',
      );
    const previous = b.parentElement?.previousElementSibling;
    return {
      colorPresent: !!color,
      sameToolbar:
        !!color &&
        color.closest('[data-testid="selection-toolbox"]') ===
          b.closest('[data-testid="selection-toolbox"]'),
      anchor: previous?.getAttribute('aria-label'),
      chevron: color?.querySelector('div > i:last-child')?.className,
      shownChevron: b.querySelector('i:last-child')?.className,
    };
  });
  await observeInstalledBehavior(info, anchor, {
    sameToolbar: anchor.sameToolbar,
    besideSave: anchor.anchor === 'Save Cube',
    matchesChevron: anchor.chevron === anchor.shownChevron,
  });
  expect(
    anchor,
    'S90: the version action shares the native color picker toolbar and copies its chevron',
  ).toMatchObject({
    colorPresent: true,
    sameToolbar: true,
    anchor: 'Save Cube',
    shownChevron: anchor.chevron,
  });
  await button.click();
  const menu = page.getByRole('menu', { name: 'Cube versions' });
  await expect(
    menu,
    'S90: the mounted version control opens the genuine choices for the selected Cube',
  ).toBeVisible();
  for (const version of ['1.0.0', '0.9.0'])
    await expect(
      menu.getByText(new RegExp(version.replaceAll('.', '\\.'))),
      'S90: the opened menu lists the actual current and historical local Cube revisions',
    ).toBeVisible();
  await selectOnlyWorkflowNode(page, false);
  await expect(
    menu,
    'S90: releasing the selection also releases the open version choices',
  ).toBeHidden();
});
