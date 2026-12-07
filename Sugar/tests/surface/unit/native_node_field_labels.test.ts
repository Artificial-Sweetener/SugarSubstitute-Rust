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
/** Characterize label fallback and per-card field ownership on the mounted native DOM. */
import { expect, test } from '@jest/globals';
import { nativeNodeFieldRows } from '../../../frontend/comfyui/ui/surface/NativeNodeFieldRows.js';

test('field lookup prefers the native control name, falls back to the trimmed field label and excludes nested cards', () => {
  const card = document.createElement('article');
  card.className = 'lg-node';
  card.innerHTML = `
    <div data-sc-style-row id="named"><span data-testid="widget-layout-field-label">Caption</span><button aria-label="width"></button></div>
    <div data-sc-style-row id="label"><span data-testid="widget-layout-field-label">  height  </span></div>
    <div data-sc-style-row><span data-testid="widget-layout-field-label-extra">false match</span></div>
    <article class="lg-node"><div data-sc-style-row><span data-testid="widget-layout-field-label">nested</span></div></article>
  `;
  const fields = nativeNodeFieldRows(card);
  expect([...fields.keys()]).toEqual(['width', 'height']);
  expect(fields.get('width')).toBe(card.querySelector('#named'));
  expect(fields.get('height')).toBe(card.querySelector('#label'));
});

test('a field whose component renders a fragment is found at the row holding its frame', () => {
  const card = document.createElement('article');
  card.className = 'lg-node';
  card.innerHTML = `
    <div data-testid="node-widgets"><div data-testid="node-widget" id="seed"><div><div id="frame"></div></div></div></div>
  `;
  const list = card.querySelector<HTMLElement>('[data-testid="node-widgets"]');
  const frame = card.querySelector<HTMLElement>('#frame');
  if (!list || !frame) throw new Error('Card fixture missing');
  const start = document.createTextNode('');
  const end = document.createTextNode('');
  frame.before(start);
  frame.after(end);
  const field = {
    type: { __name: 'WidgetInputNumber' },
    component: { props: { widget: { name: 'seed' } }, subTree: { el: start, anchor: end } },
  };
  Reflect.set(card, '_vnode', {
    type: { __name: 'NodeWidgets' },
    component: { subTree: { el: list, children: [field] } },
  });
  expect(nativeNodeFieldRows(card).get('seed')).toBe(card.querySelector('#seed'));
});
