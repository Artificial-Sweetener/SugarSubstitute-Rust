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
/** Prove a card's own corner resize handles are found in each host form and nested cards keep theirs. */
import { expect, test } from '@jest/globals';
import { comfyCardResizeHandles } from '../../../frontend/comfyui/ui/core/ComfyNodeCardLandmarks.js';

/** One corner handle as Comfy renders it. */
function handle(corner: string): string {
  return `<div role="button" data-corner="${corner}" aria-label="Resize from ${corner}"></div>`;
}

test.each([
  ['directly in the card', `<div class="lg-node">${handle('se')}${handle('nw')}</div>`],
  [
    'inside the card wrapper',
    `<div class="lg-node"><div class="wrapper"><footer></footer>${handle('se')}${handle('nw')}</div></div>`,
  ],
])('finds the handles placed %s', (_form, markup) => {
  document.body.innerHTML = markup;
  const card = document.querySelector<HTMLElement>('.lg-node')!;
  expect(comfyCardResizeHandles(card).map((element) => element.dataset.corner)).toEqual([
    'se',
    'nw',
  ]);
});

test('leaves the handles of a card nested inside the card to that card', () => {
  document.body.innerHTML = `<div class="lg-node" id="outer"><div>${handle('se')}<div class="lg-node" id="inner"><div>${handle('ne')}</div></div></div></div>`;
  const outer = document.getElementById('outer')!;
  const inner = document.getElementById('inner')!;
  expect(comfyCardResizeHandles(outer).map((element) => element.dataset.corner)).toEqual(['se']);
  expect(comfyCardResizeHandles(inner).map((element) => element.dataset.corner)).toEqual(['ne']);
});
