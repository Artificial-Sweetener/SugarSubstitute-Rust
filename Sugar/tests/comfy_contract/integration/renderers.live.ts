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
/** Verify renderer transitions retain workflow data and restyle an actual upstream node. */
import { themeRoleNames } from '../support/PresentationProbes.js';
import { test, expect, expectAppearance, recordAppearance } from '../support/LiveComfy.js';
import { setting, loadWorkflow } from '../support/NativeWorkflow.js';
import type { Locator } from '@playwright/test';

/** Wait for the visible authored fields before measuring the card or testing the remounted graph. */
async function expectAuthoredFields(card: Locator, style: string, phase: string): Promise<void> {
  const fields =
    style === 'gimp'
      ? ['width', 'height', 'Batch Size', 'Color']
      : ['width', 'height', 'batch_size', 'color'];
  await expect.soft
    .poll(
      async () => {
        const visible = await card
          .getByText(/^(width|height|batch[ _]size|color)$/i)
          .filter({ visible: true })
          .allTextContents();
        const labels = visible.map((label) => label.trim());
        return fields.map((field) => {
          if (labels.includes(field)) return field;
          const normalized = field.toLowerCase().replaceAll('_', ' ');
          return (
            labels.find((label) => label.toLowerCase().replaceAll('_', ' ') === normalized) ?? null
          );
        });
      },
      { message: `EmptyImage must show all four authored fields ${phase}` },
    )
    .toEqual(fields);
}

/** Read inherited token values on the node that Comfy actually mounted for this renderer. */
function computedRoles(card: Locator, names: string[]): Promise<Record<string, string>> {
  return card.evaluate((element, names) => {
    const style = getComputedStyle(element);
    return Object.fromEntries(names.map((name) => [name, style.getPropertyValue(name).trim()]));
  }, names);
}

for (const style of ['fluent', 'spectrum', 'photopro', 'gimp'] as const) {
  test(`${style} native node survives Nodes 2.0 to 1.0 and back with authored values`, async ({
    loaded: page,
  }) => {
    await setting(page, 'Comfy.VueNodes.Enabled', true);
    await setting(page, 'SugarCubes.Appearance.VisualStyle', style);
    await loadWorkflow(page);
    const card = page.locator('.lg-node[data-node-id="1"]');
    await expect(page.locator('html')).toHaveAttribute('data-sc-visual-style', style);
    await expect(card).toBeVisible();
    await expect(card).toHaveAttribute('data-sc-style-node', '');
    await expect(card).toContainText('Compatibility swatch');
    await card.hover();
    await page.mouse.move(5, 895);
    await page.evaluate(async () => {
      await document.fonts.ready;
    });
    await expectAuthoredFields(card, style, 'before the native-card screenshot');
    const names = await themeRoleNames();
    const roles = await computedRoles(card, names);
    const measured = JSON.stringify(roles, null, 2);
    await test
      .info()
      .attach('computed-theme-roles', { body: measured, contentType: 'application/json' });
    expect.soft(measured).toMatchSnapshot(style + '-native-theme.json');
    await expectAppearance(card, style + '-native-card', 'native-card');
    await setting(page, 'Comfy.VueNodes.Enabled', false);
    await expect(card).toHaveCount(0);
    const canvas = page.locator('#graph-canvas');
    await expect(canvas).toBeVisible();
    const clip = await page.evaluate(async () => {
      const { app } = await import('/scripts/app.js');
      const host = app as typeof app & {
        canvas: { canvas: HTMLCanvasElement; ds: { scale: number; offset: ArrayLike<number> } };
      };
      const bounds = host.canvas.canvas.getBoundingClientRect();
      const { scale, offset } = host.canvas.ds;
      return {
        x: Math.round(bounds.x + (180 + offset[0]!) * scale),
        y: Math.round(bounds.y + (140 + offset[1]! - 30) * scale),
        width: Math.round(270 * scale),
        height: Math.round(152 * scale),
      };
    });
    await expect.soft(page).toHaveScreenshot(style + '-legacy-card.png', {
      clip,
      animations: 'disabled',
      maxDiffPixelRatio: 0.003,
      threshold: 0.15,
    });
    await recordAppearance(canvas, style + '-legacy-card', 'legacy-card');
    await setting(page, 'Comfy.VueNodes.Enabled', true);
    await expect(card).toBeVisible();
    await expect(card).toHaveAttribute('data-sc-style-node', '');
    await expectAuthoredFields(card, style, 'after returning from the canvas renderer');
    expect
      .soft(
        await computedRoles(card, names),
        'Remount must restore the selected style on the replacement card',
      )
      .toEqual(roles);
    const values = await page.evaluate(async () => {
      const { app } = await import('/scripts/app.js');
      const host = app as typeof app & {
        graphToPrompt(): Promise<{ output: Record<string, { inputs: unknown }> }>;
      };
      return (await host.graphToPrompt()).output['1']?.inputs;
    });
    expect(values).toMatchObject({ width: 32, height: 16, batch_size: 1, color: 16711680 });
  });
}
