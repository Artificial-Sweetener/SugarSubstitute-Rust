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
/** Prove card frame rules reach the frame and chin in each host form and only the card's own. */
import { expect, test } from '@jest/globals';
import {
  COMFY_CARD_FIELDS,
  comfyCardChinOf,
  comfyCardFramePart,
} from '../../../frontend/comfyui/ui/core/ComfyNodeCardLandmarks.js';

const frame = `<div data-testid="node-inner-wrapper"></div><div class="chin"><button>Edit</button></div>`;
const chin = comfyCardFramePart('[data-sc-style-node]', `${COMFY_CARD_FIELDS.innerWrapper} + *`);

test.each([
  ['directly in the card', `<div class="lg-node" data-sc-style-node>${frame}</div>`],
  [
    'inside the frame layer',
    `<div class="lg-node" data-sc-style-node><div class="outline"></div><div class="layer">${frame}</div></div>`,
  ],
])('finds the chin placed %s', (_form, markup) => {
  document.body.innerHTML = markup;
  expect([...document.querySelectorAll(chin)].map((element) => element.className)).toEqual([
    'chin',
  ]);
});

test('leaves the frame of an unstyled card nested inside a styled one alone', () => {
  document.body.innerHTML = `<div class="lg-node" data-sc-style-node><div class="layer"><div data-testid="node-inner-wrapper"><div class="lg-node"><div class="layer">${frame}</div></div></div><div class="own"></div></div></div>`;
  expect([...document.querySelectorAll(chin)].map((element) => element.className)).toEqual(['own']);
});

test.each([
  [
    'wrapped in the chin',
    `<div class="lg-node"><div data-testid="node-inner-wrapper"></div><div class="chin"><button>Edit</button></div></div>`,
  ],
  [
    'forming the chin',
    `<div class="lg-node"><div class="layer"><div data-testid="node-inner-wrapper"></div><button class="chin">Edit</button></div></div>`,
  ],
])('resolves the chin of a footer action %s', (_form, markup) => {
  document.body.innerHTML = markup;
  expect(comfyCardChinOf(document.querySelector('button')!)?.className).toBe('chin');
});
