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
/** Prove a deployed worker entry installs its transport only in a dedicated worker realm. */
import { jest } from '@jest/globals';
import { installInDedicatedWorker } from '../../../frontend/comfyui/ui/core/DedicatedWorkerRealm.js';

/** The members a dedicated worker's global scope offers its entry. */
function workerRealm(): object {
  return {
    importScripts: () => undefined,
    addEventListener: () => undefined,
    postMessage: () => undefined,
  };
}

test('the page that imported a worker entry installs nothing', () => {
  const install = jest.fn();
  expect(installInDedicatedWorker(install)).toBe(false);
  expect(installInDedicatedWorker(install, window)).toBe(false);
  expect(install).not.toHaveBeenCalled();
});

test('a dedicated worker realm installs its transport on its own global port', () => {
  const realm = workerRealm();
  const install = jest.fn();
  expect(installInDedicatedWorker(install, realm)).toBe(true);
  expect(install).toHaveBeenCalledTimes(1);
  expect(install).toHaveBeenCalledWith(realm);
});

test('a realm without worker script loading or a message port installs nothing', () => {
  const install = jest.fn();
  const { importScripts: _loading, ...withoutLoading } = workerRealm() as Record<string, unknown>;
  const { postMessage: _port, ...withoutPort } = workerRealm() as Record<string, unknown>;
  expect(installInDedicatedWorker(install, withoutLoading)).toBe(false);
  expect(installInDedicatedWorker(install, withoutPort)).toBe(false);
  expect(installInDedicatedWorker(install, { ...workerRealm(), document: {} })).toBe(false);
  expect(install).not.toHaveBeenCalled();
});
