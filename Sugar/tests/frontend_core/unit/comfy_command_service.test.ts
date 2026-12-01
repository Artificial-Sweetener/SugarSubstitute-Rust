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
/** Exercise mutable native command stores without normalizing their historical read timing. */
import { expect, jest, test } from '@jest/globals';
import {
  comfyCommandServiceOr,
  hasComfyCommandExecutor,
  rawComfyCommandExecutor,
  rawComfyCommandService,
} from '../../../frontend/comfyui/ui/core/ComfyCommandService.js';

test('preserves live service and dispatcher lookup order and receiver', () => {
  const first = jest.fn();
  const replacement = jest.fn();
  let reads = 0;
  const live = {
    get execute() {
      return ++reads === 1 ? first : replacement;
    },
  };
  const firstStore = { execute: first };
  const stores = [firstStore, live, null, live, firstStore];
  const manager = {
    get command() {
      return stores.shift();
    },
  };
  expect(comfyCommandServiceOr(manager, null)).toBe(live);
  expect(comfyCommandServiceOr(manager, false)).toBe(false);
  expect(rawComfyCommandService(manager)).toBe(live);
  expect(rawComfyCommandService(manager)).toBe(firstStore);
  expect(stores).toEqual([]);
  if (!hasComfyCommandExecutor(live)) throw new Error('Missing native dispatcher');
  rawComfyCommandExecutor(live).call(live, 'Comfy.SaveWorkflow');
  expect(first).not.toHaveBeenCalled();
  expect(replacement.mock.contexts[0]).toBe(live);
  expect(replacement.mock.calls).toEqual([['Comfy.SaveWorkflow']]);
  expect(hasComfyCommandExecutor({ execute: false })).toBe(false);
  expect(rawComfyCommandExecutor({ execute: false })).toBe(false);
});
