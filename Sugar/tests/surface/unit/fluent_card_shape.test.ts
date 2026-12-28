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
/** Prove native state overlays share the theme's card shape without clipping custom content. */
import { afterEach, expect, test } from '@jest/globals';
import { fluentAppearanceCss } from '../../../frontend/comfyui/ui/surface/appearance/FluentAppearanceStyles.js';
import { ensureCubeSurfaceStyles } from '../../../frontend/comfyui/ui/surface/CubeSurfaceStyles.js';
import { ensureOwnedControlAppearanceStyles } from '../../../frontend/comfyui/ui/surface/appearance/OwnedControlAppearanceStyles.js';

test('owns Fluent control foregrounds while image-backed picker inputs keep their separate contrast owner', () => {
  ensureOwnedControlAppearanceStyles(document);
  const style = document.getElementById('sugarcubes-owned-control-appearance');
  if (!(style instanceof HTMLStyleElement)) throw new Error('Missing control appearance');
  const root = document.createElement('section');
  root.setAttribute('data-sc-style-node', '');
  const input = document.createElement('input');
  const combo = document.createElement('button');
  combo.setAttribute('role', 'combobox');
  const imageField = document.createElement('div');
  imageField.className = 'sc-model-field';
  const imageInput = document.createElement('input');
  imageField.append(imageInput);
  root.append(input, combo, imageField);
  document.body.append(root);
  const rule = Array.from(style.sheet?.cssRules ?? []).find(
    (entry) =>
      entry instanceof CSSStyleRule && entry.selectorText.includes(':not(.sc-model-field input)'),
  );
  if (!(rule instanceof CSSStyleRule)) throw new Error('Missing owned foreground rule');
  expect(rule.style.color).toBe('var(--sc-text,var(--fg-color,#eee))');
  expect(input.matches(rule.selectorText)).toBe(true);
  expect(combo.matches(rule.selectorText)).toBe(true);
  expect(imageInput.matches(rule.selectorText)).toBe(false);
});

afterEach(() => {
  document.head.replaceChildren();
  document.body.replaceChildren();
});

test.each([false, true])(
  'owns native card corners in masonry=%s across bypass, mute and collapse',
  (masonry) => {
    const style = document.createElement('style');
    // Resolve the radius token because JSDOM cannot compute inherited CSS variables.
    style.textContent = fluentAppearanceCss(true).replaceAll('var(--sc-node-card-radius)', '4px');
    document.head.append(style);
    const surface = document.createElement('div');
    if (masonry) surface.className = 'sugarcubes-workflow-masonry';
    const card = document.createElement('div');
    card.dataset.scStyleNode = '';
    const wrapper = document.createElement('div');
    wrapper.dataset.testid = 'node-inner-wrapper';
    const header = document.createElement('div');
    header.dataset.testid = 'node-header-test';
    wrapper.append(header);
    card.append(wrapper);
    surface.append(card);
    document.body.append(surface);
    for (const state of ['active', 'bypassed', 'muted']) {
      wrapper.className = `native-state-${state}`;
      expect(getComputedStyle(wrapper).borderRadius).toBe('4px');
      card.dataset.cubeFaceBody = 'header-only';
      expect(getComputedStyle(header).borderRadius).toBe('4px');
      delete card.dataset.cubeFaceBody;
      header.dataset.scTitlebarCollapsed = 'true';
      expect(getComputedStyle(header).borderRadius).toBe('4px');
      delete header.dataset.scTitlebarCollapsed;
    }
    // JSDOM cannot paint pseudo-elements; inspect their parsed rule and verify painting in the browser.
    const overlayRule = Array.from(style.sheet?.cssRules ?? []).find(
      (rule) =>
        rule instanceof CSSStyleRule &&
        rule.selectorText.startsWith(
          '[data-sc-style-node] > [data-testid="node-inner-wrapper"]::before,',
        ),
    );
    if (!(overlayRule instanceof CSSStyleRule)) throw new Error('Missing state-overlay rule');
    expect(overlayRule.style.getPropertyValue('border-radius')).toBe('inherit');
    expect(getComputedStyle(wrapper).overflow).not.toBe('hidden');
  },
);

test.each([
  ['selected', 'border-node-component-outline', 'border-foreground', 'rgb(1, 2, 3)'],
  ['running', 'border-node-stroke-executing', 'border-primary', '#0b8ce9'],
])('a %s card is outlined in the same colour whichever class Comfy marks it with', (...row) => {
  const [, before, after, colour] = row;
  const style = document.createElement('style');
  // JSDOM cannot compute inherited variables, so the accent is resolved here.
  style.textContent = `.border-foreground { border:3px solid white; } .border-primary { border:3px solid red; }
    .${before} { border:3px solid ${colour}; }
    ${fluentAppearanceCss(true).replaceAll('var(--node-component-outline)', 'rgb(1, 2, 3)')}`;
  document.head.append(style);
  const card = document.createElement('div');
  card.dataset.scStyleNode = '';
  document.body.append(card);
  const painted = [before, after].map((name) => {
    const overlay = document.createElement('div');
    overlay.dataset.testid = 'node-state-outline-overlay';
    overlay.className = name;
    card.append(overlay);
    return getComputedStyle(overlay).borderTopColor;
  });
  expect(painted[1]).toBe(painted[0]);
});

test('a Cube’s header keeps the inset the appearance gives every card, and its own on a plain card', () => {
  ensureCubeSurfaceStyles(document);
  const sheet = document.getElementById('sugarcubes-cube-surface-styles');
  if (!(sheet instanceof HTMLStyleElement)) throw new Error('Missing Cube styles');
  const card = document.createElement('div');
  card.className = 'lg-node';
  card.dataset.sugarcubeNode = 'true';
  const header = document.createElement('div');
  header.dataset.testid = 'node-header-1';
  card.append(header);
  document.body.append(card);
  // JSDOM drops the rule's own condition, that the header holds a Cube's, so it is taken as met.
  const insets = Array.from(sheet.sheet?.cssRules ?? []).filter(
    (rule): rule is CSSStyleRule =>
      rule instanceof CSSStyleRule &&
      rule.selectorText.endsWith(':has(> .sugarcubes-cube-face__header)') &&
      Boolean(rule.style.padding),
  );
  const setsInset = (): boolean =>
    insets.some((rule) => header.matches(rule.selectorText.replace(/:has\(.*\)$/, '')));
  expect(setsInset()).toBe(true);
  card.dataset.scStyleNode = '';
  expect(setsInset()).toBe(false);
});
