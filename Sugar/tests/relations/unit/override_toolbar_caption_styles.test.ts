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
/** Prove the override toolbar sizes a theme's own caption and value as it sizes a host caption. */
import { expect, test } from '@jest/globals';

import { ensureRelationStyles } from '../../../frontend/comfyui/ui/relations/presentation/RelationStyles.js';

/** The selector of the relation rule whose declarations contain the given text. */
function ruleSelector(declaration: string): string {
  ensureRelationStyles(document);
  const css = document.getElementById('sc-relation-styles')!.textContent!;
  const rule = css
    .split('\n')
    .find((line) => line.includes('data-sc-field-caption') && line.includes(declaration));
  return rule!.slice(0, rule!.indexOf('{')).trim();
}

/** A toolbar field whose layout is the control itself or a wrapper inside it. */
function toolbarField(presentation: string, rowIsLayout: boolean): HTMLElement {
  const field =
    '<label data-sc-field-caption>Sampler</label><div data-sc-style-value data-value><button role="combobox"></button></div>';
  const control = rowIsLayout
    ? `<div class="sc-override-control" data-sc-style-layout>${field}</div>`
    : `<div class="sc-override-control"><div data-sc-style-layout>${field}</div></div>`;
  document.body.innerHTML = `<div class="sc-overrides-toolbar" data-presentation="${presentation}"><div class="sc-overrides-fields">${control}</div></div>`;
  return document.querySelector<HTMLElement>('[data-value]')!;
}

test.each([
  ['the control lays the field out', true],
  ['a wrapper inside the control lays the field out', false],
])('the docked toolbar gives the value its override width when %s', (_form, rowIsLayout) => {
  const value = toolbarField('docked', rowIsLayout);
  expect(value.matches(ruleSelector('width:var(--sc-override-width)'))).toBe(true);
  const caption = value.previousElementSibling!;
  expect(caption.matches(ruleSelector('padding:0 4px'))).toBe(true);
});

test('the plugin card keeps its own caption layout', () => {
  const value = toolbarField('plugin', true);
  expect(value.matches(ruleSelector('width:var(--sc-override-width)'))).toBe(false);
});
