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
/** Prove which browser failures fail a compatibility scenario. */
import { expect, test } from '@jest/globals';
import {
  declaredBrowserErrors,
  describeUnexpectedFailures,
  EXPECTED_BROWSER_ERROR,
  isSugarCubesFailure,
  unexpectedBrowserFailures,
  type BrowserFailure,
} from '../support/BrowserErrorGate.js';

const sugarConsole: BrowserFailure = {
  kind: 'console',
  message: 'SugarCubes failed to mount a Cube node surface: Comfy returned invalid data.',
  url: 'http://127.0.0.1:8188/extensions/SugarCubes/comfyui/ui/surface/CubeSurfacePresenter.js',
  lineNumber: 388,
};
const comfyConsole: BrowserFailure = {
  kind: 'console',
  message: 'Failed to load resource: the server responded with a status of 404 (Not Found)',
  url: 'http://127.0.0.1:8188/api/userdata/workflows%2Fmissing.json',
};
const comfyException: BrowserFailure = {
  kind: 'exception',
  message: "Cannot read properties of undefined (reading 'id')",
  stack:
    "TypeError: Cannot read properties of undefined (reading 'id')\n    at http://127.0.0.1:8188/assets/subgraphNavigationStore-C1SSDfIp.js:1:3020",
};
const sugarException: BrowserFailure = {
  kind: 'exception',
  message: 'boom',
  stack: 'Error: boom\n    at http://127.0.0.1:8188/extensions/SugarCubes/comfyui/ui.js:10:2',
};

test('a SugarCubes console error and any uncaught page error fail the scenario', () => {
  expect(
    unexpectedBrowserFailures([sugarConsole, comfyConsole, comfyException, sugarException], []),
  ).toEqual([sugarConsole, comfyException, sugarException]);
});

test("ComfyUI's own console errors and warnings never fail a scenario", () => {
  expect(unexpectedBrowserFailures([comfyConsole], [])).toEqual([]);
});

test('a scenario passes only the failures it declares, by message fragment', () => {
  expect(unexpectedBrowserFailures([sugarConsole, sugarException], ['invalid data'])).toEqual([
    sugarException,
  ]);
});

test('a reviewed Comfy-owned error passes only with its exact message and Comfy origin', () => {
  const reviewed = [
    {
      message: comfyException.message,
      origin: '/assets/subgraphNavigationStore-',
      evidence: 'Raised by the navigation store listener.',
    },
  ];
  expect(unexpectedBrowserFailures([comfyException], [], reviewed)).toEqual([]);
  const elsewhere = { ...comfyException, stack: 'TypeError\n    at /assets/other.js:1:1' };
  expect(unexpectedBrowserFailures([elsewhere], [], reviewed)).toEqual([elsewhere]);
  const throughSugar = {
    ...comfyException,
    stack: `${comfyException.stack}\n${sugarException.stack}`,
  };
  expect(unexpectedBrowserFailures([throughSugar], [], reviewed)).toEqual([throughSugar]);
});

test('attribution covers SugarCubes assets, stacks and self-named failures', () => {
  expect(isSugarCubesFailure(sugarConsole)).toBe(true);
  expect(isSugarCubesFailure(sugarException)).toBe(true);
  expect(
    isSugarCubesFailure({
      kind: 'console',
      message: "Error calling extension 'SugarCubes.UI' method 'beforeConfigureGraph': x",
    }),
  ).toBe(true);
  expect(isSugarCubesFailure(comfyConsole)).toBe(false);
});

test('declared failures are read from the scenario annotations and named in the report', () => {
  expect(
    declaredBrowserErrors({
      annotations: [
        { type: EXPECTED_BROWSER_ERROR, description: 'Tracked repo' },
        { type: 'issue', description: 'unrelated' },
      ],
    }),
  ).toEqual(['Tracked repo']);
  expect(describeUnexpectedFailures([sugarConsole])).toContain('CubeSurfacePresenter.js:389');
});
