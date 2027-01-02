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
/** Measure native advanced disclosure against the real single-column masonry layout. */
import { test, expect } from '../support/LiveComfy.js';
import { observeInstalledBehavior } from '../support/InstalledObservation.js';
import { command, setting, waitForWorkflowRestore } from '../support/NativeWorkflow.js';
import type { ComfyNode } from '../../../frontend/comfyui/ui/types/graph.js';

test(
  'advanced inputs move the native footer and the next masonry card together',
  { tag: '@browser' },
  async ({ loaded: page }, info) => {
    await waitForWorkflowRestore(page);
    await setting(page, 'SugarCubes.Appearance.VisualStyle', 'fluent');
    await page.evaluate(async () => {
      const { app } = await import('/scripts/app.js');
      const graph = app.graph as unknown as { clear(): void; add(node: ComfyNode): void };
      graph.clear();
      for (const type of ['KSamplerAdvanced', 'EmptyLatentImage']) {
        const node = window.LiteGraph!.createNode(type)!;
        for (const widget of node.widgets ?? []) {
          if (
            !['cfg', 'start_at_step', 'end_at_step', 'return_with_leftover_noise'].includes(
              widget.name ?? '',
            )
          )
            continue;
          Object.assign((widget.options ??= {}), { advanced: true });
          Reflect.set(widget, 'advanced', true);
        }
        graph.add(node);
      }
    });
    await page.setViewportSize({ width: 720, height: 900 });
    await command(page, 'SugarCubes.ToggleMasonry');
    const view = page.locator('.sugarcubes-workflow-masonry');
    await expect(page.locator('[data-sugarcubes-masonry="true"]').first()).toBeAttached();
    await expect(view.getByTestId('advanced-inputs-button')).toBeVisible();
    await page.emulateMedia({ reducedMotion: 'no-preference' });
    const details = await view.evaluate(async (surface) => {
      const cards = surface.querySelectorAll<HTMLElement>('[data-masonry-card]');
      const first = cards[0]!,
        second = cards[1]!;
      const footer = () => first.querySelector<HTMLElement>('[data-testid=advanced-inputs-button]');
      const roll = () =>
        first.querySelector<HTMLElement>('[data-testid=node-collapse-button]')!.click();
      const read = () => {
        const a = first.getBoundingClientRect(),
          b = second.getBoundingClientRect(),
          f = footer()?.getBoundingClientRect();
        const rows = [...first.querySelectorAll('[data-sc-style-fields] > [data-sc-style-row]')]
          .map((row) => row.getBoundingClientRect())
          .filter((rect) => rect.height > 0)
          .map((rect) => ({ top: rect.top - a.top, height: rect.height }));
        return {
          height: a.height,
          gap: b.top - a.bottom,
          inset: a.bottom - (f?.bottom ?? 0),
          footerHeight: f?.height ?? 0,
          rows,
          independent: second.getAnimations().some((effect) => effect.playState === 'running'),
        };
      };
      // Baseline the mounted cards after row styling and the initial masonry placement finish.
      await document.fonts.ready;
      const mounted = () =>
        surface
          .getAnimations({ subtree: true })
          .filter(
            (animation) =>
              animation.playState === 'running' &&
              animation.effect?.getTiming().iterations !== Infinity,
          );
      for (let pending = mounted(); pending.length; pending = mounted()) {
        await Promise.allSettled(pending.map((animation) => animation.finished));
      }
      const initial = read();
      const toggle = async (reverse = false, click = () => footer()!.click()) => {
        const frames = [read()];
        click();
        let reversed = false;
        do {
          // Sample after all animation callbacks for this paint, including a newly mounted card.
          await new Promise<void>((resolve) => requestAnimationFrame(() => setTimeout(resolve, 0)));
          const frame = read();
          frames.push(frame);
          if (
            reverse &&
            !reversed &&
            frame.height < frames[0]!.height - 1 &&
            frame.height > initial.height + 1
          ) {
            click();
            reversed = true;
            frames.push(read());
          }
        } while (first.querySelector('[data-sc-disclosing]'));
        return { frames, reversed, end: read() };
      };
      const open = await toggle();
      const reversal = await toggle(true);
      const rolled = await toggle(false, roll);
      const unrolled = await toggle(false, roll);
      const close = await toggle();
      return { initial, open, reversal, close, rolled, unrolled };
    });
    const { initial, open, reversal, close, rolled, unrolled } = details;
    const frames = [...open.frames, ...reversal.frames, ...close.frames];
    const all = [...frames, ...rolled.frames, ...unrolled.frames];
    const full = open.end.rows;
    const outcome = {
      stacked: initial.gap > 0 && initial.gap < 30,
      opened: open.end.height > initial.height + 1,
      moved: open.frames.some(
        (f) => f.height > initial.height + 1 && f.height < open.end.height - 1,
      ),
      reversed: reversal.reversed && Math.abs(reversal.end.height - open.end.height) < 1,
      closed: Math.abs(close.end.height - initial.height) < 1,
      spaced: all.every((f) => Math.abs(f.gap - initial.gap) < 1),
      synchronized: all.every((f) => !f.independent),
      natural:
        full.length > initial.rows.length &&
        full.length >= 4 &&
        all.every((frame) =>
          frame.rows.every((row, index) => {
            const expected = (frame.rows.length === full.length ? full : initial.rows)[index];
            return (
              expected &&
              Math.abs(row.height - expected.height) < 1 &&
              Math.abs(row.top - expected.top) < 1
            );
          }),
        ),
      rolls:
        rolled.end.height < initial.height &&
        Math.abs(unrolled.end.height - open.end.height) < 1 &&
        [rolled, unrolled].every((run) =>
          run.frames.some(
            (f) => f.height > rolled.end.height + 1 && f.height < open.end.height - 1,
          ),
        ),
      attached: frames.every((f) => f.footerHeight > 0 && Math.abs(f.inset - initial.inset) < 1),
    };
    await observeInstalledBehavior(info, details, outcome);
    expect(outcome, JSON.stringify(details)).toEqual({
      stacked: true,
      opened: true,
      moved: true,
      reversed: true,
      closed: true,
      spaced: true,
      synchronized: true,
      natural: true,
      rolls: true,
      attached: true,
    });
  },
);
