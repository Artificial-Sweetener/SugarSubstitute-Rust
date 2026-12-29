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
/**
 * Keep every relational question on the element it styles.
 *
 * A rule that asks an element what it holds (`card:has(row) header`) makes Chromium test the whole
 * inside of that element again after every change within it. ComfyUI's own rules join in, so one new
 * element in a card restyled the card's every part, and adding a Cube blocked the page for seconds.
 * An element may be asked about itself or its neighbours (`header:has(~ body)`); a fact about its
 * surroundings is an attribute set by the code that knows it.
 *
 * The same holds for what follows an element (`[data-testid=label] ~ value`). Chromium keeps such a
 * rule by the attribute's name alone. ComfyUI puts that attribute on dialogs beside the application,
 * so one element added to the page there restyled every element of the page. A rule reaches a later
 * neighbour from a class or from an attribute of our own.
 */
import { readdirSync } from 'node:fs';
import path from 'node:path';
import { pathToFileURL } from 'node:url';
import { beforeAll, expect, test } from '@jest/globals';

/** Arguments for style providers taking more than one, by export name. */
const ARGUMENTS: Readonly<Record<string, readonly unknown[]>> = {
  accentThemeCss: ['#336699', true],
  comfyMenuThemeCss: ['fluent', true],
};
/** Fragments the appearance sheets above are composed from, read as part of those sheets. */
const COMPOSED = new Set(['nativeAppearanceCss', 'fieldUnderlineCss', 'fieldOwnUnderlineCss']);

/** Every authored stylesheet, read once: a provider installs its sheet once per process. */
let sheets: Map<string, string>;
beforeAll(async () => {
  sheets = await stylesheets();
});

/** Split a selector at top-level separators, leaving brackets and functions whole. */
function split(text: string, separators: string): string[] {
  const parts: string[] = [];
  let depth = 0;
  let part = '';
  for (const character of text) {
    if ('(['.includes(character)) depth++;
    else if (')]'.includes(character)) depth--;
    if (depth === 0 && separators.includes(character)) {
      parts.push(part);
      part = '';
    } else part += character;
  }
  return [...parts, part].map((value) => value.trim()).filter(Boolean);
}

/** Read `:is(...)` or `:where(...)` at the start of a selector as its alternatives. */
function alternatives(selector: string): string[] {
  const parts = split(selector, ' >+~');
  const group = /^:(?:is|where)\((.*)\)$/su.exec(parts[0] ?? '');
  if (!group?.[1]) return [selector];
  const rest = selector.slice(parts[0]?.length);
  return split(group[1], ',').flatMap((value) => alternatives(value + rest));
}

/** The elements a selector asks about their contents on behalf of another element. */
function askedOnBehalf(selector: string): string[] {
  return split(selector, ',')
    .flatMap(alternatives)
    .flatMap((value) => split(value, ' >+~').slice(0, -1))
    .filter((compound) => compound.includes(':has('));
}

/** The elements a selector reaches past on their way to a later neighbour, however they are nested. */
function reachedPast(selector: string): string[] {
  return [...selector.matchAll(/([^\s>+~,()]*(?:\([^()]*\)[^\s>+~,()]*)*)\s*~(?!=)/gu)]
    .map(([, compound = '']) => compound)
    .filter((compound) => compound !== ''); // `:has(~ later)` asks about a neighbour of its own.
}

/** Whether ComfyUI can put an element of this kind anywhere on the page. */
function foundAnywhere(compound: string): boolean {
  const own = compound.replace(/:not\([^()]*\)/gu, '');
  return own.includes('[data-testid') || !/[.#[]/u.test(own);
}

/** Every rule's selector in one stylesheet, grouping rules left out. */
function selectors(css: string): string[] {
  return css
    .replace(/\/\*.*?\*\//gsu, '')
    .split(/[{};]/u)
    .filter((text, index, all) => css.includes(`${text}{`) && all[index + 1] !== undefined)
    .map((text) => text.replace(/\s+/gu, ' ').trim())
    .filter((text) => text !== '' && !text.startsWith('@'));
}

/** Every authored stylesheet, by the module and export that provides it. */
async function stylesheets(): Promise<Map<string, string>> {
  const sheets = new Map<string, string>();
  const root = path.resolve('frontend/comfyui/ui');
  const files = readdirSync(root, { recursive: true, encoding: 'utf8' }).filter((file) =>
    file.endsWith('Styles.ts'),
  );
  for (const file of files) {
    const module = (await import(pathToFileURL(path.join(root, file)).href)) as Record<
      string,
      unknown
    >;
    for (const [name, value] of Object.entries(module)) {
      const label = `${path.basename(file)} ${name}`;
      if (typeof value === 'string' && value.includes('{')) sheets.set(label, value);
      if (typeof value !== 'function' || COMPOSED.has(name)) continue;
      if (name.endsWith('Css')) {
        const provide = value as (...args: readonly unknown[]) => unknown;
        const known = ARGUMENTS[name];
        if (provide.length > 1 && !known) throw new Error(`Name the arguments of ${label}`);
        sheets.set(label, String(provide(...(known ?? [true]))));
      } else if (/^(?:ensure|install|inject).*Styles$/u.test(name)) {
        (value as (document: Document) => void)(document);
        const css = [...document.head.querySelectorAll('style')].map((style) => style.textContent);
        document.head.replaceChildren();
        if (!css.join('')) throw new Error(`${label} added no stylesheet`);
        sheets.set(label, css.join('\n'));
      }
    }
  }
  return sheets;
}

test('recognizes an element asked about its contents on behalf of another', () => {
  expect(askedOnBehalf('.card:has(.row) .header')).toEqual(['.card:has(.row)']);
  expect(askedOnBehalf(':is(.card:has(.row), .field) > .header')).toEqual(['.card:has(.row)']);
  expect(askedOnBehalf(':where(.card:has(> .row) > .header)')).toEqual(['.card:has(> .row)']);
  expect(askedOnBehalf('.card:has(.row)')).toEqual([]);
  expect(askedOnBehalf('.card > .header:has(~ .body .row)')).toEqual([]);
  expect(askedOnBehalf('.card > .field:not(:has(textarea))::after, .card .value')).toEqual([]);
});

test('styles nothing by asking an element around it what it holds', () => {
  expect(sheets.size).toBeGreaterThan(40);
  const asked = [...sheets].flatMap(([label, css]) =>
    selectors(css).flatMap((selector) =>
      askedOnBehalf(selector).map((compound) => `${label}: ${compound} in ${selector}`),
    ),
  );
  expect(asked).toEqual([]);
});

test('recognizes an element reached past that ComfyUI can put anywhere on the page', () => {
  const found = (selector: string) => reachedPast(selector).filter(foundAnywhere);
  expect(found('.field > [data-testid="label"]:not([data-part="label"]) ~ :last-child')).toEqual([
    '[data-testid="label"]:not([data-part="label"])',
  ]);
  expect(found('.field > div ~ .value')).toEqual(['div']);
  expect(found('.field > :not(.label) ~ .value')).toEqual([':not(.label)']);
  expect(found('.field > [data-sc-field-caption] ~ .value, .field > .label ~ .value')).toEqual([]);
  expect(found('.field[class~="wide"] > .label:has(~ .value)')).toEqual([]);
});

test('reaches no later neighbour past an element ComfyUI can put anywhere on the page', () => {
  const past = [...sheets].flatMap(([label, css]) =>
    selectors(css).flatMap((selector) =>
      reachedPast(selector)
        .filter(foundAnywhere)
        .map((compound) => `${label}: ${compound} in ${selector}`),
    ),
  );
  expect(past).toEqual([]);
});
