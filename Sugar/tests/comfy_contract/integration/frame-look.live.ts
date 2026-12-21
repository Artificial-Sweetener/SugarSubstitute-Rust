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

/**
 * Hold the Substitute Frame to the look it has on the control host, on every host.
 *
 * The frame's references are named `frame-*` and are never replaced by a newer host's capture:
 * whatever a newer ComfyUI frontend draws, the accepted look is the control's. Each measured part
 * is compared with the control's own measurement and a failure names the part, what this host
 * draws and what the control draws.
 */
import { observeInstalledBehavior } from '../support/InstalledObservation.js';
import { readFile } from 'node:fs/promises';
import path from 'node:path';
import type { Page } from '@playwright/test';
import { expect, recordAppearance, settlePaintedImages, test } from '../support/LiveComfy.js';
import { OPERATION_HANG_GUARD_MS } from '../../frontend_core/support/HangGuard.js';

interface FrameLook {
  readonly menuDocked: boolean;
  readonly toolbarRow: {
    left: number;
    gapBelowTabs: number;
    widthShortOfWindow: number;
    height: number;
  };
  readonly floatingChromeAroundToolbar: string[];
  readonly overridesGapToCluster: number;
  readonly frameButtonsWithVisibleBorder: string[];
  readonly clusterLooks: string[];
  readonly clusterButtonsUnlikeTheOthers: string[];
  readonly tabGaps: number[];
  readonly tab: string;
}

/** Measure the frame parts whose look the control defines, in host-independent terms. */
function measureFrame(): FrameLook {
  const box = (element: Element) => element.getBoundingClientRect();
  const round = (value: number) => Math.round(value * 10) / 10;
  const alpha = (color: string) => {
    if (color === 'transparent') return 0;
    const parts = color.match(/[\d.]+/g)?.map(Number) ?? [];
    const slash = /\/\s*([\d.]+)\)$/.exec(color);
    if (slash) return Number(slash[1]);
    return color.startsWith('rgba') ? (parts[3] ?? 1) : 1;
  };
  const label = (element: Element) =>
    element.getAttribute('aria-label') ||
    element.getAttribute('data-testid') ||
    element.className.toString().slice(0, 40);
  const visibleBorder = (style: CSSStyleDeclaration) =>
    (['Top', 'Right', 'Bottom', 'Left'] as const).some(
      (side) =>
        Number.parseFloat(style.getPropertyValue(`border-${side.toLowerCase()}-width`)) > 0 &&
        style.getPropertyValue(`border-${side.toLowerCase()}-style`) !== 'none' &&
        alpha(style.getPropertyValue(`border-${side.toLowerCase()}-color`)) > 0,
    );
  const tabs = document.querySelector('[data-testid="topbar-workflow-tabs"]');
  const line = document.querySelector('[data-sc-substitute-toolbar-line]');
  const bar = document.querySelector('[data-sc-substitute-toolbar]');
  const slot = bar?.querySelector('.sc-overrides-dock-slot');
  const tabsBottom = tabs ? box(tabs).bottom : 0;
  const chrome: string[] = [];
  for (
    let element = bar?.parentElement ?? null;
    element && element !== line;
    element = element.parentElement
  ) {
    const style = getComputedStyle(element);
    const parts = [
      style.borderTopLeftRadius !== '0px' ? `corner radius ${style.borderTopLeftRadius}` : '',
      style.boxShadow !== 'none' ? 'shadow' : '',
      alpha(style.backgroundColor) > 0 ? `fill ${style.backgroundColor}` : '',
      style.padding !== '0px' ? `padding ${style.padding}` : '',
    ].filter(Boolean);
    if (parts.length) chrome.push(`${label(element)}: ${parts.join(', ')}`);
  }
  // The cluster is what the row shows: buttons the bar holds but places elsewhere, such as the
  // queue toggle docked in the generation strip, are not part of it.
  const row = line ? box(line) : null;
  const cluster =
    bar && row
      ? [...bar.querySelectorAll('button')].filter((button) => {
          const rect = box(button);
          return (
            !slot?.contains(button) &&
            rect.width > 0 &&
            rect.top >= row.top &&
            rect.bottom <= row.bottom &&
            !button.parentElement?.closest('button')
          );
        })
      : [];
  const look = (button: Element) => {
    const style = getComputedStyle(button);
    const rect = box(button);
    return [
      `${round(rect.width)}x${round(rect.height)}`,
      `radius ${style.borderTopLeftRadius}`,
      alpha(style.backgroundColor) > 0 ? `fill ${style.backgroundColor}` : 'no fill',
      visibleBorder(style) ? `border ${style.borderTopColor}` : 'no border',
    ].join(', ');
  };
  const looks = cluster.map(look);
  const usual =
    looks.find((value, _, all) => all.filter((other) => other === value).length > 1) ?? looks[0];
  const tabElements = [...document.querySelectorAll('sc-workflow-tab')];
  const firstTab = tabElements[0];
  const tabStyle = firstTab ? getComputedStyle(firstTab) : null;
  return {
    menuDocked: !!document.querySelector('[data-sc-substitute-toolbar-menu]'),
    toolbarRow: line
      ? {
          left: round(box(line).left),
          gapBelowTabs: round(box(line).top - tabsBottom),
          widthShortOfWindow: round(document.documentElement.clientWidth - box(line).width),
          height: round(box(line).height),
        }
      : { left: -1, gapBelowTabs: -1, widthShortOfWindow: -1, height: -1 },
    floatingChromeAroundToolbar: chrome,
    overridesGapToCluster:
      slot && cluster.length > 0 ? round(box(cluster[0]!).left - box(slot).right) : -1,
    frameButtonsWithVisibleBorder: [
      ...document.querySelectorAll(
        'header.sc-substitute-frame [data-sc-button], .sc-orb-actions [data-sc-button]',
      ),
    ]
      .filter(
        (button) => button.getClientRects().length > 0 && visibleBorder(getComputedStyle(button)),
      )
      .map(label),
    clusterLooks: [...new Set(looks)],
    clusterButtonsUnlikeTheOthers: cluster.filter((_, index) => looks[index] !== usual).map(label),
    tabGaps: tabElements
      .slice(1)
      .map((tab, index) => round(box(tab).left - box(tabElements[index]!).right)),
    tab: tabStyle
      ? `${round(box(firstTab!).height)}px high, radius ${tabStyle.borderTopLeftRadius} ${tabStyle.borderTopRightRadius} ${tabStyle.borderBottomRightRadius} ${tabStyle.borderBottomLeftRadius}`
      : 'missing',
  };
}

/** Explain each part that differs from the control in terms of what to change. */
const DIRECTION: Record<keyof FrameLook, string> = {
  menuDocked:
    'the toolbar menu is not marked [data-sc-substitute-toolbar-menu], so the frame does not dock the row under the tabs; SubstituteToolbarLayout must find the menu in this host form',
  toolbarRow:
    'the toolbar row must start at the window edge right under the tabs and span the window',
  floatingChromeAroundToolbar:
    'ComfyUI wraps its action bar in chrome the control does not have; the frame must flatten it',
  overridesGapToCluster:
    'the global overrides must fill the row up to the right-hand button cluster',
  frameButtonsWithVisibleBorder:
    "the frame's buttons show a border; a host style must not override their transparent border",
  clusterLooks: 'the right-hand cluster buttons must share one look',
  clusterButtonsUnlikeTheOthers:
    'a button in the right-hand cluster does not look like the others; the frame must style every button ComfyUI places in the row',
  tabGaps: 'workflow tabs must sit flush',
  tab: 'the workflow tab shape differs',
};

/** Turn the frame on in a known state: two workflow tabs and no pointer over the frame. */
async function frameState(page: Page): Promise<void> {
  await page.evaluate(() => window.SugarCubes.setSubstituteFrame(true));
  await expect(page.locator('header.sc-substitute-frame')).toHaveCount(1);
  await expect(page.locator('[data-sc-substitute-toolbar]')).toHaveCount(1);
  await page.locator('.sc-workflow-new').click();
  await expect(page.locator('sc-workflow-tab')).toHaveCount(2);
  // Hosts with a start screen keep the toolbar inert until the user enters the canvas.
  const emptyWorkflow = page.getByTestId('new-tab-start-empty-workflow');
  if (await emptyWorkflow.isVisible()) {
    await emptyWorkflow.click();
    await expect(emptyWorkflow).toBeHidden();
    await expect(page.locator('[data-sc-substitute-toolbar]')).toBeVisible();
  }
  await page.mouse.move(700, 600);
}

test(
  'the Substitute Frame keeps the control look: docked toolbar, flat buttons, flush tabs, one cluster look',
  { tag: '@browser' },
  async ({ loaded: page }, info) => {
    await frameState(page);
    let previous = '';
    let look: FrameLook | null = null;
    // The frame settles over a few layout passes; measure until two readings agree.
    await expect
      .poll(
        async () => {
          look = await page.evaluate(measureFrame);
          const current = JSON.stringify(look);
          const settled = current === previous;
          previous = current;
          return settled;
        },
        { message: 'the frame layout settles', timeout: OPERATION_HANG_GUARD_MS },
      )
      .toBe(true);
    const measured = look as unknown as FrameLook;
    await observeInstalledBehavior(info, measured, measured);
    await info.attach('frame-look', {
      body: JSON.stringify(measured, null, 2),
      contentType: 'application/json',
    });
    const control = path.join(
      path.dirname(info.file),
      '..',
      'support',
      'reference-images',
      info.project.name,
      'frame-look.json',
    );
    const accepted = await readFile(control, 'utf8').then(
      (text) => JSON.parse(text) as FrameLook,
      () => null,
    );
    if (accepted)
      for (const key of Object.keys(DIRECTION) as (keyof FrameLook)[])
        expect
          .soft(
            measured[key],
            `Frame look drift in ${key}: ${DIRECTION[key]}. This host: ${JSON.stringify(measured[key])}. Control: ${JSON.stringify(accepted[key])}`,
          )
          .toEqual(accepted[key]);
    expect(JSON.stringify(measured, null, 2)).toMatchSnapshot('frame-look.json');
    const frame = page.locator('header.sc-substitute-frame');
    // The page screenshot below bypasses expectAppearance, so it settles the frame's images itself;
    // the orb is a canvas drawn once its layer images decode, so it waits for the orb's pixels too.
    await settlePaintedImages(frame);
    await expect
      .poll(
        () =>
          frame
            .locator('[aria-label="Application menu"] > canvas')
            .evaluate(
              (canvas: HTMLCanvasElement) =>
                canvas.hidden ||
                canvas.getContext('2d')!.getImageData(canvas.width >> 1, canvas.height >> 1, 1, 1)
                  .data[3]! > 0,
            ),
        { message: 'the orb has painted', timeout: OPERATION_HANG_GUARD_MS },
      )
      .toBe(true);
    await expect
      .soft(page, 'the frame tab strip, orb and toolbar edge look as on the control')
      .toHaveScreenshot('frame-top.png', {
        clip: { x: 0, y: 0, width: 1440, height: 80 },
        mask: [page.locator('[data-sc-substitute-toolbar]')],
        animations: 'disabled',
        caret: 'hide',
        threshold: 0.15,
        maxDiffPixelRatio: 0.003,
      });
    await recordAppearance(frame, 'frame-top', 'frame-top');
  },
);
