/** @jest-environment node */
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
 * In a real browser, a Cube's model badge and name are cut only when the title has no room left.
 * jsdom lays nothing out, so only a browser can show this.
 */
import { build } from 'esbuild';
import { chromium, type Browser, type Page } from '@playwright/test';
import {
  closeBrowserFixture,
  launchHeadlessBrowser,
} from '../../frontend_core/support/BrowserFixtureLifetime.js';
import type {} from '../support/CubeModelTitleBrowser.js';

let browser: Browser;
let page: Page;

beforeAll(async () => {
  const result = await build({
    entryPoints: ['tests/surface/support/CubeModelTitleBrowser.ts'],
    bundle: true,
    format: 'iife',
    platform: 'browser',
    target: 'es2022',
    write: false,
  });
  const script = result.outputFiles[0]?.text;
  if (!script) throw new Error('Missing Cube title fixture');
  browser = await launchHeadlessBrowser(chromium);
  page = await browser.newPage({ viewport: { width: 900, height: 300 } });
  await page.setContent('<!doctype html><body style="font:600 18px sans-serif"></body>');
  await page.addScriptTag({ content: script });
});

afterAll(async () => {
  await page.close();
  await closeBrowserFixture(browser, undefined);
});

/** Lay one Cube title out in a header of `room` pixels and measure its parts. */
function layOut(model: string, title: string, room: number) {
  return page.evaluate((input) => window.layOutCubeTitle(input), { model, title, room });
}

test.each([
  ['SDXL', 'SDXL/Base'],
  ['Flux2 Klein', 'Flux2 Klein/Edit'],
  ['Anima', 'Anima/A'],
  ['SDXL', 'SDXL/Contextual Upscale by Region'],
])('shows the whole badge %s and name of %s while there is room', async (model, title) => {
  const { badge, name } = await layOut(model, title, 800);
  expect(badge.shown).toBe(badge.needed);
  expect(name.shown).toBe(name.needed);
});

test('needs no more room than both parts take together', async () => {
  const { width } = await layOut('SDXL', 'SDXL/Base', 800);
  const { badge, name } = await layOut('SDXL', 'SDXL/Base', Math.ceil(width));
  expect(badge.shown).toBe(badge.needed);
  expect(name.shown).toBe(name.needed);
});

test('cuts a long name and keeps a short badge whole when there is too little room', async () => {
  const { width, badge, name } = await layOut('SDXL', 'SDXL/Contextual Upscale by Region', 160);
  expect(badge.shown).toBe(badge.needed);
  expect(name.shown).toBeLessThan(name.needed);
  expect(name.shown).toBeGreaterThan(60);
  expect(width).toBeLessThanOrEqual(160);
});

test('shares a very narrow header between a long badge and a long name', async () => {
  const { width, badge, name } = await layOut('Flux2 Klein', 'Flux2 Klein/Edit by Prompt', 120);
  expect(badge.shown).toBeLessThan(badge.needed);
  expect(badge.shown).toBeGreaterThan(30);
  expect(name.shown).toBeGreaterThan(30);
  expect(width).toBeLessThanOrEqual(120);
});
