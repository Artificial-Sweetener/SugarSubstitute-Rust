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
/** Prove the plugin card caps a value beside an outside caption and leaves inline-label frames alone. */
import { expect, test } from '@jest/globals';

import { globalOverrideCardCss } from '../../../frontend/comfyui/ui/relations/presentation/GlobalOverrideCardStyles.js';

/** The selector of the rule that caps a field's value beside its caption. */
function valueCapSelector(): string {
  const rule = globalOverrideCardCss.split('\n').find((line) => line.includes('max-width:65%'));
  return rule!.slice(0, rule!.indexOf('{')).trim();
}

/** A plugin override card holding one control with the given field markup. */
function control(field: string): HTMLElement {
  document.body.innerHTML = `<div class="sc-overrides-toolbar" data-presentation="plugin"><div class="sc-override-control">${field}</div></div>`;
  return document.querySelector<HTMLElement>('[data-value]')!;
}

test('caps the value of a field whose caption sits beside its frame', () => {
  const value = control(
    '<div data-sc-style-layout><label data-testid="widget-layout-field-label">seed</label><div data-sc-style-value data-value><input></div></div>',
  );
  expect(value.matches(valueCapSelector())).toBe(true);
});

test('leaves the value inside a frame that holds its own inline caption at the frame width', () => {
  const value = control(
    '<div data-sc-style-layout><div data-sc-style-value data-sc-style-inline-frame data-value><label data-testid="widget-layout-field-label" data-part="widget-label">seed</label><div><input></div></div></div>',
  );
  expect(value.matches(valueCapSelector())).toBe(false);
});
