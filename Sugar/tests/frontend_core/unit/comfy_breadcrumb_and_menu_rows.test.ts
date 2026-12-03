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
/** Prove breadcrumb entries and menu rows are read in the PrimeVue form and in Comfy's own form. */
import { afterEach, expect, test } from '@jest/globals';
import {
  comfyBreadcrumb,
  findComfyBreadcrumbLabel,
} from '../../../frontend/comfyui/ui/core/ComfyBreadcrumbLandmarks.js';
import {
  closestComfyMenuRow,
  findComfyMenuRowLabel,
} from '../../../frontend/comfyui/ui/core/ComfyMenuParts.js';

afterEach(() => {
  document.body.replaceChildren();
});

/** Build a detached fragment from literal markup that contains no dynamic values. */
function fragment(markup: string): HTMLElement {
  const host = document.createElement('div');
  // Safe: static test markup, never a dynamic value.
  host.innerHTML = markup;
  document.body.append(host);
  return host;
}

test('the breadcrumb root is found by its class or by its test id', () => {
  const classed = fragment('<div class="subgraph-breadcrumb" id="a"></div>');
  const tested = fragment('<div data-testid="subgraph-breadcrumb" id="b"></div>');
  expect(classed.querySelector(comfyBreadcrumb.root)?.id).toBe('a');
  expect(tested.querySelector(comfyBreadcrumb.root)?.id).toBe('b');
});

test('a breadcrumb entry label is PrimeVue’s label element or the entry button’s own span', () => {
  const prime = fragment(
    '<div data-testid="subgraph-breadcrumb-item-x"><i></i><span class="p-breadcrumb-item-label">Swatch</span></div>',
  );
  const own = fragment(
    '<button data-testid="subgraph-breadcrumb-item-x"><i></i><span class="truncate">Swatch</span><i></i></button>',
  );
  expect(findComfyBreadcrumbLabel(prime.firstElementChild)?.className).toBe(
    'p-breadcrumb-item-label',
  );
  expect(findComfyBreadcrumbLabel(own.firstElementChild)?.textContent).toBe('Swatch');
  expect(
    findComfyBreadcrumbLabel(fragment('<button><i></i></button>').firstElementChild),
  ).toBeNull();
  expect(findComfyBreadcrumbLabel(null)).toBeNull();
});

test('a menu row and its label are found in a PrimeVue list and in a Reka menu', () => {
  const prime = fragment(
    '<ul><li id="row"><a><span class="pi pi-trash"></span><span class="p-menu-item-label">Clear</span></a></li></ul>',
  );
  const reka = fragment(
    '<div role="menu"><div role="menuitem" id="row"><i class="pi pi-trash"></i><span><span>Clear</span><span>About</span></span></div></div>',
  );
  for (const host of [prime, reka]) {
    const row = closestComfyMenuRow(host.querySelector('.pi-trash'));
    expect(row?.id).toBe('row');
    expect(findComfyMenuRowLabel(row)?.textContent).toBe('Clear');
  }
  expect(closestComfyMenuRow(null)).toBeNull();
  expect(findComfyMenuRowLabel(null)).toBeNull();
});
