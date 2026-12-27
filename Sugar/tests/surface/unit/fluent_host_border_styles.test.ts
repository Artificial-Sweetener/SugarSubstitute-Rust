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

import { fluentHostBorderCss } from '../../../frontend/comfyui/ui/surface/appearance/FluentHostBorderStyles.js';

const rules = Array.from(fluentHostBorderCss().matchAll(/([^{}]+)\{([^{}]*)\}/g), (match) => ({
  selector: match[1]!.trim(),
  declarations: match[2]!.trim(),
}));

/** The border colour the last matching rule gives a button of the given markup. */
function borderOf(markup: string): string {
  document.body.innerHTML = markup;
  const button = document.body.firstElementChild!;
  return rules.filter((rule) => button.matches(rule.selector)).at(-1)!.declarations;
}

test('a control that draws its own border outranks the restated Fluent colours', () => {
  expect(rules.length).toBeGreaterThan(0);
  for (const { selector } of rules) expect(selector).toMatch(/^:where\(.*\)$/);
});

test.each([
  ['<fluent-button></fluent-button>', 'var(--colorNeutralStroke1)'],
  ['<fluent-button appearance="subtle"></fluent-button>', 'transparent'],
  ['<fluent-button appearance="primary"></fluent-button>', 'transparent'],
  ['<fluent-button disabled></fluent-button>', 'var(--colorNeutralStrokeDisabled)'],
  ['<fluent-button appearance="subtle" disabled></fluent-button>', 'transparent'],
])('%s keeps the border Fluent draws', (markup, color) => {
  expect(borderOf(markup)).toBe(`border-color:${color};`);
});
