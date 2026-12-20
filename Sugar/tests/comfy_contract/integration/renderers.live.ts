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
import { observeInstalledBehavior } from '../support/InstalledObservation.js';
import { observeThemeDeclarations, recordThemeDivergence } from '../support/ThemeRoleEvidence.js';
import { themeRoleNames } from '../support/PresentationProbes.js';
import { test, expect, expectAppearance, recordAppearance } from '../support/LiveComfy.js';
import { setting, loadWorkflow } from '../support/NativeWorkflow.js';
import type { Locator } from '@playwright/test';

/** Wait for the visible authored fields before measuring the card or testing the remounted graph. */
async function expectAuthoredFields(card: Locator, phase: string): Promise<void> {
  // A themed card shows its field captions in display case, as a workspace card does.
  const fields = ['Width', 'Height', 'Batch Size', 'Color'];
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

/** Capture the DOM relationships used by native appearance, field editing and disclosure. */
async function expectNativeFieldLandmarks(card: Locator, phase: string): Promise<void> {
  const measured = await card.evaluate((element) => {
    const own = (selector: string) =>
      Array.from(element.querySelectorAll<HTMLElement>(selector)).filter(
        (child) => child.closest('.lg-node') === element,
      );
    const wrappers = own('[data-testid="node-inner-wrapper"]');
    const bodies = own('[data-testid^="node-body-"]');
    const labels = own('[data-testid="widget-layout-field-label"]');
    return {
      wrappers: wrappers.length,
      bodyIds: bodies.map((body) => body.dataset.testid),
      bodyInWrapper: bodies.length === 1 && wrappers[0]?.contains(bodies[0]!),
      // A themed card shows captions in display case; the landmarks are what this measures.
      labels: labels.map((label) => label.textContent?.trim().toLowerCase()),
      labelsInBody: labels.every((label) => bodies[0]?.contains(label)),
    };
  });
  await test.info().attach('native-field-landmarks-' + phase, {
    body: JSON.stringify(measured),
    contentType: 'application/json',
  });
  expect.soft(measured, 'Native card body, wrapper and field labels ' + phase).toEqual({
    wrappers: 1,
    bodyIds: ['node-body-1'],
    bodyInWrapper: true,
    labels: expect.arrayContaining(['width', 'height']),
    labelsInBody: true,
  });
}

/** Read inherited token values on the node that Comfy actually mounted for this renderer. */
function computedRoles(card: Locator, names: string[]): Promise<Record<string, string>> {
  return card.evaluate((element, names) => {
    const style = getComputedStyle(element);
    return Object.fromEntries(names.map((name) => [name, style.getPropertyValue(name).trim()]));
  }, names);
}

for (const style of ['fluent', 'spectrum', 'photopro', 'gimp'] as const) {
  test(
    `${style} native node survives Nodes 2.0 to 1.0 and back with authored values`,
    { tag: '@browser' },
    async ({ loaded: page }) => {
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
      await expectAuthoredFields(card, 'before the native-card screenshot');
      await expectNativeFieldLandmarks(card, 'mounted');
      const names = await themeRoleNames();
      const roles = await computedRoles(card, names);
      await recordThemeDivergence(card, test.info(), style, 'mounted', roles);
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
      await expectAuthoredFields(card, 'after returning from the canvas renderer');
      await expectNativeFieldLandmarks(card, 'remounted');
      const restoredRoles = await computedRoles(card, names);
      await recordThemeDivergence(card, test.info(), style, 'remounted', restoredRoles);
      expect
        .soft(restoredRoles, 'Remount must restore the selected style on the replacement card')
        .toEqual(roles);
      const header = card.getByTestId('node-header-1');
      const collapse = header.getByTestId('node-collapse-button');
      const isCollapsed = () =>
        page.evaluate(async () => {
          const { app } = await import('/scripts/app.js');
          const graph = app.graph as {
            getNodeById(id: number): { flags?: { collapsed?: boolean } } | null;
          };
          const node = graph.getNodeById(1);
          if (!node) throw new Error('The loaded EmptyImage is missing from its graph');
          return node.flags?.collapsed === true;
        });
      await card.hover();
      await expect(
        collapse,
        style + ' must expose the native collapse control after remount',
      ).toBeVisible();
      const transitions: boolean[] = [];
      for (const expected of [true, false]) {
        await collapse.click();
        await expect
          .poll(isCollapsed, {
            message: style + ' native node collapse state must become ' + expected,
          })
          .toBe(expected);
        transitions.push(await isCollapsed());
      }
      await expectAuthoredFields(card, 'after expanding the remounted card');
      const subject = await card.getAttribute('data-node-id');
      if (subject !== '1') throw new Error('Unexpected remounted node identity.');
      const values = await page.evaluate(async (id) => {
        const { app } = await import('/scripts/app.js');
        const host = app as typeof app & {
          graphToPrompt(): Promise<{ output: Record<string, { inputs: unknown }> }>;
        };
        return (await host.graphToPrompt()).output[id]?.inputs;
      }, subject);
      const observed = { style, transitions, values, subject };
      await observeInstalledBehavior(test.info(), { ...observed, roles, restoredRoles }, observed);
      expect(transitions).toEqual([true, false]);
      expect(values).toMatchObject({ width: 32, height: 16, batch_size: 1, color: 16711680 });
    },
  );
}

test(
  'mounted card colors follow native palette changes and PhotoPro retains its chosen palette',
  { tag: '@browser' },
  async ({ loaded: page }, info) => {
    await setting(page, 'Comfy.VueNodes.Enabled', true);
    await loadWorkflow(page);
    const card = page.locator('.lg-node[data-node-id="1"]');
    const root = page.locator('html');
    const states: Record<string, unknown> = {};
    const roles = ['--sc-text', '--sc-surface'];
    const measure = async (name: string, text: string, surface: string): Promise<void> => {
      await expect.soft
        .poll(() => computedRoles(card, roles), { message: name })
        .toEqual({
          '--sc-text': text,
          '--sc-surface': surface,
        });
      states[name] = await computedRoles(card, roles);
    };
    for (const [style, darkText, darkSurface, lightText, lightSurface] of [
      ['fluent', '#ffffff', '#292929', '#242424', '#ffffff'],
      ['spectrum', '#e1e1e1', '#323232', '#2a2a2a', '#f0f0f0'],
      ['gimp', '#dcdcdc', '#3c3c3c', '#000000', '#ebebeb'],
    ] as const) {
      await setting(page, 'SugarCubes.Appearance.VisualStyle', style);
      await expect(root).toHaveAttribute('data-sc-visual-style', style);
      for (const [phase, palette, text, surface] of [
        ['dark', 'dark', darkText, darkSurface],
        ['light', 'light', lightText, lightSurface],
        ['restored', 'dark', darkText, darkSurface],
      ] as const) {
        await setting(page, 'Comfy.ColorPalette', palette);
        await measure(style + '/' + phase, text, surface);
      }
    }
    await setting(page, 'SugarCubes.Appearance.VisualStyle', 'photopro');
    await setting(page, 'SugarCubes.Appearance.PhotoProPalette', 'medium-gray');
    await setting(page, 'Comfy.ColorPalette', 'light');
    await measure('photopro/medium-gray on light Comfy', '#eaeaea', '#535353');
    await setting(page, 'SugarCubes.Appearance.PhotoProPalette', 'light-gray');
    await measure('photopro/light-gray', '#222222', '#d6d6d6');
    await setting(page, 'Comfy.ColorPalette', 'dark');
    await measure('photopro/light-gray on dark Comfy', '#222222', '#d6d6d6');
    await setting(page, 'SugarCubes.Appearance.VisualStyle', 'comfy');
    await expect(card).not.toHaveAttribute('data-sc-style-node', '');
    await expect(card).toContainText('Compatibility swatch');
    states.comfy = { styled: await card.getAttribute('data-sc-style-node') };
    await info.attach('measured-host-state', {
      body: JSON.stringify(states),
      contentType: 'application/json',
    });
  },
);

test(
  'Spectrum maps the embedding palette onto a mounted native card and restores its standalone colors',
  { tag: '@browser' },
  async ({ loaded: page }, info) => {
    await setting(page, 'Comfy.VueNodes.Enabled', true);
    await setting(page, 'SugarCubes.Appearance.VisualStyle', 'spectrum');
    await loadWorkflow(page);
    const card = page.locator('.lg-node[data-node-id="1"]');
    await expect(card).toHaveAttribute('data-sc-style-node', '');
    const palette = [
      ['--uxp-host-background-color', '--sc-photoshop-panel', '#385121', '#323232', '#f0f0f0'],
      ['--uxp-host-border-color', '--sc-photoshop-canvas', '#395222', '#292929', '#d1d1d1'],
      ['--uxp-host-toggle-border-color', '--sc-photoshop-stroke', '#3a5323', '#474747', '#cccccc'],
      [
        '--uxp-host-widget-hover-background-color',
        '--sc-photoshop-hover',
        '#3b5424',
        '#3d3d3d',
        '#cecece',
      ],
      [
        '--uxp-host-toggle-selected-background-color',
        '--sc-photoshop-pressed',
        '#3c5525',
        '#474747',
        '#bfbfbf',
      ],
      ['--uxp-host-text-color-secondary', '--spectrum-gray-600', '#3d5626', '#9b9b9b', '#606060'],
      ['--uxp-host-text-button-text-color', '--spectrum-gray-800', '#3e5727', '#c8c8c8', '#505050'],
      ['--uxp-host-toggle-text-color', '--spectrum-gray-900', '#3f5828', '#e1e1e1', '#2a2a2a'],
      ['--uxp-host-text-color', '--spectrum-gray-1000', '#405929', '#ffffff', '#292929'],
    ] as const;
    const roles = palette.map(([, role]) => role);
    const before = await computedRoles(card, roles);
    const dark =
      (await computedRoles(card, ['--sc-photoshop-field']))['--sc-photoshop-field'] === '#2a2a2a';
    const fallback = Object.fromEntries(
      palette.map(([, role, , darkValue, lightValue]) => [role, dark ? darkValue : lightValue]),
    );
    const embedded = Object.fromEntries(palette.map(([, role, color]) => [role, color]));
    const applied = await card.evaluate((element, palette) => {
      const root = element.ownerDocument.documentElement.style;
      const previous = palette.map(
        ([name]) => [root.getPropertyValue(name), root.getPropertyPriority(name)] as const,
      );
      try {
        for (const [name, , color] of palette) root.setProperty(name, color);
        const style = getComputedStyle(element);
        return Object.fromEntries(
          palette.map(([, role]) => [role, style.getPropertyValue(role).trim()]),
        );
      } finally {
        palette.forEach(([name], i) => {
          const prior = previous[i]!;
          if (prior[0]) root.setProperty(name, prior[0], prior[1]);
          else root.removeProperty(name);
        });
      }
    }, palette);
    const restored = await computedRoles(card, roles);
    const trace = await card.evaluate(observeThemeDeclarations, ['--sc-text']);
    await info.attach('spectrum-text-declarations', {
      body: JSON.stringify(trace),
      contentType: 'application/json',
    });
    expect
      .soft(trace.inputs['--sc-text'], 'The native card text resolves through its Spectrum neutral')
      .toContain('--spectrum-gray-900');
    expect
      .soft(
        trace.inputs['--spectrum-gray-900'],
        'Its neutral follows the embedding foreground when present',
      )
      .toContain('--uxp-host-toggle-text-color');
    expect
      .soft(trace.computed['--sc-text'], 'The text role inherits the restored standalone color')
      .toBe(restored['--spectrum-gray-900']);
    await info.attach('measured-host-state', {
      body: JSON.stringify({ before, applied, restored }),
      contentType: 'application/json',
    });
    expect.soft(before, 'Standalone native card colors').toEqual(fallback);
    expect
      .soft(applied, 'Each embedding input changes its own mounted color role')
      .toEqual(embedded);
    expect(restored, 'Removing the embedding inputs restores the standalone palette').toEqual(
      before,
    );
  },
);
