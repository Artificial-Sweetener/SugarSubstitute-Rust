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
/** Prove inline placement preserves native input identity and reverses every owned change. */
import { afterEach, expect, jest, test } from '@jest/globals';
import { NativeInlineComboSearch } from '../../../frontend/comfyui/ui/surface/appearance/NativeInlineComboSearch.js';
import { fluentAppearanceCss } from '../../../frontend/comfyui/ui/surface/appearance/FluentAppearanceStyles.js';

afterEach(() => {
  document.body.replaceChildren();
  jest.restoreAllMocks();
});

test('places the existing native search over the original field without replacing native listeners', () => {
  jest.spyOn(window, 'requestAnimationFrame').mockReturnValue(1);
  const trigger = document.createElement('button');
  trigger.dataset.testid = 'widget-select-default-trigger';
  trigger.setAttribute('aria-label', 'ESRGAN Model');
  const popup = document.createElement('div');
  const shell = document.createElement('div');
  const input = document.createElement('input');
  input.dataset.testid = 'widget-select-default-search-input';
  input.setAttribute('aria-label', 'Search');
  const nativeInput = jest.fn();
  input.addEventListener('input', nativeInput);
  shell.append(input);
  popup.append(shell);
  document.body.append(trigger, popup);
  const field = document.createElement('div');
  field.setAttribute('data-capture-wheel', 'true');
  trigger.replaceWith(field);
  field.append(trigger);
  const value = document.createElement('span');
  value.style.cssText =
    'font-family:Inter; font-style:italic; font-weight:500; font-size:14px; line-height:18px; padding-left:8px; letter-spacing:1px';
  trigger.append(value);
  jest.spyOn(value, 'getBoundingClientRect').mockReturnValue(rectangle(101, 88, 160, 17));
  jest.spyOn(field, 'getBoundingClientRect').mockReturnValue(rectangle(100, 80, 200, 33));
  Object.defineProperty(field, 'offsetHeight', { value: 33 });
  jest.spyOn(trigger, 'getBoundingClientRect').mockReturnValue(rectangle(100, 88, 180, 17));
  jest.spyOn(popup, 'getBoundingClientRect').mockReturnValue(rectangle(100, 120, 180, 200));
  Object.defineProperty(trigger, 'offsetHeight', { value: 33 });
  const presentation = new NativeInlineComboSearch(document);
  input.focus();
  presentation.present(trigger, popup);
  expect(document.activeElement).toBe(input);
  expect(input.getAttribute('aria-label')).toBe('ESRGAN Model');
  expect(shell.style.getPropertyValue('--sc-search-top')).toBe('-40px');
  expect(shell.style.getPropertyValue('--sc-search-width')).toBe('180px');
  expect(shell.style.getPropertyValue('--sc-search-height')).toBe('33px');
  expect(shell.style.getPropertyValue('--sc-search-inset')).toBe('9px');
  expect(shell.style.getPropertyValue('--sc-search-family')).toBe('Inter');
  expect(shell.style.getPropertyValue('--sc-search-size')).toBe('14px');
  expect(shell.style.getPropertyValue('--sc-search-leading')).toBe('18px');
  expect(shell.style.getPropertyValue('--sc-search-spacing')).toBe('1px');
  expect(input.style.length).toBe(0);
  expect(shell.querySelector<HTMLElement>('[data-sc-inline-search-ghost]')!.style.length).toBe(0);
  input.value = '<literal search>';
  input.dispatchEvent(new Event('input'));
  expect(nativeInput).toHaveBeenCalledTimes(1);
  expect(input.value).toBe('<literal search>');
  presentation.clear();
  expect(input.getAttribute('aria-label')).toBe('Search');
  expect(input.hasAttribute('data-sc-inline-search')).toBe(false);
  expect(shell.hasAttribute('data-sc-inline-search-shell')).toBe(false);
  expect(shell.style.length).toBe(0);
  expect(document.activeElement).toBe(input);
});

/** Supply geometry at the browser boundary omitted by JSDOM. */
function rectangle(x: number, y: number, width: number, height: number): DOMRect {
  return {
    x,
    y,
    width,
    height,
    left: x,
    top: y,
    right: x + width,
    bottom: y + height,
    toJSON: () => null,
  };
}

test('leaves custom comboboxes unchanged and releases detached native inputs', () => {
  jest.spyOn(window, 'requestAnimationFrame').mockReturnValue(1);
  const trigger = document.createElement('button');
  const popup = document.createElement('div');
  const input = document.createElement('input');
  input.dataset.testid = 'widget-select-default-search-input';
  popup.append(input);
  document.body.append(trigger, popup);
  const presentation = new NativeInlineComboSearch(document);
  presentation.present(trigger, popup);
  expect(input.hasAttribute('data-sc-inline-search')).toBe(false);
  trigger.dataset.testid = 'widget-select-default-trigger';
  presentation.present(trigger, popup);
  popup.remove();
  presentation.reconcile();
  expect(input.hasAttribute('data-sc-inline-search')).toBe(false);
  presentation.clear();
});

test('leaves a native popup without its search input untouched and presents the next one that has it', () => {
  jest.spyOn(window, 'requestAnimationFrame').mockReturnValue(1);
  const trigger = document.createElement('button');
  trigger.dataset.testid = 'widget-select-default-trigger';
  trigger.setAttribute('aria-label', 'Sampler');
  const popup = document.createElement('div');
  const unlabelled = document.createElement('input');
  popup.append(unlabelled);
  document.body.append(trigger, popup);
  const before = popup.outerHTML;
  const presentation = new NativeInlineComboSearch(document);
  expect(() => presentation.present(trigger, popup)).not.toThrow();
  expect(popup.outerHTML).toBe(before);
  expect(trigger.getAttribute('aria-label')).toBe('Sampler');
  expect(
    document.querySelector('[data-sc-inline-search], [data-sc-inline-search-shell]'),
  ).toBeNull();
  const next = document.createElement('div');
  const shell = document.createElement('div');
  const input = document.createElement('input');
  input.dataset.testid = 'widget-select-default-search-input';
  shell.append(input);
  next.append(shell);
  document.body.append(next);
  presentation.present(trigger, next);
  expect(input.hasAttribute('data-sc-inline-search')).toBe(true);
  presentation.clear();
  expect(input.hasAttribute('data-sc-inline-search')).toBe(false);
});

test('keeps every chin\u2019s rounding at the single card boundary in both palettes', () => {
  for (const dark of [true, false]) {
    const css = fluentAppearanceCss(dark);
    // A card with a chin curves its divider: the body's lower corners round into the chin, which
    // fills the corners outside the curve and rounds the card's own lower corners.
    expect(css).toMatch(
      /\[data-sc-style-node\]\[data-sc-style-chin\] > \[data-testid="node-inner-wrapper"\][^{]*\{\s*border-bottom:1px solid var\(--sc-row-stroke\);\s*border-bottom-left-radius:var\(--sc-node-card-radius\); border-bottom-right-radius:var\(--sc-node-card-radius\);/,
    );
    expect(css).toMatch(
      /\[data-testid="node-inner-wrapper"\] \+ \* > button[^{]*\{[^}]*border-radius:0 0 var\(--sc-node-card-radius\) var\(--sc-node-card-radius\);/,
    );
    expect(css).toMatch(/\[data-testid="node-inner-wrapper"\] \+ \* > button[^{]*\{[^}]*mask:/);
    expect(css).toContain('[data-sc-inline-search-shell] > :not(input) { display:none; }');
  }
});
