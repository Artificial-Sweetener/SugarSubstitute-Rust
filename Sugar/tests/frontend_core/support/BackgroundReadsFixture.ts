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
/** The page's own reads over a ComfyUI API client whose reconnection a test decides. */
import { jest } from '@jest/globals';
import { ComfyApiEvents } from '../../../frontend/comfyui/ui/core/ComfyApiEvents.js';
import { ComfyBackgroundReads } from '../../../frontend/comfyui/ui/core/ComfyBackgroundReads.js';

export function backgroundReads() {
  const api = new EventTarget();
  const warn = jest.fn<(...values: unknown[]) => void>();
  return {
    reads: new ComfyBackgroundReads(new ComfyApiEvents(api), { warn }),
    warn,
    reconnect: () => api.dispatchEvent(new Event('reconnected')),
  };
}
