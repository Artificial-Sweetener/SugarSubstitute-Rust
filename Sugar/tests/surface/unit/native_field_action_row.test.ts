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
/** Prove a field with a command beside its value fills its row on every form of host markup. */
import { afterEach, expect, test } from '@jest/globals';

import { gimpComboCss } from '../../../frontend/comfyui/ui/surface/appearance/GimpComboStyles.js';
import { ensureOwnedControlAppearanceStyles } from '../../../frontend/comfyui/ui/surface/appearance/OwnedControlAppearanceStyles.js';
import { nativeInlineFieldCss } from '../../../frontend/comfyui/ui/surface/appearance/NativeInlineFieldStyles.js';

afterEach(() => {
  document.head.replaceChildren();
  document.body.replaceChildren();
  delete document.documentElement.dataset.scVisualStyle;
});

/** Whether a rule of the given stylesheet that makes the declaration applies to the element. */
function styled(css: string, element: Element, declaration: string): boolean {
  return Array.from(
    css.replace(/\/\*[\s\S]*?\*\//g, '').matchAll(/([^{}]+)\{([^{}]*)\}/g),
    (match) => ({ selector: match[1]!.trim(), declarations: match[2]!.replace(/\s+/g, ' ') }),
  ).some(
    ({ selector, declarations }) =>
      !selector.startsWith('@') && declarations.includes(declaration) && element.matches(selector),
  );
}

/** Read the stylesheet of SugarCubes' own controls. */
function ownedCss(): string {
  ensureOwnedControlAppearanceStyles(document);
  return document.getElementById('sugarcubes-owned-control-appearance')!.textContent;
}

const ACTION =
  '<div data-sc-field-action data-sc-style-edit-frame><input><fluent-button data-sc-button></fluent-button></div>';

/** Mount a file field whose layout stands inside its row, or whose row is its own layout. */
function mount(form: 'inside' | 'itself'): HTMLElement {
  const field =
    form === 'inside'
      ? `<div data-sc-style-row><div data-sc-style-layout><div data-sc-style-caption>File</div><div data-sc-style-value><div>${ACTION}</div></div></div></div>`
      : `<div data-sc-style-row data-sc-style-layout data-sc-field-captioned><label data-sc-field-caption data-sc-style-caption>File</label><div data-sc-style-value><div data-sc-style-inline-frame><label data-sc-style-inline-label>File</label>${ACTION}</div></div></div>`;
  document.body.innerHTML = `<section class="sugarcubes-cube-face__node-card"><div class="lg-node" data-sc-style-node><div data-sc-style-fields>${field}</div></div></section>`;
  return document.querySelector<HTMLElement>('[data-sc-style-row]')!;
}

test.each(['inside', 'itself'] as const)(
  'a value with a command fills its row when the layout is %s the row',
  (form) => {
    const css = ownedCss();
    const row = mount(form);
    const value = row.querySelector('[data-sc-style-value]')!;
    expect(styled(css, value, 'flex:1 1 auto; width:100%; max-width:none; margin:0;')).toBe(true);
    expect(styled(css, row.querySelector('[data-sc-style-caption]')!, 'display:none')).toBe(true);
    // A host may lay the input over a hidden copy of its text; it stands beside the command here.
    expect(styled(css, row.querySelector('input')!, 'position:static; flex:1 1 0;')).toBe(true);
    expect(styled(css, row.querySelector('fluent-button')!, 'min-width:96px')).toBe(true);
  },
);

test('a field that keeps its label inside its frame gives the whole frame to the command', () => {
  const css = ownedCss();
  const row = mount('itself');
  const frame = row.querySelector('[data-sc-style-inline-frame]')!;
  expect(styled(css, row.querySelector('[data-sc-style-inline-label]')!, 'display:none')).toBe(
    true,
  );
  expect(styled(css, frame, 'padding-block:0')).toBe(true);
  expect(
    styled(css, row.querySelector('[data-sc-field-action]')!, 'flex:1 1 auto; margin:0;'),
  ).toBe(true);
});

test('text in a captioned field lies as it does in a field beside a host caption', () => {
  const css = nativeInlineFieldCss();
  const row = mount('itself');
  // A host may lay the input over a hidden copy of its text in a frame of its own height.
  expect(
    styled(
      css,
      row.querySelector('input')!,
      'position:static; text-align:start; padding-inline:16px;',
    ),
  ).toBe(true);
  expect(css).toMatch(
    /\[data-sc-style-edit-frame\]:has\(> input\)\) \{ position:relative; height:auto; \}/,
  );
});

/** Mount a choice whose host steps through its values and shows no arrow itself. */
function mountChoice(): Element {
  document.documentElement.dataset.scVisualStyle = 'gimp';
  document.body.innerHTML =
    '<div data-sc-style-row data-sc-style-layout data-sc-field-captioned><div data-sc-style-value><div data-sc-style-combo-layout data-sc-style-inline-frame><div data-sc-style-combo-frame><button class="previous"></button><button role="combobox"><span>euler</span></button></div></div></div></div>';
  return document.querySelector('[role="combobox"]')!;
}

test('a choice keeps its text and arrow in place in every visual style', () => {
  const choice = mountChoice();
  const css = nativeInlineFieldCss();
  expect(styled(css, choice, 'gap:0;')).toBe(true);
  expect(styled(css, choice.querySelector('span')!, 'padding-inline:8px 4px;')).toBe(true);
  // The drawn arrow takes 24px; GIMP's own takes the 20px its choices leave for it.
  expect(css).toContain('flex:0 0 12px; width:12px; height:16px; margin:0 6px;');
  expect(gimpComboCss()).toMatch(
    /\[data-sc-field-captioned\] \[data-sc-style-combo-frame\] > \[role="combobox"\][^{]*::after \{\s*flex:none; margin:0 7px; background:none; mask:none; box-sizing:border-box; width:6px;/,
  );
});
