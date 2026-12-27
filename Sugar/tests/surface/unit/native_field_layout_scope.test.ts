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
/** Prove a scoped field-layout rule reaches only the rows that lie inside its scope. */
import { afterEach, expect, test } from '@jest/globals';

import {
  fieldLayout,
  nativeFieldLayoutCss,
} from '../../../frontend/comfyui/ui/surface/appearance/NativeFieldLayoutStyles.js';

afterEach(() => document.body.replaceChildren());

const NUMBER_ROW = '[data-sc-style-row][data-sc-style-widget^="WidgetInputNumber"]';
// jsdom cannot read `:where()` inside `:is()`, so the scope names the node plainly.
const SCOPE = 'html[data-sc-visual-style] [data-sc-style-node]';
const NUMBER_VALUE = `${fieldLayout(SCOPE, NUMBER_ROW)} > [data-sc-style-value]`;

const LAYOUT =
  '<div data-sc-style-layout><div data-sc-style-caption>seed</div><div data-sc-style-value></div></div>';

test.each([
  [
    'a row inside the scope',
    `<div data-sc-style-node><div data-sc-style-row data-sc-style-widget="WidgetInputNumber">${LAYOUT}</div></div>`,
    true,
  ],
  [
    'a row that lays out its own field inside the scope',
    '<div data-sc-style-node><div data-sc-style-row data-sc-style-layout data-sc-style-widget="WidgetInputNumber"><div data-sc-style-value></div></div></div>',
    true,
  ],
  [
    'a widget whose root is both the node and the row',
    `<div data-sc-style-node data-sc-style-row data-sc-style-widget="WidgetInputNumber">${LAYOUT}</div>`,
    false,
  ],
])('a scoped number rule reaches %s: %s', (_form, markup, reached) => {
  document.documentElement.setAttribute('data-sc-visual-style', 'photopro');
  document.body.innerHTML = markup;
  const value = document.querySelector('[data-sc-style-value]')!;
  expect(value.matches(NUMBER_VALUE)).toBe(reached);
});

test('an unscoped rule keeps both forms', () => {
  expect(fieldLayout('', NUMBER_ROW)).toBe(
    `:is(${NUMBER_ROW} [data-sc-style-layout], ${NUMBER_ROW}[data-sc-style-layout])`,
  );
});

test.each([
  [
    'inside its row',
    '<div data-sc-style-row><div data-sc-style-layout><div data-sc-style-value><div class="sc-model-mount"></div></div></div></div>',
  ],
  [
    'that is its row',
    '<div data-sc-style-row data-sc-style-layout><div data-sc-style-value><div class="sc-model-mount"></div></div></div>',
  ],
])('a model field keeps its own width in a layout %s', (_form, markup) => {
  document.body.innerHTML = `<div data-sc-style-node>${markup}</div>`;
  const css = nativeFieldLayoutCss('[data-sc-style-node]');
  const rule = Array.from(css.matchAll(/([^{}]+)\{([^{}]*)\}/g)).find((match) =>
    match[2]!.includes('flex-basis:360px'),
  )!;
  expect(document.querySelector('[data-sc-style-value]')!.matches(rule[1]!.trim())).toBe(true);
});

test.each([
  ['its own row', '<div data-sc-style-row data-sc-style-layout>', true],
  ['a choice that lays itself out', '<div data-sc-choice-inline data-sc-style-layout>', false],
  ['a layout inside a choice', '<div data-sc-choice-inline><div data-sc-style-layout>', false],
])('a value is held to its share of the field in %s: %s', (_form, open, held) => {
  document.body.innerHTML = `<div data-sc-style-node>${open}<div data-sc-style-value></div></div></div>`;
  const css = nativeFieldLayoutCss('[data-sc-style-node]');
  const rule = Array.from(css.matchAll(/([^{}]+)\{([^{}]*)\}/g)).find((match) =>
    match[2]!.includes('flex:0 1 156px'),
  )!;
  expect(document.querySelector('[data-sc-style-value]')!.matches(rule[1]!.trim())).toBe(held);
});
