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
/**
 * Decide where a deployed worker entry may install its message transport. Comfy imports every
 * `.js` file under the pack's web directory into its page, worker entries included, so an entry's
 * top level must install only inside a dedicated worker and stay inert in the page that imported it.
 */

/** The message port a dedicated worker's global scope offers its entry. */
export interface DedicatedWorkerPort {
  addEventListener(type: 'message', listener: (event: MessageEvent<unknown>) => void): void;
  postMessage(message: unknown): void;
}

/** Narrow the running global scope to a worker port without trusting its shape. */
function workerPort(scope: object): scope is DedicatedWorkerPort {
  return (
    'addEventListener' in scope &&
    typeof scope.addEventListener === 'function' &&
    'postMessage' in scope &&
    typeof scope.postMessage === 'function'
  );
}

/**
 * Install a worker entry's transport when `scope` is a dedicated worker's global scope, and report
 * whether it did. A page realm (it has a document) or a realm without worker script loading
 * installs nothing.
 */
export function installInDedicatedWorker(
  install: (port: DedicatedWorkerPort) => void,
  scope: object = globalThis,
): boolean {
  if ('document' in scope || !('importScripts' in scope) || !workerPort(scope)) return false;
  install(scope);
  return true;
}
