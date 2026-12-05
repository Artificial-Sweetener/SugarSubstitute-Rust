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
/** Measure the installed canvas navigation as one visual unit with its minimap. */
import { test, expect } from '../support/LiveComfy.js';
import { setting, waitForWorkflowRestore } from '../support/NativeWorkflow.js';

function geometry(element: Element) {
  const { left, top, right, bottom, width, height } = element.getBoundingClientRect();
  const style = getComputedStyle(element);
  const panel = element.closest('.graph-canvas-panel')?.getBoundingClientRect();
  return {
    left,
    top,
    right,
    bottom,
    width,
    height,
    rightInset: panel ? Math.round(panel.right - right) : null,
    bottomInset: panel ? Math.round(panel.bottom - bottom) : null,
    radius: style.borderTopLeftRadius,
    padding: style.paddingTop,
    buttonHeights: [...element.querySelectorAll('button')]
      .map((button) => button.getBoundingClientRect().height)
      .filter((height) => height > 0),
  };
}

test(
  'the framed graph toolbar and minimap retain their native controls and shared geometry',
  { tag: '@browser' },
  async ({ loaded: page }, info) => {
    await waitForWorkflowRestore(page);
    const previouslyVisible = await page.evaluate(async () => {
      const { app } = await import('/scripts/app.js');
      const host = app as typeof app & {
        ui: { settings: { getSettingValue(key: string): unknown } };
      };
      return host.ui.settings.getSettingValue('Comfy.Minimap.Visible') === true;
    });
    const toolbar = page.getByRole('toolbar', { name: 'Canvas Toolbar', exact: true });
    const map = page.locator('.litegraph-minimap');
    const measure = async () => {
      const [bar, minimap] = await Promise.all([
        toolbar.evaluate(geometry),
        map.evaluate(geometry),
      ]);
      return {
        toolbar: bar,
        minimap,
        rightEdgeDifference: Math.round(minimap.right - bar.right),
        gap: Math.round(bar.top - minimap.bottom),
      };
    };
    try {
      await setting(page, 'Comfy.Minimap.Visible', true);
      await page.evaluate(() => window.SugarCubes.setSubstituteFrame(true));
      await expect(toolbar, 'Comfy mounts its canvas navigation toolbar').toBeVisible();
      await expect(map, 'Enabling the native minimap mounts its drawing surface').toBeVisible();
      await info.attach('measured-host-state', {
        body: JSON.stringify(await measure()),
        contentType: 'application/json',
      });
      await expect
        .configure({ soft: true })
        .poll(measure, {
          message: 'Canvas navigation uses the framed width, inset padding and rounded corners',
        })
        .toMatchObject({
          toolbar: {
            width: 253,
            height: 40,
            rightInset: 8,
            bottomInset: 8,
            radius: '8px',
            padding: '4px',
          },
        });
      const { buttonHeights } = await toolbar.evaluate(geometry);
      expect
        .soft(
          [...new Set(buttonHeights)],
          'Every visible canvas navigation button is 30 CSS pixels tall',
        )
        .toEqual([30]);
      await expect
        .configure({ soft: true })
        .poll(measure, {
          message:
            'The native minimap shares the toolbar’s right edge and sits six CSS pixels above it',
        })
        .toMatchObject({ rightEdgeDifference: 0, gap: 6, minimap: { width: 253, radius: '8px' } });
    } finally {
      await setting(page, 'Comfy.Minimap.Visible', previouslyVisible);
    }
  },
);
