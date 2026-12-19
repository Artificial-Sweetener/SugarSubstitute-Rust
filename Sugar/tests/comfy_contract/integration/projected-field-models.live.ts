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
/** Drive real mounted Comfy fields and independently read their graph widget values. */
import type { Locator, Page } from '@playwright/test';
import { test, expect } from '../support/LiveComfy.js';
import {
  observeInstalledBehavior,
  WitnessLog,
  type Witness,
} from '../support/InstalledObservation.js';
import { loadWorkflow, setting, waitForWorkflowRestore } from '../support/NativeWorkflow.js';

async function mountField(page: Page, type: string) {
  await waitForWorkflowRestore(page);
  await setting(page, 'Comfy.VueNodes.Enabled', true);
  await setting(page, 'SugarCubes.Appearance.VisualStyle', 'fluent');
  await loadWorkflow(page);
  const id = await page.evaluate(async (type) => {
    const { app } = await import('/scripts/app.js');
    const node = window.LiteGraph?.createNode(type);
    if (!node) throw new Error('The installed Comfy graph did not create ' + type);
    node.pos = [470, 150];
    app.graph.add(node);
    return Number(node.id);
  }, type);
  const card = page.locator('.lg-node[data-node-id="' + id + '"]');
  await expect(card).toHaveAttribute('data-sc-style-node', '');
  return { id, card };
}

async function widget(page: Page, id: number, name: string, assign?: number) {
  return page.evaluate(
    async ({ id, name, assign }) => {
      const { app } = await import('/scripts/app.js');
      const graph = app.graph as unknown as {
        getNodeById(id: number): {
          widgets: { name: string; value: unknown; callback?(value: number): void }[];
        };
      };
      const found = graph.getNodeById(id).widgets.find((w) => w.name === name);
      if (!found) throw new Error('Missing native widget ' + name);
      if (assign !== undefined) {
        found.value = assign;
        found.callback?.(assign);
      }
      return found.value;
    },
    { id, name, assign },
  );
}

async function sampler(page: Page) {
  const { id, card } = await mountField(page, 'KSampler');
  const row = card.locator('[data-sc-style-row]:has([data-sc-number-label="Denoise"])');
  const input = row.locator('input[role="spinbutton"][data-sc-number-input]');
  const slider = row.locator('[data-sc-number-slider]');
  await expect(
    input,
    'S24: the denoise row owns a mounted, annotated native spinbutton',
  ).toBeVisible();
  return { id, row, input, slider };
}
async function enter(input: Locator, value: number) {
  await input.fill(String(value));
  await input.press('Enter');
}

test(
  'mounted numeric edits and independent graph writes synchronize the same denoise field',
  { tag: '@browser' },
  async ({ loaded: page }, info) => {
    const { id, input, slider } = await sampler(page);
    const read = async () => ({
      graph: await widget(page, id, 'denoise'),
      spinbutton: await input.inputValue(),
      slider: await slider.evaluate((el) => Reflect.get(el, 'value')),
    });
    await page.evaluate(
      (id) => window.dispatchEvent(new CustomEvent('compatibility-denoise-edit', { detail: id })),
      id,
    );
    const initial = await read();
    await enter(input, 0.45);
    const settle = async (value: number) => {
      const expected = { graph: value, spinbutton: String(value), slider: String(value) };
      await expect
        .poll(read)
        .toEqual(expected)
        .catch(() => {});
      return read();
    };
    const typed = await settle(0.45);
    await widget(page, id, 'denoise', 0.72);
    const external = await settle(0.72);
    await observeInstalledBehavior(info, { id, initial, typed, external }, { typed, external });
    expect
      .soft(
        typed,
        'S24: typing into the native spinbutton updates graph denoise and its projected slider',
      )
      .toEqual({ graph: 0.45, spinbutton: '0.45', slider: '0.45' });
    expect(
      external,
      'model-input-watcher: an independent graph write refreshes the same spinbutton and projected slider',
    ).toEqual({ graph: 0.72, spinbutton: '0.72', slider: '0.72' });
  },
);

test(
  'both denoise step buttons delegate exactly one native step and respect each endpoint',
  { tag: '@browser' },
  async ({ loaded: page }) => {
    const { id, row, input } = await sampler(page);
    for (const [direction, start, expected] of [
      ['increment', 0.99, 1],
      ['decrement', 0.01, 0],
    ] as const) {
      const native = row.locator('[data-sc-number-' + direction + ']');
      await expect(
        native,
        'S25: the mounted ' + direction + ' action belongs to this native field',
      ).toBeVisible();
      await enter(input, 0.5);
      await native.click();
      await expect
        .poll(() => widget(page, id, 'denoise'), {
          message:
            'S25: the ' + direction + ' button changes the midpoint by exactly one hundredth',
        })
        .toBeCloseTo(direction === 'increment' ? 0.51 : 0.49, 6);
      await enter(input, start);
      await native.click();
      await expect
        .poll(() => widget(page, id, 'denoise'), {
          message: 'S25: ' + direction + ' commits exactly 0.01 to the graph',
        })
        .toBe(expected);
      if (await native.isEnabled()) await native.click();
      expect(
        await widget(page, id, 'denoise'),
        'S25: stepping at the limit leaves the native value clamped',
      ).toBe(expected);
    }
  },
);

test(
  'the native denoise range and painted Fluent thumb agree at minimum midpoint and maximum',
  { tag: '@browser' },
  async ({ loaded: page }, info) => {
    const { row, input, slider } = await sampler(page);
    const positions: number[] = [];
    for (const [v, fraction] of [
      [0, 0],
      [0.5, 0.5],
      [1, 1],
    ] as const) {
      await enter(input, v);
      await expect(slider).toHaveJSProperty('value', String(v));
      const fill = row.locator('[data-sc-native-number-fill]');
      await expect
        .poll(
          () =>
            fill.evaluate((e) => {
              // An older host widens a bar inside the fill; a newer one clips the fill from the right.
              const bar = e.querySelector<HTMLElement>(':scope > div');
              if (bar) return bar.style.width;
              const clip = /inset\(0(?:px)? ([\d.]+)%/.exec((e as HTMLElement).style.clipPath);
              return clip ? String(100 - Number(clip[1])) + '%' : null;
            }),
          {
            message: 'S26: the underlying native fill follows denoise ' + v,
          },
        )
        .toBe(fraction * 100 + '%');
      const read = () =>
        slider.evaluate((el) => {
          const rail = el.getBoundingClientRect();
          const thumb = el.querySelector('[data-sc-slider-thumb]')?.getBoundingClientRect();
          return thumb && rail.width > thumb.width
            ? (thumb.left - rail.left) / (rail.width - thumb.width)
            : -1;
        });
      await expect
        .poll(async () => Math.abs((await read()) - fraction), {
          message: 'S26: painted thumb settles at ' + fraction + ' of its available track',
        })
        .toBeLessThan(0.02);
      positions.push(await read());
    }
    await info.attach('measured-host-state', {
      contentType: 'application/json',
      body: JSON.stringify({ positions }),
    });
    await info.attach('measured-host-outcome', {
      contentType: 'application/json',
      body: JSON.stringify({ matchedFractions: [0, 0.5, 1] }),
    });
  },
);

test(
  'implicit boolean captions keyboard and disabled state follow the native checkbox and release it',
  { tag: '@browser' },
  async ({ loaded: page }) => {
    const { id, card } = await mountField(page, 'PrimitiveBoolean');
    const row = card.locator('[data-sc-toggle-row]');
    const native = row.locator('[role=switch]');
    const projected = row.locator('[data-sc-boolean-checkbox]');
    const caption = row.locator('[data-sc-boolean-caption]');
    await expect(caption, 'S29: the implicit native boolean has its projected caption').toHaveText(
      'Enable',
    );
    await caption.click();
    await expect(native).toBeChecked();
    expect(await widget(page, id, 'value')).toBe(true);
    await row.focus();
    await row.press('Space');
    await expect(native).not.toBeChecked();
    await expect(projected).toHaveJSProperty('checked', false);
    await native.evaluate((el) => ((el as HTMLInputElement).disabled = true));
    await expect(
      projected,
      'S29: a disabled native switch disables the borrowed control',
    ).toHaveJSProperty('disabled', true);
    await row.focus();
    await row.press('Enter');
    expect(await widget(page, id, 'value')).toBe(false);
    await native.evaluate((el) => ((el as HTMLInputElement).disabled = false));
    await setting(page, 'SugarCubes.Appearance.VisualStyle', 'comfy');
    await expect(card.locator('[data-sc-boolean-checkbox]')).toHaveCount(0);
    await expect(card.locator('[role=switch]')).toBeEnabled();
  },
);

test(
  'numeric and multiline edits retain their own visible field frames and release them with the theme',
  { tag: '@browser' },
  async ({ loaded: page }) => {
    for (const [type, selector] of [
      ['KSampler', 'input[role=spinbutton]'],
      ['CLIPTextEncode', 'textarea'],
    ] as const) {
      const { card } = await mountField(page, type);
      const control = card.locator(selector).filter({ visible: true }).first();
      await expect(control, 'S160: the real ' + type + ' editing surface is visible').toBeVisible();
      const bounds = await control.evaluate((el) => {
        const frame = el.closest('[data-sc-style-edit-frame]'),
          row = el.closest('[data-sc-style-row]');
        const r = el.getBoundingClientRect(),
          f = frame?.getBoundingClientRect();
        return {
          owned: !!frame && !!row && row.contains(frame),
          fits:
            !!f &&
            f.width > 0 &&
            f.height > 0 &&
            r.left >= f.left - 1 &&
            r.right <= f.right + 1 &&
            r.top >= f.top - 1 &&
            r.bottom <= f.bottom + 1,
        };
      });
      expect(
        bounds,
        'S160: ' + type + ' has its own nonempty annotated frame containing its editable pixels',
      ).toEqual({ owned: true, fits: true });
      await setting(page, 'SugarCubes.Appearance.VisualStyle', 'comfy');
      await expect(card.locator('[data-sc-style-edit-frame]')).toHaveCount(0);
      await expect(
        control,
        'S160: withdrawing the themed frame leaves the installed editor usable',
      ).toBeEnabled();
    }
  },
);

test(
  'the native Preview Any mode keeps its authored labels and one selected segment across mouse keyboard and release',
  { tag: '@browser' },
  async ({ loaded: page }) => {
    const { id, card } = await mountField(page, 'PreviewAny');
    const row = card.locator('[data-sc-style-row]:has([data-sc-boolean-segments])');
    const segments = row.locator('[data-sc-boolean-segment]');
    const native = row.locator('[data-sc-boolean-native] > button');
    await expect(
      segments,
      'S28: the host supplies Plain text and Markdown modes in that order',
    ).toHaveText(['Plain text', 'Markdown']);
    const selected = async (on: boolean) => {
      await expect(row.locator('[data-sc-boolean-segment][aria-selected=true]')).toHaveText(
        on ? 'Markdown' : 'Plain text',
      );
      await expect(native.nth(on ? 1 : 0)).toHaveAttribute('aria-pressed', 'true');
      expect(
        await widget(page, id, 'preview_mode'),
        'S28: the native preview_mode follows the selected segment',
      ).toBe(on);
    };
    await selected(false);
    await segments.nth(1).click();
    await selected(true);
    await segments.nth(0).focus();
    await segments.nth(0).press('Enter');
    await selected(false);
    await setting(page, 'SugarCubes.Appearance.VisualStyle', 'comfy');
    await expect(card.locator('[data-sc-boolean-segments]')).toHaveCount(0);
    await expect(card.getByRole('button', { name: 'Plain text', exact: true })).toHaveAttribute(
      'aria-pressed',
      'true',
    );
  },
);

test(
  'Denoise keeps its label and spinbox when a native card narrows and widens',
  { tag: '@browser' },
  async ({ loaded: page }, info) => {
    const { id, row, input, slider } = await sampler(page);
    const resize = (width: number) =>
      page.evaluate(
        async ({ id, width }) => {
          const { app } = await import('/scripts/app.js');
          const graph = app.graph as unknown as {
            getNodeById(id: number): {
              size: number[];
              setSize(size: number[]): void;
              setDirtyCanvas(fg: boolean, bg: boolean): void;
            };
          };
          const node = graph.getNodeById(id);
          node.setSize([width, node.size[1]!]);
          node.setDirtyCanvas(true, true);
        },
        { id, width },
      );
    const labels = row.locator('[data-sc-style-caption]');
    const neighbours = async () =>
      Object.fromEntries(
        await Promise.all(
          ['seed', 'steps', 'cfg', 'sampler_name', 'scheduler'].map(
            async (name) => [name, await widget(page, id, name)] as const,
          ),
        ),
      );
    const widths = [];
    const log = new WitnessLog();
    // Name each part from the mounted element itself, so a measurement of another row's control
    // or of a clipped caption is recorded as what it is.
    const witness = async (
      outcome: string,
      stage: string,
      width: number,
      effect?: Pick<Witness, 'requested'>,
    ) => {
      const parts = await row.evaluate((element) => {
        const label = element.querySelector<HTMLElement>('[data-sc-style-caption]');
        const spin = element.querySelector<HTMLElement>('[data-sc-number-pair] > :first-child');
        const track = element.querySelector<HTMLElement>('[data-sc-number-slider]');
        const size = (part: HTMLElement | null) => ({
          width: part?.offsetWidth ?? 0,
          height: part?.offsetHeight ?? 0,
        });
        // Each style's slider reports its value as a property or, failing that, as ARIA.
        const sliderValue = track
          ? Number(
              (track as HTMLElement & { value?: unknown }).value ??
                track.getAttribute('aria-valuenow'),
            )
          : null;
        return {
          slider: track?.tagName.toLowerCase() ?? '',
          sliderValue,
          measured: [
            {
              subject: 'Denoise',
              receiver: label?.textContent?.trim() ?? '',
              clipped: !label || label.scrollWidth > label.clientWidth,
              ...size(label),
            },
            {
              subject: 'spinbutton',
              receiver:
                spin?.querySelector('input')?.getAttribute('role') ??
                spin?.getAttribute('role') ??
                '',
              ...size(spin),
            },
            {
              subject: 'slider',
              receiver: track?.hasAttribute('data-sc-number-slider') ? 'slider' : '',
              ...size(track),
            },
          ],
        };
      });
      for (const part of parts.measured) {
        const acted = effect && part.subject === 'spinbutton';
        log.add(outcome, {
          context: { slider: parts.slider, stage, width },
          ...part,
          ...(acted
            ? {
                requested: effect.requested,
                observed: [
                  await widget(page, id, 'denoise'),
                  Number(await input.inputValue()),
                  parts.sliderValue,
                ],
              }
            : {}),
        });
      }
    };
    for (const [style, selector] of [
      ['fluent', 'fluent-slider'],
      ['spectrum', 'sc-spectrum-slider'],
      ['photopro', 'input'],
      ['gimp', 'sc-gimp-slider'],
    ] as const) {
      await setting(page, 'SugarCubes.Appearance.VisualStyle', style);
      await expect(row.locator(selector + '[data-sc-number-slider]')).toHaveCount(1);
      const measure = async () =>
        row.evaluate((element) => {
          const label = element.querySelector<HTMLElement>('[data-sc-style-caption]')!;
          const spin = element.querySelector<HTMLElement>('[data-sc-number-pair] > :first-child')!;
          const track = element.querySelector<HTMLElement>('[data-sc-number-slider]')!;
          const right = spin.getBoundingClientRect().right;
          const steps = Array.from(
            element.closest('.lg-node')?.querySelectorAll('[data-sc-style-caption]') ?? [],
          )
            .find((caption) => caption.textContent?.trim() === 'Steps')
            ?.closest('[data-sc-style-row]')
            ?.querySelector<HTMLElement>('[data-sc-number-spinner]');
          return {
            labelFits: label.clientWidth > 0 && label.scrollWidth <= label.clientWidth,
            spin: spin.offsetWidth,
            track: track.offsetWidth,
            aligned: !!steps && Math.abs(right - steps.getBoundingClientRect().right) < 2,
          };
        });
      await resize(420);
      await expect(slider).toBeVisible();
      await expect(labels).toHaveText('Denoise');
      await expect.poll(async () => (await measure()).track).toBeGreaterThan(70);
      const wide = await measure();
      await witness('wide', 'wide', 420);
      const capture = async (width: number) => {
        if (style !== 'fluent') return;
        await info.attach('denoise-' + String(width), {
          body: await page
            .locator('.lg-node[data-node-id="' + String(id) + '"]')
            .screenshot({ animations: 'disabled' }),
          contentType: 'image/png',
        });
      };
      await resize(270);
      await expect
        .poll(async () => {
          const result = await measure();
          return result.labelFits && result.track >= 40 && result.track <= wide.track;
        })
        .toBe(true);
      await witness('narrowed', 'narrowed', 270);
      await capture(270);
      await resize(235);
      await expect
        .poll(async () => {
          const { labelFits, spin, track } = await measure();
          return labelFits && spin === wide.spin && track >= 40 && track < wide.track;
        })
        .toBe(true);
      const reduced = await measure();
      await witness('readable', 'reduced', 235);
      await resize(200);
      await expect(slider).toBeHidden();
      await expect
        .poll(measure)
        .toMatchObject({ labelFits: true, spin: wide.spin, track: 0, aligned: true });
      const compact = await measure();
      await witness('compact', 'compact', 200);
      await capture(200);
      // A value of its own per style, so a commit that never happened cannot pass on the last one.
      const value = { fluent: 0.63, spectrum: 0.42, photopro: 0.71, gimp: 0.28 }[style];
      const before = await neighbours();
      await enter(input, value);
      await expect.poll(() => widget(page, id, 'denoise')).toBe(value);
      await resize(420);
      await expect(slider).toBeVisible();
      await expect.poll(async () => Number(await input.inputValue())).toBe(value);
      await expect.poll(measure).toEqual(wide);
      await witness('restored', 'restored', 420, { requested: value });
      const after = await neighbours();
      expect(after, 'Committing Denoise leaves the other sampler widgets as they were').toEqual(
        before,
      );
      widths.push({ style, value, wide, reduced, compact, neighbours: { before, after } });
    }
    await observeInstalledBehavior(
      info,
      { widths, witnesses: log.witnesses },
      { wide: true, narrowed: true, readable: true, compact: true, restored: true },
    );
  },
);
