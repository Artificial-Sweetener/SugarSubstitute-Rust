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
/** Exercise the same browser-side lookup function used for the installed visual evidence. */
import { expect, test } from '@jest/globals';
import { observePresentation } from '../support/PresentationProbes.js';

test('distinguishes native ID and selector lookups and confines an open dialog to its own surface', () => {
  const dialog = document.createElement('section');
  dialog.innerHTML =
    '<span id="button"></span><input id="native.search" data-testid="a.b" role="searchbox">';
  const outside = document.createElement('button');
  document.body.replaceChildren(dialog, outside);
  try {
    const queries = ['button', 'ID=button', 'ID=native.search', '[data-testid="a.b"]', 'section'];
    const scoped = observePresentation(dialog, queries);
    expect(scoped).toEqual({
      'ID=button': ['span'],
      'ID=native.search': ['input[role=searchbox]'],
      '[data-testid="a.b"]': ['input[role=searchbox]'],
      section: ['section'],
    });
    expect(observePresentation(document.documentElement, queries)).toEqual({
      ...scoped,
      button: ['button'],
    });
  } finally {
    document.body.replaceChildren();
  }
});
