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
/** Exercise live controls without letting automated scrolling hide an unreachable field. */
import type { Locator, Page } from '@playwright/test';
import type { Witness, WitnessContext } from './InstalledObservation.js';
import { expect } from './LiveComfy.js';

/** Receive each measured toolbar action for the outcome a scenario files it under. */
export type WitnessSink = (witness: Witness) => void;

/** Inspect the receiver under the pointer before any locator action can scroll the page. */
async function pointer(field: Locator) {
  return field.evaluate((element) => {
    const rect = element.getBoundingClientRect();
    const x = rect.left + rect.width / 2;
    const y = rect.top + rect.height / 2;
    const hit = document.elementFromPoint(x, y);
    const receiver = element.matches('input[role="spinbutton"]')
      ? element.closest('[data-override-key]')
      : element;
    // Named from the element under the pointer alone, so a control that sits beneath another
    // one, outside its clip or at no size reports that other owner or none.
    const owner = hit?.closest('[data-override-key]') ?? hit?.closest('button[aria-label]');
    return {
      x,
      y,
      reachable: rect.width > 0 && rect.height > 0 && !!hit && !!receiver?.contains(hit),
      receiver: owner?.getAttribute('data-override-key') ?? owner?.getAttribute('aria-label') ?? '',
      width: rect.width,
      height: rect.height,
    };
  });
}

/** Scroll clipped ancestors using wheel input. The field itself must receive the final hit. */
export async function pointAt(page: Page, target: Locator) {
  await expect(target).toHaveCount(1);
  await expect(target).toBeVisible();
  let result = await pointer(target);
  await expect
    .poll(
      async () => {
        const before = await pointer(target);
        if (before.reachable) {
          // A delayed wheel event can move a field out of reach during pointer movement.
          await page.mouse.move(before.x, before.y);
          await target.evaluate(
            () => new Promise<void>((resolve) => requestAnimationFrame(() => resolve())),
          );
          result = await pointer(target);
          return result.reachable && result.x === before.x && result.y === before.y;
        }
        const scroll = await target.evaluate((element) => {
          const r = element.getBoundingClientRect();
          const x = r.left + r.width / 2;
          for (let parent = element.parentElement; parent; parent = parent.parentElement) {
            const b = parent.getBoundingClientRect();
            if (x >= b.left && x < b.right) continue;
            if (
              !/^(auto|scroll)$/.test(getComputedStyle(parent).overflowX) ||
              parent.scrollWidth <= parent.clientWidth
            )
              continue;
            const start = Math.max(b.left, 0),
              end = Math.min(b.right, innerWidth);
            if (end <= start) continue;
            return {
              x: (start + end) / 2,
              y: b.top + b.height / 2,
              distance: Math.round(x - (start + end) / 2),
            };
          }
          return null;
        });
        if (scroll) {
          await page.mouse.move(scroll.x, scroll.y);
          await page.mouse.wheel(scroll.distance, 0);
        }
        return false;
      },
      { message: 'Receive real pointer input at ' + target.toString() },
    )
    .toBe(true);
  return result;
}

/** Read where the overrides toolbar is presented at the moment of a measurement. */
export async function toolbarContext(page: Page): Promise<WitnessContext> {
  const bar = page.getByRole('toolbar', { name: 'Global overrides' });
  return bar.evaluate((element) => ({
    presentation: element.getAttribute('data-presentation') ?? '',
    placement: element.getAttribute('data-placement') ?? '',
    layout: document.querySelector('.sugarcubes-workflow-masonry') ? 'masonry' : 'graph',
    viewport: innerWidth,
  }));
}

const fields = { sampler_name: 4, scheduler: 5, steps: 2, cfg: 3, seed: 0 };
type Key = keyof typeof fields;

/** Check the live widget and the independent KSampler wire order in the saved graph. */
export async function values(page: Page, id: string) {
  return page.evaluate(
    async ({ id, fields }) => {
      const { app } = await import('/scripts/app.js');
      const graph = app.graph as unknown as {
        _nodes: { id: number; widgets: { name: string; value: unknown }[] }[];
        serialize(): { nodes: { id: number; widgets_values: unknown[] }[] };
      };
      const node = graph._nodes.find((n) => String(n.id) === id);
      const saved = graph.serialize().nodes.find((n) => String(n.id) === id);
      if (!node || !saved) throw new Error('Missing active KSampler ' + id);
      return Object.fromEntries(
        Object.entries(fields).map(([key, index]) => [
          key,
          [node.widgets.find((w) => w.name === key)?.value, saved.widgets_values[index]],
        ]),
      );
    },
    { id, fields },
  );
}

function override(page: Page, key: Key) {
  return page
    .getByRole('toolbar', { name: 'Global overrides' })
    .locator('[data-override-key="' + key + '"]');
}

/** Demand one listbox owned by this exact trigger, including the focused search field. */
async function choose(page: Page, key: 'sampler_name' | 'scheduler', value: string) {
  const name = key === 'scheduler' ? 'Scheduler' : 'Sampler';
  const trigger = override(page, key).getByRole('combobox', { name, exact: true });
  const overlays = page.getByTestId('widget-select-default-overlay').filter({ visible: true });
  await expect(overlays).toHaveCount(0);
  const { x, y } = await pointAt(page, trigger);
  await page.mouse.click(x, y);
  await expect(trigger).toHaveAttribute('aria-expanded', 'true');
  await expect(overlays).toHaveCount(1);
  const owner = await trigger.getAttribute('aria-controls');
  if (!owner) throw new Error(name + ' has no popup owner');
  // Reka assigns the listbox role to either the overlay or its inner viewport.
  const listbox = overlays.and(page.getByRole('listbox')).or(overlays.getByRole('listbox'));
  await expect(listbox).toHaveCount(1);
  await expect(listbox).toHaveAttribute('id', owner);
  const search = overlays.getByTestId('widget-select-default-search-input');
  await expect(search).toHaveAttribute('aria-controls', owner);
  await expect(search).toBeFocused();
  await page.keyboard.type(value);
  const option = listbox.getByRole('option', { name: value, exact: true });
  await expect(option).toBeVisible();
  if (key === 'scheduler') {
    await expect(listbox.getByRole('option')).toHaveCount(1);
    await expect(search).toBeFocused();
    await page.keyboard.press('ArrowDown');
    await pointAt(page, option);
    await expect(option).toHaveAttribute('data-highlighted', /.*/);
    await expect(search).toBeFocused();
    await page.keyboard.press('Enter');
  } else await option.click();
  await expect(overlays).toHaveCount(0);
  await expect(trigger).toBeFocused();
  return trigger;
}

/** Enter through the actual drag target and require focus before changing a numeric value. */
async function enter(page: Page, key: 'steps' | 'cfg' | 'seed', value: number) {
  const input = override(page, key).locator('input[role="spinbutton"]');
  const { x, y } = await pointAt(page, input);
  await page.mouse.dblclick(x, y, { delay: 35 });
  await expect(input).toBeFocused();
  await page.keyboard.press('Control+a');
  await page.keyboard.type(String(value));
  await page.keyboard.press('Enter');
  return input;
}

/**
 * Change all five controls on every pass and return to Sampler by wheel after Seed.
 *
 * Each settled edit goes to `witness` with the control that was addressed, the element under
 * its center once the edit closed, and the live and saved values read back from the graph.
 */
export async function editOverrides(page: Page, id: string, pass: number, witness?: WitnessSink) {
  const expected = {
    sampler_name: pass % 2 ? 'dpmpp_2m' : 'heunpp2',
    scheduler: pass % 2 ? 'normal' : 'karras',
    steps: 21 + pass,
    cfg: 6 + pass,
    seed: 314159 + pass,
  };
  const result: Record<string, unknown[]> = {};
  for (const key of Object.keys(fields) as Key[]) {
    const field =
      key === 'sampler_name' || key === 'scheduler'
        ? await choose(page, key, expected[key])
        : await enter(page, key, expected[key]);
    result[key] = [expected[key], expected[key]];
    await expect.poll(() => values(page, id)).toMatchObject(result);
    // Let the committed value resize the row without scrolling it back to the field.
    await field.evaluate(
      () =>
        new Promise<void>((resolve) =>
          requestAnimationFrame(() => requestAnimationFrame(() => resolve())),
        ),
    );
    const { receiver, width, height, reachable } = await pointer(field);
    expect({ receiver, reachable }).toEqual({ receiver: key, reachable: true });
    witness?.({
      context: await toolbarContext(page),
      subject: key,
      receiver,
      width,
      height,
      requested: expected[key],
      observed: (await values(page, id))[key] ?? [],
    });
  }
  await pointAt(
    page,
    override(page, 'sampler_name').getByRole('combobox', { name: 'Sampler', exact: true }),
  );
  return result;
}
