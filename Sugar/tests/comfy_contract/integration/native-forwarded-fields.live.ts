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

import { test, expect } from '../support/LiveComfy.js';
import { waitForWorkflowRestore, importIntoBlank, command } from '../support/NativeWorkflow.js';
import { loadMedia, media, type Host } from '../support/InstalledInputMedia.js';
import { observeInstalledBehavior } from '../support/InstalledObservation.js';
import type { ComfyNode } from '../../../frontend/comfyui/ui/types/graph.js';
test(
  'editing the two promoted native dimension fields reaches the right inner widgets across remount',
  { tag: '@browser' },
  async ({ loaded: page }, info) => {
    await waitForWorkflowRestore(page);
    await importIntoBlank(
      page,
      'use "Artificial-Sweetener/Base-Cubes/DimensionSwatch.cube" as Dimensions',
    );
    const scene = await page.evaluateHandle(async () => {
      const { app } = await import('/scripts/app.js'),
        h = app as unknown as Host & {
          graphToPrompt(): Promise<{
            output: Record<string, { class_type: string; inputs: Record<string, unknown> }>;
          }>;
        };
      const base = '/extensions/SugarCubes/comfyui/ui/surface/';
      const {
        resolveCubeCardWidgetSources,
      }: typeof import('../../../frontend/comfyui/ui/surface/CubeCardWidgetSources.js') =
        await import(base + 'CubeCardWidgetSources.js');
      const {
        nativeNodeFieldRows,
      }: typeof import('../../../frontend/comfyui/ui/surface/NativeNodeFieldRows.js') =
        await import(base + 'NativeNodeFieldRows.js');
      const current = () => {
        const cube = h.graph._nodes[0] as unknown as Parameters<
          typeof resolveCubeCardWidgetSources
        >[0];
        const node = (cube.subgraph as { _nodes: ComfyNode[] })._nodes.find(
          (n) => n.type === 'EmptyImage',
        )!;
        return { cube, node };
      };
      const rows = () => {
        const { node } = current();
        const root = document.querySelector<HTMLElement>(
          '[data-cube-node-id="' + node.id + '"] .lg-node',
        );
        return root ? nativeNodeFieldRows(root) : new Map<string, HTMLElement>();
      };
      const mark = () => {
        const r = rows();
        for (const key of ['width', 'height']) {
          const field = r.get(key)?.querySelector<HTMLElement>('input');
          if (field) field.dataset.compatibilityDim = key;
        }
      };
      return {
        h,
        mark,
        async read() {
          const { node, cube } = current(),
            sources = resolveCubeCardWidgetSources(cube, node);
          const compiled = Object.values((await h.graphToPrompt()).output).find(
            (n) => n.class_type === 'EmptyImage',
          );
          return {
            native: (cube.widgets ?? [])
              .filter((w) => w.name === 'input.width' || w.name === 'input.height')
              .map((w) => [w.name, w.value]),
            sources: sources.map((s) => [s.name, s.targetName]),
            compiled: [compiled?.inputs.width, compiled?.inputs.height],
            displayed: ['width', 'height'].map(
              (k) => rows().get(k)?.querySelector<HTMLInputElement>('input')?.value ?? null,
            ),
            node: node.id,
          };
        },
        async reopen() {
          await h.loadGraphData(h.graph.serialize());
        },
      };
    });
    const prep = async () => {
      await page
        .locator('[data-cube-node-id] .lg-node')
        .first()
        .waitFor({ state: 'attached' })
        .catch(() => {});
      await scene.evaluate((s) => s.mark());
    };
    await prep();
    const before = await scene.evaluate((s) => s.read());
    await page.evaluate(() => window.dispatchEvent(new Event('compatibility-promoted-dimensions')));
    const inputs = ['width', 'height'];
    for (const [i, k] of inputs.entries()) {
      const el = page.locator('[data-compatibility-dim="' + k + '"]').first();
      if (await el.isVisible()) {
        await el.fill(i ? '80' : '112');
        await el.press('Enter');
      }
    }
    const edited = await scene.evaluate((s) => s.read());
    await scene.evaluate((s) => s.reopen());
    await prep();
    const after = await scene.evaluate((s) => s.read());
    const got = {
      sources: before.sources,
      compiled: [edited.compiled, after.compiled],
      native: [edited.native, after.native],
      displayed: after.displayed,
    };
    await observeInstalledBehavior(info, { before, edited, after }, got);
    expect(got).toEqual({
      sources: [
        ['input.width', 'width'],
        ['input.height', 'height'],
      ],
      compiled: [
        [112, 80],
        [112, 80],
      ],
      native: Array(2).fill([
        ['input.width', 112],
        ['input.height', 80],
      ]),
      displayed: ['112', '80'],
    });
  },
);
test(
  'the mounted file accessory opens the correct picker and stays out of native workflow values',
  { tag: '@browser' },
  async ({ loaded: page, request }, info) => {
    const ids = await loadMedia(page, request);
    await command(page, 'SugarCubes.ToggleMasonry');
    const row = page.locator('[data-masonry-card="root:' + ids[0] + '"]'),
      neighbor = page.locator('[data-masonry-card="root:' + ids[1] + '"]');
    const browse = row.locator('[data-sc-field-action]').getByText('Browse…', { exact: true });
    const available = await browse.waitFor({ state: 'visible' }).then(
      () => true,
      () => false,
    );
    const details = async () =>
      page.evaluate(async (ids) => {
        const { app } = await import('/scripts/app.js'),
          h = app as unknown as Host;
        const base = '/extensions/SugarCubes/comfyui/ui/surface/';
        const {
          withNativePresentationWidgets,
        }: typeof import('../../../frontend/comfyui/ui/surface/NativePresentationWidgets.js') =
          await import(base + 'NativePresentationWidgets.js');
        const serialized = h.graph.serialize() as {
          nodes: { id: number; widgets_values: unknown[] }[];
        };
        return ids.map((id) => {
          const node = h.graph._nodes.find((n) => String(n.id) === String(id))!;
          const panel = document.querySelector('[data-masonry-card="root:' + id + '"]');
          const btn = Array.from(
            panel?.querySelectorAll<HTMLElement>('[data-sc-field-action]') ?? [],
          ).find((el) => el.textContent?.includes('Browse'));
          const fields = withNativePresentationWidgets(node, () =>
            (node.widgets ?? [])
              .filter(
                (w) => w.name.includes('__sugarcubes_presentation:') && w.name.endsWith(':File'),
              )
              .map((w) => ({
                name: w.name,
                label: Reflect.get(w, 'label'),
                serialize: Reflect.get(w, 'serialize'),
                value: w.value,
              })),
          );
          const saved =
            serialized.nodes.find((n) => String(n.id) === String(id))?.widgets_values ?? [];
          return {
            fields,
            button: btn?.textContent?.trim(),
            saved,
            real: node.widgets.find((w) => w.name === 'image')?.value,
          };
        });
      }, ids);
    await page.evaluate(() => window.dispatchEvent(new Event('compatibility-native-accessory')));
    const before = await details();
    const landmarks = await page
      .locator('[data-sc-field-action],input[aria-label="Source file"]')
      .evaluateAll((es) =>
        es.map((e) => ({
          tag: e.tagName,
          text: e.textContent,
          owner: e.closest('[data-masonry-card]')?.getAttribute('data-masonry-card'),
          cube: e.closest('[data-cube-node-id]')?.getAttribute('data-cube-node-id'),
        })),
      );
    let chooserCurrent = false;
    let pickerState = '';
    // Record each click the Browse button and the hidden file input receive, with the input's
    // effective disabled state (a disabled fieldset disables it without setting its property), so
    // a picker that never opened says where the request stopped.
    await page.evaluate(() => {
      const clicks: string[] = [];
      Reflect.set(window, '__scPickerClicks', clicks);
      document.addEventListener(
        'click',
        (event) => {
          const target = event.target;
          if (target instanceof HTMLInputElement && target.type === 'file')
            clicks.push('file input');
          else if (target instanceof Element && target.closest('[data-sc-field-action]')) {
            const card = target.closest('[data-masonry-card]');
            const input = card?.querySelector('input[aria-label="Source file"]');
            clicks.push(
              'browse: ' +
                JSON.stringify({
                  connected: target.isConnected,
                  buttonDisabled: target.closest('[data-sc-button]')?.hasAttribute('disabled'),
                  inputDisabled: input?.matches(':disabled') ?? null,
                }),
            );
          }
        },
        true,
      );
    });
    if (available) {
      const [chooser] = await Promise.all([
        page.waitForEvent('filechooser').catch(() => null),
        browse.click(),
      ]);
      // A click that opened no picker leaves the state that decided it for the failure report.
      if (!chooser)
        pickerState = await row.evaluate((card) =>
          JSON.stringify({
            button: Array.from(
              card.querySelectorAll('[data-sc-field-action] [data-sc-button]'),
            ).map((button) => ({
              text: button.textContent,
              disabled: button.hasAttribute('disabled'),
            })),
            inputs: Array.from(
              card.querySelectorAll<HTMLInputElement>('input[aria-label="Source file"]'),
            ).map((input) => ({ disabled: input.disabled, connected: input.isConnected })),
            status: Array.from(card.querySelectorAll('[role="status"]')).map((s) => s.textContent),
            clicks: Reflect.get(window, '__scPickerClicks'),
          }),
        );
      if (chooser) {
        chooserCurrent = await chooser
          .element()
          .evaluate(
            (e, id) =>
              e instanceof Element &&
              e.closest('[data-masonry-card]')?.getAttribute('data-masonry-card') === 'root:' + id,
            ids[0],
          );
        await chooser.setFiles([]);
      }
    }
    const neighborButtons = await neighbor
      .locator('[data-sc-field-action]')
      .getByText('Browse…', { exact: true })
      .count();
    await page.evaluate(async () => {
      const { app } = await import('/scripts/app.js'),
        h = app as unknown as Host;
      await h.loadGraphData(h.graph.serialize());
    });
    const after = await details();
    const got = {
      available,
      chooserCurrent,
      neighborButtons,
      fields: before.map((n) => n.fields.map((f) => [f.label, f.serialize, f.value])),
      saved: before.map((n) => n.saved),
      reopened: after.map((n) => n.saved),
    };
    const expected = media.slice(0, 2).map(([file]) => file);
    await observeInstalledBehavior(info, { before, after, landmarks, ...got }, got);
    expect(got, pickerState && 'No file picker opened; the card held ' + pickerState).toEqual({
      available: true,
      chooserCurrent: true,
      neighborButtons: 1,
      fields: expected.map((file) => [['File', false, file]]),
      saved: expected.map((file) => [file, 'image']),
      reopened: expected.map((file) => [file, 'image']),
    });
  },
);
