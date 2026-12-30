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
/** Prove a themed card's header and footer look the same on every form of host markup. */
import { afterEach, expect, test } from '@jest/globals';
import { photoProCardCss } from '../../../frontend/comfyui/ui/surface/appearance/PhotoProCardStyles.js';
import { nativeAppearanceCss } from '../../../frontend/comfyui/ui/surface/appearance/NativeAppearanceStyles.js';

afterEach(() => document.body.replaceChildren());

const palette = Object.fromEntries(
  [
    'tokens',
    'radius',
    'canvas',
    'cardFill',
    'cardStroke',
    'rowStroke',
    'controlStroke',
    'controlBottomStroke',
  ].map((name) => [name, '']),
) as unknown as Parameters<typeof nativeAppearanceCss>[0];

const rules = Array.from(
  nativeAppearanceCss(palette, true)
    .replace(/\/\*[\s\S]*?\*\//g, '')
    .matchAll(/([^{}]+)\{([^{}]*)\}/g),
  (match) => ({ selector: match[1]!.trim(), declarations: match[2]!.replace(/\s+/g, ' ').trim() }),
);

/** Whether a rule that makes the given declaration applies to the element. */
function styled(element: Element, declaration: string): boolean {
  return rules.some(
    ({ selector, declarations }) => declarations.includes(declaration) && element.matches(selector),
  );
}

/** A card whose host wraps its collapse control, or stands it beside the title. */
function card(control: 'wrapped' | 'bare' | 'none', collapsible: boolean): HTMLElement {
  const button = `<button data-testid="node-collapse-button"${collapsible ? '' : ' hidden'}><i></i></button>`;
  const place = { wrapped: `<div class="control-place">${button}</div>`, bare: button, none: '' }[
    control
  ];
  document.body.innerHTML = `
    <div class="lg-node" data-sc-style-node>
      <div class="lg-node-header" data-testid="node-header-1" ${collapsible ? 'data-sc-titlebar-controls' : ''}>
        <div><div class="title-parts">${place}<div data-testid="node-title">Prompt</div></div></div>
      </div>
      <div data-testid="node-inner-wrapper"></div>
      <button data-testid="advanced-inputs-button">Show advanced inputs</button>
    </div>`;
  return document.querySelector<HTMLElement>('.lg-node')!;
}

test('the title, its chevron and the footer button carry their own colours on every host', () => {
  const root = card('bare', true);
  expect(styled(root.querySelector('.lg-node-header')!, 'color:var(--sc-text-secondary)')).toBe(
    true,
  );
  // The arrow itself, not only its button: PhotoPro gives every button the text color.
  expect(
    styled(
      root.querySelector('[data-testid="node-collapse-button"] > i')!,
      'color:var(--node-component-header-icon,var(--muted-foreground))',
    ),
  ).toBe(true);
  expect(
    styled(
      root.querySelector('[data-testid="advanced-inputs-button"]')!,
      'color:var(--sc-text-secondary)',
    ),
  ).toBe(true);
});

test.each(['wrapped', 'bare', 'none'] as const)(
  'a card with nothing to collapse starts its title at one inset with a %s control',
  (control) => {
    const root = card(control, false);
    expect(styled(root.querySelector('.title-parts')!, 'padding-left:8px')).toBe(true);
    const wrapper = root.querySelector('.control-place');
    if (wrapper) expect(styled(wrapper, 'display:contents')).toBe(true);
  },
);

test('a card that collapses starts its title at the header edge', () => {
  const root = card('wrapped', true);
  expect(styled(root.querySelector('.title-parts')!, 'padding-left:8px')).toBe(false);
  expect(styled(root.querySelector('.control-place')!, 'display:contents')).toBe(true);
});

test('a workspace card keeps no space around its fields that a host sets on the element', () => {
  document.body.innerHTML = `
    <section class="sugarcubes-cube-face__node-card"><div class="lg-node" data-sc-style-node>
      <div data-testid="node-body-1" style="row-gap:4px"><div data-sc-style-fields></div></div>
    </div></section>`;
  const body = document.querySelector('[data-testid="node-body-1"]')!;
  expect(styled(body, 'padding:0 !important; gap:0 !important;')).toBe(true);
});

test('PhotoPro places its footer button alike in a row of its own and as that row', () => {
  document.documentElement.dataset.scVisualStyle = 'photopro';
  document.body.innerHTML = `
    <section class="sugarcubes-cube-face__node-card"><div class="lg-node" data-sc-style-node>
      <div data-testid="node-inner-wrapper"></div>
      <button data-testid="advanced-inputs-button">Show advanced inputs</button>
    </div></section>`;
  const button = document.querySelector('[data-testid="advanced-inputs-button"]')!;
  const placed = [...photoProCardCss().matchAll(/([^{}]+)\{([^{}]*)\}/g)].filter(
    ([, selector, declarations]) =>
      declarations!.includes('margin-top:calc(4px - var(--sc-node-card-radius)) !important') &&
      button.matches(selector!.replace(/\/\*[\s\S]*?\*\//g, '').trim()),
  );
  expect(placed).toHaveLength(1);
  delete document.documentElement.dataset.scVisualStyle;
});
