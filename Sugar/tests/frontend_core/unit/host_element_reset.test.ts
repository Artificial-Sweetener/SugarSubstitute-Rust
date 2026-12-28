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
import { readFileSync, readdirSync } from 'node:fs';
import path from 'node:path';

import { afterEach, expect, test } from '@jest/globals';

import {
  SUGARCUBES_ELEMENT_TAGS,
  excludeOwnedElementsFromHostReset,
} from '../../../frontend/comfyui/ui/core/ComfyHostElementReset.js';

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

/** Split a selector list at the commas between its members, not those inside parentheses. */
function selectorParts(selector: string): string[] {
  const parts = [''];
  let depth = 0;
  for (const character of selector) {
    if (character === ',' && depth === 0) parts.push('');
    else parts[parts.length - 1] += character;
    depth += Number(character === '(') - Number(character === ')');
  }
  return parts.map((part) => part.trim());
}

/**
 * Whether one narrowed selector part styles an element. The test DOM cannot evaluate a list of
 * complex selectors inside `:where(:not())`, so its members are matched one by one.
 */
function styles(part: string, element: Element): boolean {
  const [, tag, skipped] = /^([a-z0-9]*):where\(:not\((.*)\)\)$/.exec(part)!;
  return (
    (!tag || element.matches(tag)) &&
    !selectorParts(skipped!).some((member) => element.matches(member))
  );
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
  const elementPart = selectorParts(element!)[0]!;
  expect(styles(elementPart, make('div'))).toBe(true);
  expect(styles(elementPart, make('button', 'p-button'))).toBe(true);
  expect(styles(elementPart, make('fluent-button'))).toBe(false);
  expect(styles(elementPart, make('sc-workflow-tab'))).toBe(false);
  expect(styles(elementPart, make('div', 'flex sc-console__header'))).toBe(false);
  expect(styles(elementPart, make('span', 'sugarcubes-cube-face'))).toBe(false);
  expect(element).toMatch(/::after, :where\(.*\)::before$/);
});

test('leaves rules that reset no box and a host without a reset untouched, and runs once', () => {
  const rules =
    '*, ::before, ::after { box-sizing: border-box } button { padding: 0 } button, input { font: inherit } .menu button { font: inherit }';
  const plain = hostDocument(rules);
  expect(excludeOwnedElementsFromHostReset(plain)).toBe(0);
  expect(selectors(plain)).toEqual([
    '*, ::before, ::after',
    'button',
    'button, input',
    '.menu button',
  ]);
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
  const [, paint, heading, root] = selectors(host);
  const make = (tag: string, className = '') => {
    const node = host.createElement(tag);
    node.className = className;
    host.body.append(node);
    return node;
  };
  expect(styles(selectorParts(paint!)[0]!, make('button', 'p-button'))).toBe(true);
  expect(styles(selectorParts(paint!)[0]!, make('button', 'sc-console__tool'))).toBe(false);
  const scrollStep = make('button');
  scrollStep.setAttribute('data-sc-scroll-step', 'start');
  expect(styles(selectorParts(paint!)[0]!, scrollStep)).toBe(false);
  expect(styles(selectorParts(heading!)[1]!, make('h2', 'sc-dialog__title'))).toBe(false);
  expect(styles(selectorParts(heading!)[1]!, make('h2'))).toBe(true);
  expect(root).toBe('html, :host');
  expect(excludeOwnedElementsFromHostReset(host)).toBe(0);
});

test('leaves element rules outside the reset as the host styled them', () => {
  const host = hostDocument(`@media all { ${RESET} } button { cursor: pointer } h2 { margin: 0 }`);
  expect(excludeOwnedElementsFromHostReset(host)).toBe(1);
  expect(selectors(host).slice(1)).toEqual(['button', 'h2']);
});

/** Make elements that match a narrowed selector's first part, or not. */
function matching(host: Document, selector: string, made: readonly [string, string][]): boolean[] {
  const part = selectorParts(selector)[0]!;
  return made.map(([tag, className]) => {
    const node = host.body.appendChild(host.createElement(tag));
    node.className = className;
    return styles(part, node);
  });
}

test.each([
  ['with', RESET],
  ['without', ''],
])('narrows the border colour a stylesheet gives every element, %s a box reset', (_, reset) => {
  const host = hostDocument(
    `${reset} *, ::before, ::after { box-sizing: border-box; border-color: red } .p-3 { border-color: blue }`,
  );
  expect(excludeOwnedElementsFromHostReset(host)).toBe(reset ? 2 : 1);
  const [everything, bordered, utility] = Array.from(
    host.styleSheets[0]!.cssRules,
    (rule) => rule as CSSStyleRule,
  ).slice(reset ? 1 : 0);
  expect(everything!.selectorText).toBe('*, ::before, ::after');
  expect(everything!.style.cssText).toBe('box-sizing: border-box;');
  expect(bordered!.style.getPropertyValue('border-color')).toBe('red');
  expect(bordered!.selectorText).toMatch(/::before, :where\(.*\)::after$/);
  expect(utility!.style.getPropertyValue('border-color')).toBe('blue');
  expect(
    matching(host, bordered!.selectorText, [
      ['div', ''],
      ['fluent-checkbox', ''],
    ]),
  ).toEqual([true, false]);
  expect(excludeOwnedElementsFromHostReset(host)).toBe(0);
});

test("skips the plain controls and plain children SugarCubes builds, and no host's", () => {
  const host = hostDocument('* { border: 0 solid; margin: 0; padding: 0 }');
  excludeOwnedElementsFromHostReset(host);
  const [everything] = selectors(host);
  host.body.innerHTML = `
    <div class="flex sc-generation-batch"><input data-skip><i class="pi"><b></b></i></div>
    <div class="sugarcubes-cube-face__actions"><button data-skip></button></div>
    <div class="lg-node-widget">
      <button data-skip data-sc-button></button><button data-skip data-sc-boolean-segment></button>
      <input data-skip data-sc-boolean-checkbox><button data-skip data-sc-seed-menu></button>
      <button data-skip data-sc-seed-toggle></button><button data-skip data-sc-scroll-step></button>
      <button></button><input><div data-sc-style-row></div>
    </div>`;
  for (const element of host.body.querySelectorAll('*:not([class])'))
    expect([element.outerHTML, styles(everything!, element)]).toEqual([
      element.outerHTML,
      !element.hasAttribute('data-skip'),
    ]);
});

test('narrows the text a stylesheet gives every form control, without a box reset', () => {
  const host = hostDocument(
    'button, input, select, optgroup, textarea { font: inherit; color: inherit }',
  );
  expect(excludeOwnedElementsFromHostReset(host)).toBe(1);
  expect(
    matching(host, selectors(host)[0]!, [
      ['button', 'p-button'],
      ['button', 'sc-console__tool'],
    ]),
  ).toEqual([true, false]);
  expect(excludeOwnedElementsFromHostReset(host)).toBe(0);
});

/** The ways frontend sources register or make a custom element by its tag. */
const REGISTRATIONS = [
  /web-components\/[a-z-]+\/(sp-[a-z-]+)\.js/g,
  /customElements\s*\.(?:get|define)\(\s*'([^']+)'/g,
  /createElement\('([a-z]+-[a-z-]+)'\)/g,
  /^\s*\['(sc-[a-z-]+)', \w+\],$/gm,
];

test('knows every custom element the frontend registers', () => {
  const root = path.resolve('frontend');
  const registered = readdirSync(root, { recursive: true, encoding: 'utf8' })
    .filter((file) => file.endsWith('.ts'))
    .flatMap((file) => {
      const source = readFileSync(path.join(root, file), 'utf8');
      return REGISTRATIONS.flatMap((form) => [...source.matchAll(form)].map((match) => match[1]!));
    });
  expect(registered).toEqual(
    expect.arrayContaining(['fluent-button', 'sp-tab', 'sc-gimp-tabs', 'sc-photopro-tabs']),
  );
  const known = new Set<string>(SUGARCUBES_ELEMENT_TAGS);
  expect([...new Set(registered)].filter((tag) => !known.has(tag))).toEqual([]);
});
