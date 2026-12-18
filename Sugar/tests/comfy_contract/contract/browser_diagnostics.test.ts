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
/** Prove which page load a scenario's browser failures are charged to. */
import { EventEmitter } from 'node:events';
import { expect, test } from '@jest/globals';
import type { Page, TestInfo } from '@playwright/test';
import { captureBrowserDiagnostics } from '../support/BrowserDiagnostics.js';

interface Attachment {
  name: string;
  body: string;
}

function scenarioInfo(attachments: Attachment[]): TestInfo {
  const info: Pick<TestInfo, 'attach'> = {
    attach: async (name, options) => {
      attachments.push({ name, body: String(options?.body ?? '') });
    },
  };
  // The capture only attaches to the scenario; the rest of TestInfo is Playwright's runner state.
  return info as TestInfo;
}

test('errors from a load abandoned for a shortage are kept apart from the load that counts', async () => {
  const page = new EventEmitter();
  // The capture only listens to page events, so an emitter stands in for the browser page.
  const diagnostics = captureBrowserDiagnostics(page as unknown as Page);
  const missingModule = new Error(
    'Failed to fetch dynamically imported module: http://127.0.0.1:8188/assets/main-C00SVJ_h.js',
  );
  page.emit('pageerror', missingModule);
  diagnostics.abandonLoad();
  const sugarError = new Error('boom');
  page.emit('pageerror', sugarError);
  const attachments: Attachment[] = [];

  const failures = await diagnostics.attach(scenarioInfo(attachments));

  expect(failures.map((failure) => failure.message)).toEqual(['boom']);
  const recorded = Object.fromEntries(attachments.map(({ name, body }) => [name, body]));
  expect(JSON.parse(recorded['abandoned-load-browser-errors']!)).toEqual([
    expect.objectContaining({ kind: 'exception', message: missingModule.message }),
  ]);
  expect(recorded['browser-diagnostics']).toContain('main-C00SVJ_h.js');
  expect(recorded['browser-diagnostics']).toContain('boom');
});

test('a load nobody abandoned answers for every failure and records no abandoned load', async () => {
  const page = new EventEmitter();
  // The capture only listens to page events, so an emitter stands in for the browser page.
  const diagnostics = captureBrowserDiagnostics(page as unknown as Page);
  page.emit('pageerror', new Error('boom'));
  const attachments: Attachment[] = [];

  const failures = await diagnostics.attach(scenarioInfo(attachments));

  expect(failures.map((failure) => failure.message)).toEqual(['boom']);
  expect(attachments.map(({ name }) => name)).toEqual(['browser-errors', 'browser-diagnostics']);
});
