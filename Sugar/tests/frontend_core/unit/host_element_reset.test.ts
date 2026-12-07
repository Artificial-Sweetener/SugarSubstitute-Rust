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
/** Prove a host's universal box reset skips SugarCubes' elements and nothing else. */
import { afterEach, expect, test } from '@jest/globals';

import { excludeOwnedElementsFromHostReset } from '../../../frontend/comfyui/ui/core/ComfyHostElementReset.js';

/** Give the test document a host stylesheet holding the given rules, alone. */
function hostDocument(css: string): Document {
  document.head.replaceChildren();
  document.body.replaceChildren();
  const style = document.createElement('style');
  style.textContent = css;
  document.head.append(style);
  return document;
}

afterEach(() => {
  document.head.replaceChildren();
  document.body.replaceChildren();
});

/** Read every style rule's selector, including those nested in grouping rules. */
function selectors(document: Document): string[] {
  const read = (rules: CSSRuleList): string[] =>
    Array.from(rules).flatMap((rule) =>
      'selectorText' in rule
        ? [(rule as CSSStyleRule).selectorText]
        : 'cssRules' in rule
          ? read((rule as CSSGroupingRule).cssRules)
          : [],
    );
  return Array.from(document.styleSheets).flatMap((sheet) => read(sheet.cssRules));
}

const RESET =
  '*, ::after, ::before { box-sizing: border-box; border: 0 solid; margin: 0; padding: 0 }';

test('narrows a nested universal box reset to skip SugarCubes elements and keep every other one', () => {
  const host = hostDocument(`@media all { ${RESET} }`);
  expect(excludeOwnedElementsFromHostReset(host)).toBe(1);
  const [element] = selectors(host);
  const make = (tag: string, className = '') => {
    const node = host.createElement(tag);
    node.className = className;
    host.body.append(node);
    return node;
  };
  const elementPart = element!.split(/,(?![^(]*\))/)[0]!.trim();
  expect(make('div').matches(elementPart)).toBe(true);
  expect(make('button', 'p-button').matches(elementPart)).toBe(true);
  expect(make('fluent-button').matches(elementPart)).toBe(false);
  expect(make('sc-workflow-tab').matches(elementPart)).toBe(false);
  expect(make('div', 'flex sc-console__header').matches(elementPart)).toBe(false);
  expect(make('span', 'sugarcubes-cube-face').matches(elementPart)).toBe(false);
  expect(element).toMatch(/::after, :where\(.*\)::before$/);
});

test('leaves rules that reset no box and a host without a reset untouched, and runs once', () => {
  const rules =
    '*, ::before, ::after { box-sizing: border-box; border-color: red } button { padding: 0 }';
  const plain = hostDocument(rules);
  expect(excludeOwnedElementsFromHostReset(plain)).toBe(0);
  expect(selectors(plain)).toEqual(['*, ::before, ::after', 'button']);
  const reset = hostDocument(RESET);
  expect(excludeOwnedElementsFromHostReset(reset)).toBe(1);
  const narrowed = selectors(reset);
  expect(excludeOwnedElementsFromHostReset(reset)).toBe(0);
  expect(selectors(reset)).toEqual(narrowed);
});

test('narrows the element defaults the reset sets beside it', () => {
  const host = hostDocument(
    `${RESET} button, input { color: inherit; background-color: transparent } h1, h2 { font-size: inherit } html, :host { line-height: 1.5 }`,
  );
  expect(excludeOwnedElementsFromHostReset(host)).toBe(3);
  const [, text, paint, heading, root] = selectors(host);
  const make = (tag: string, className = '') => {
    const node = host.createElement(tag);
    node.className = className;
    host.body.append(node);
    return node;
  };
  const parts = (selector: string) => selector.split(/,(?![^(]*\))/).map((part) => part.trim());
  // Every control, SugarCubes' too, still takes its surroundings' text.
  expect(text).toBe('button, input');
  expect(make('button', 'p-button').matches(parts(paint!)[0]!)).toBe(true);
  expect(make('button', 'sc-console__tool').matches(parts(paint!)[0]!)).toBe(false);
  const scrollStep = make('button');
  scrollStep.setAttribute('data-sc-scroll-step', 'start');
  expect(scrollStep.matches(parts(paint!)[0]!)).toBe(false);
  expect(make('h2', 'sc-dialog__title').matches(parts(heading!)[1]!)).toBe(false);
  expect(make('h2').matches(parts(heading!)[1]!)).toBe(true);
  expect(root).toBe('html, :host');
  expect(excludeOwnedElementsFromHostReset(host)).toBe(0);
});

test('leaves element rules outside the reset as the host styled them', () => {
  const host = hostDocument(`@media all { ${RESET} } button { cursor: pointer } h2 { margin: 0 }`);
  expect(excludeOwnedElementsFromHostReset(host)).toBe(1);
  expect(selectors(host).slice(1)).toEqual(['button', 'h2']);
});
