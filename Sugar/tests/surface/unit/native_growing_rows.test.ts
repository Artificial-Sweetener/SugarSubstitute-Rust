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
/** Rows whose height ComfyUI states share the card's free height in the same proportions. */
import { expect, test } from '@jest/globals';
import {
  GROWING_LIST,
  GROWING_ROW,
  GROWING_ROW_SHARE,
  NativeGrowingRows,
} from '../../../frontend/comfyui/ui/surface/appearance/NativeGrowingRows.js';

interface Row {
  readonly element: HTMLElement;
  chosen: number | null;
  userHeight(): number | null;
}
function row(height: string, chosen: number | null = null): Row {
  const element = document.createElement('div');
  element.style.height = height;
  return { element, chosen, userHeight: () => rows.get(element)!.chosen };
}
const rows = new Map<HTMLElement, Row>();
function made(...all: Row[]): Row[] {
  for (const one of all) rows.set(one.element, one);
  return all;
}
/** The rows in a field list of their own, as a card shows them. */
function listOf(...all: Row[]): HTMLElement {
  const list = document.createElement('div');
  list.append(...all.map(({ element }) => element));
  document.body.append(list);
  return list;
}
const share = ({ element }: Row) =>
  element.hasAttribute(GROWING_ROW) ? element.style.getPropertyValue(GROWING_ROW_SHARE) : null;
const settled = () => new Promise((resolve) => setTimeout(resolve, 0));

test('a row with a stated height gets it as its share, and a row without one is left alone', () => {
  const all = made(row('170.5px'), row('82px'), row(''));
  new NativeGrowingRows().follow(listOf(...all), all);
  expect(all.map(share)).toEqual(['170.5', '82', null]);
});

test('a row keeps exactly the height its user drags it to, and the others go on sharing', async () => {
  const [prompt, other] = made(row('170px'), row('170px')) as [Row, Row];
  new NativeGrowingRows().follow(listOf(prompt, other), [prompt, other]);
  prompt.chosen = 210;
  prompt.element.style.height = '210px';
  other.element.style.height = '191px';
  await settled();
  expect([prompt, other].map(share)).toEqual([null, '191']);
  expect(prompt.element.style.height).toBe('210px');
  prompt.chosen = null;
  prompt.element.style.height = '200px';
  await settled();
  expect(share(prompt)).toBe('200');
});

test('a list is marked while one of its rows grows, and no longer', async () => {
  const [prompt, other] = made(row('170px'), row('170px')) as [Row, Row];
  const list = listOf(prompt, other);
  new NativeGrowingRows().follow(list, [prompt, other]);
  expect(list.hasAttribute(GROWING_LIST)).toBe(true);
  prompt.element.style.height = '';
  await settled();
  expect(list.hasAttribute(GROWING_LIST)).toBe(true);
  other.element.style.height = '';
  await settled();
  expect(list.hasAttribute(GROWING_LIST)).toBe(false);
});

test('a share appears with a stated height and goes with it', async () => {
  const [late] = made(row('')) as [Row];
  new NativeGrowingRows().follow(listOf(late), [late]);
  late.element.style.height = '60px';
  await settled();
  expect(share(late)).toBe('60');
  late.element.style.height = '';
  await settled();
  expect(share(late)).toBeNull();
  expect(late.element.style.getPropertyValue(GROWING_ROW_SHARE)).toBe('');
});

test('the host has its stated heights back when the style ends', async () => {
  const [prompt] = made(row('82px')) as [Row];
  const growing = new NativeGrowingRows();
  growing.follow(listOf(prompt), [prompt]);
  growing.clear();
  prompt.element.style.height = '90px';
  await settled();
  expect(share(prompt)).toBeNull();
  expect(prompt.element.style.height).toBe('90px');
});

test('a retired card is no longer followed', async () => {
  const [prompt] = made(row('82px')) as [Row];
  const growing = new NativeGrowingRows();
  const list = listOf(prompt);
  growing.follow(list, [prompt]);
  list.remove();
  growing.prune();
  prompt.element.style.height = '90px';
  await settled();
  expect(share(prompt)).toBe('82');
});
