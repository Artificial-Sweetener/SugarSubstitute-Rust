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
/** Prepare the prompt tag catalog away from the page, which only opens what this sends back. */
import {
  installInDedicatedWorker,
  type DedicatedWorkerPort,
} from '../../core/DedicatedWorkerRealm.js';
import { packBundledPromptTags, readPromptTagCatalogRequest } from './BundledPromptTagSource.js';

/** Answer each request with its packed catalog; a malformed request throws to the page. */
export function installPromptTagCatalogWorker(scope: DedicatedWorkerPort): void {
  scope.addEventListener('message', (event) => {
    scope.postMessage(packBundledPromptTags(readPromptTagCatalogRequest(event.data)));
  });
}

installInDedicatedWorker(installPromptTagCatalogWorker);
