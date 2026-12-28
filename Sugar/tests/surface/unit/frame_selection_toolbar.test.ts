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
/** The frame draws the toolbar over a selected node the same on every ComfyUI. */
import { afterEach, beforeEach, expect, test } from '@jest/globals';
import { graphToolbarCss } from '../../../frontend/comfyui/ui/surface/frame/GraphToolbarStyles.js';

beforeEach(() => {
  document.head.innerHTML = `<style>.floating-panel { border:0 solid red; border-radius:12px;
    box-shadow:0 2px 16px 0 black; }</style><style>${graphToolbarCss}</style>`;
  document.body.innerHTML =
    '<div data-testid="selection-toolbox" class="selection-toolbox floating-panel"></div>';
});

afterEach(() => {
  document.documentElement.removeAttribute('data-sc-substitute-frame');
  document.head.replaceChildren();
  document.body.replaceChildren();
});

/** The outline, corner and shadow the toolbar is painted with. */
function look(): readonly string[] {
  const toolbar = document.querySelector('.selection-toolbox')!;
  const style = getComputedStyle(toolbar);
  // JSDOM leaves a border with a variable out of computed styles; read the last rule that sets one.
  const borders = [...document.styleSheets]
    .flatMap((sheet) => [...sheet.cssRules])
    .filter((rule): rule is CSSStyleRule => rule instanceof CSSStyleRule)
    .filter((rule) => toolbar.matches(rule.selectorText) && rule.style.border !== '')
    .map((rule) => rule.style.border);
  return [borders.at(-1)!, style.borderRadius, style.boxShadow];
}

test('a floating selection toolbar has the outline and corner of the other graph toolbars', () => {
  document.documentElement.toggleAttribute('data-sc-substitute-frame', true);
  expect(look()).toEqual(['1px solid var(--interface-stroke,#454545)', '8px', 'none']);
});

test('outside the frame the selection toolbar is ComfyUI’s own', () => {
  expect(look()).toEqual(['0 solid red', '12px', '0 2px 16px 0 black']);
});
