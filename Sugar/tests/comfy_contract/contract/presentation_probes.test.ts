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
import {
  observePresentation,
  presentationQueries,
  themeRoleNames,
} from '../support/PresentationProbes.js';

import { gimpThemeTokens } from '../../../frontend/comfyui/ui/surface/appearance/GimpThemeTokens.js';

test('checks every resolved semantic role supplied by a complete theme provider', async () => {
  const roles = Object.keys(gimpThemeTokens(true))
    .map((role) => '--sc-' + role)
    .sort();
  expect(await themeRoleNames()).toEqual(roles);
  expect(await presentationQueries()).toEqual(expect.arrayContaining(roles));
});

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

test('collects authored theme dependencies and resolved SugarCubes roles on the mounted surface', async () => {
  const queries = await presentationQueries();
  expect(queries).toEqual(
    expect.arrayContaining([
      '--spectrum-gray-900',
      '--mod-checkbox-checkmark-color',
      '--sc-accent-color',
    ]),
  );
  const card = document.createElement('div');
  card.style.setProperty('--spectrum-gray-900', '#fafafa');
  card.style.setProperty('--sc-generated-role', '7px');
  card.style.setProperty(
    '--sc-own-asset',
    'url("' + location.origin + '/extensions/SugarCubes/copy.svg")',
  );
  card.style.setProperty('--sc-external-asset', 'url("https://assets.example.org/icon.svg")');
  document.body.append(card);
  try {
    const measured = observePresentation(card, ['--spectrum-gray-900', '--unavailable']);
    expect(measured).toEqual({
      '--spectrum-gray-900': ['#fafafa'],
      '--sc-generated-role': ['7px'],
      '--sc-own-asset': ['url("/extensions/SugarCubes/copy.svg")'],
      '--sc-external-asset': ['url("https://assets.example.org/icon.svg")'],
    });
  } finally {
    card.remove();
  }
});
